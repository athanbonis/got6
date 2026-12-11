import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { INTERRUPTED, isGateSlot, isInterrupted, parseSlotSettings, RESULT_STATES, type GateSlot, type SlotResult, type SlotSettings, type SlotSource } from "../../shared/qualityGate.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// Quality gate: per-repo slot settings, results cached per commit, and which checks were already asked of an agent for a
// commit (saved before the ask is typed, so it is never asked twice). In memory, saved to gate.json.

export interface GateStore {
  // What a repo with no setting of its own uses (Settings page).
  defaults(): SlotSettings
  setDefaults(settings: SlotSettings): Promise<void>
  settings(repo: string): SlotSettings
  setSettings(repo: string, settings: SlotSettings): Promise<void>
  results(repo: string, sha: string): SlotResult[]
  put(repo: string, sha: string, result: SlotResult): Promise<void>
  // The slots not asked yet for this commit, now marked asked with their sources. Empty when all were.
  claim(repo: string, sha: string, wanted: readonly { slot: GateSlot; source: SlotSource }[]): Promise<{ slot: GateSlot; source: SlotSource }[]>
  // Takes the mark off after an ask that surely never went out.
  release(repo: string, sha: string, slots: readonly GateSlot[]): Promise<void>
  // The sources an agent was asked to fill a slot with; empty when it was not asked.
  asked(repo: string, sha: string, slot: GateSlot): SlotSource[]
  // The agent's own assumptions for this commit's PR card.
  assumptions(repo: string, sha: string): string[]
  setAssumptions(repo: string, sha: string, lines: readonly string[]): Promise<void>
  // Once per commit: true the first time, so a PR card goes on the lead's list only once.
  carded(repo: string, sha: string): Promise<boolean>
  // Once per commit: true the first time, so the lead gets one summary line.
  lined(repo: string, sha: string): Promise<boolean>
  // The one retry of a failed test run per commit: startRetry is true only the first time and is saved before anything is sent.
  retry(repo: string, sha: string): "none" | "sent" | "done"
  startRetry(repo: string, sha: string): Promise<boolean>
  setRetry(repo: string, sha: string, state: "none" | "done"): Promise<void>
}

type Commit = { results: SlotResult[]; asked: { slot: GateSlot; source: SlotSource }[]; assumptions?: string[]; carded?: true; lined?: true; retry?: "sent" | "done" }
interface Data {
  defaults: SlotSettings
  settings: Record<string, SlotSettings>
  commits: Record<string, Commit>
  order: string[]
}

export const MAX_COMMITS = 200
export const MAX_REPOS = 200
const FILE = "gate.json"

const key = (repo: string, sha: string): string => `${repo}@${sha}`
const same = (a: { slot: GateSlot; source: SlotSource }, b: { slot: GateSlot; source: SlotSource }): boolean => a.slot === b.slot && JSON.stringify(a.source) === JSON.stringify(b.source)

function isSource(value: unknown): value is SlotSource {
  if (!isRecord(value)) return false
  if (value.kind === "got6") return true
  if (value.kind === "ci" || value.kind === "hook") return typeof value.name === "string"
  return value.kind === "skill" && typeof value.name === "string" && typeof value.command === "string"
}

function isResult(value: unknown): value is SlotResult {
  return isRecord(value) && isGateSlot(value.slot) && typeof value.state === "string" && RESULT_STATES.some((state) => state === value.state) && typeof value.summary === "string" && isSource(value.source) && (value.severe === undefined || typeof value.severe === "boolean")
}

const isAsk = (value: unknown): value is { slot: GateSlot; source: SlotSource } => isRecord(value) && isGateSlot(value.slot) && isSource(value.source)

export function parseGateData(raw: string | null): Data {
  const data: Data = { defaults: parseSlotSettings(null), settings: {}, commits: {}, order: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw ?? "")
  } catch {
    return data
  }
  if (!isRecord(parsed)) return data
  data.defaults = parseSlotSettings(parsed.defaults)
  if (isRecord(parsed.settings)) for (const [repo, value] of Object.entries(parsed.settings).slice(0, MAX_REPOS)) data.settings[repo] = parseSlotSettings(value)
  if (isRecord(parsed.commits)) {
    for (const [id, value] of Object.entries(parsed.commits).slice(-MAX_COMMITS)) {
      if (!isRecord(value)) continue
      data.commits[id] = { results: Array.isArray(value.results) ? value.results.filter(isResult) : [], asked: Array.isArray(value.asked) ? value.asked.filter(isAsk) : [], ...(Array.isArray(value.assumptions) ? { assumptions: value.assumptions.filter((line): line is string => typeof line === "string") } : {}), ...(value.carded === true ? { carded: true as const } : {}), ...(value.lined === true ? { lined: true as const } : {}), ...(value.retry === "sent" || value.retry === "done" ? { retry: value.retry } : {}) }
      data.order.push(id)
    }
  }
  return data
}

// On start nothing is running any more: checks asked or running at shutdown become "interrupted" so they can be run again.
// A CI result still pending is kept; it is read again on the next view. A pending retry counts as used.
export function interruptRunning(data: Data): boolean {
  let changed = false
  for (const entry of Object.values(data.commits)) {
    const mark = (slot: GateSlot, source: SlotSource): void => {
      // Taken off the asked list too, so it can be asked again.
      entry.asked = entry.asked.filter((ask) => !same(ask, { slot, source }))
      entry.results = [...entry.results.filter((old) => !same(old, { slot, source })), { slot, state: "skipped", summary: INTERRUPTED, source }]
      changed = true
    }
    for (const result of entry.results.filter((old) => old.state === "running" && old.source.kind !== "ci")) mark(result.slot, result.source)
    for (const ask of [...entry.asked]) if (!entry.results.some((old) => same(old, ask))) mark(ask.slot, ask.source)
    if (entry.retry === "sent") {
      entry.retry = "done"
      changed = true
    }
  }
  return changed
}

// dir null: kept in memory only.
export async function openGateStore(dir: string | null): Promise<GateStore> {
  const file = dir === null ? null : path.join(dir, FILE)
  const data = parseGateData(file === null ? null : await readOptional(file).catch(() => null))
  const interrupted = interruptRunning(data)
  let queue: Promise<void> = Promise.resolve()
  const save = (): Promise<void> => {
    if (file === null) return Promise.resolve()
    const text = JSON.stringify(data)
    queue = queue.then(() => writeAtomically(file, text)).catch(() => undefined)
    return queue
  }
  if (interrupted) await save()
  const commit =(id: string): Commit => {
    let entry = data.commits[id]
    if (entry === undefined) {
      entry = { results: [], asked: [] }
      data.commits[id] = entry
      data.order.push(id)
      while (data.order.length > MAX_COMMITS) {
        const old = data.order.shift()
        if (old !== undefined) delete data.commits[old]
      }
    }
    return entry
  }
  return {
    defaults: () => ({ ...data.defaults }),
    async setDefaults(settings) {
      data.defaults = parseSlotSettings(settings)
      await save()
    },
    settings: (repo) => data.settings[repo] ?? { ...data.defaults },
    async setSettings(repo, settings) {
      if (data.settings[repo] === undefined && Object.keys(data.settings).length >= MAX_REPOS) return
      data.settings[repo] = parseSlotSettings(settings)
      await save()
    },
    results: (repo, sha) => [...(data.commits[key(repo, sha)]?.results ?? [])],
    async put(repo, sha, result) {
      const entry = commit(key(repo, sha))
      entry.results = [...entry.results.filter((old) => !same(old, result)), result]
      await save()
    },
    async claim(repo, sha, wanted) {
      const entry = commit(key(repo, sha))
      const fresh = wanted.filter((ask) => !entry.asked.some((old) => same(old, ask)) && !entry.results.some((old) => same(old, ask) && old.state !== "running" && !isInterrupted(old)))
      if (fresh.length === 0) return []
      entry.asked = [...entry.asked, ...fresh]
      await save()
      return fresh
    },
    async release(repo, sha, slots) {
      const entry = data.commits[key(repo, sha)]
      if (entry === undefined) return
      entry.asked = entry.asked.filter((ask) => !slots.includes(ask.slot))
      await save()
    },
    asked: (repo, sha, slot) => (data.commits[key(repo, sha)]?.asked ?? []).filter((ask) => ask.slot === slot).map((ask) => ask.source),
    assumptions: (repo, sha) => [...(data.commits[key(repo, sha)]?.assumptions ?? [])],
    async setAssumptions(repo, sha, lines) {
      commit(key(repo, sha)).assumptions = [...lines]
      await save()
    },
    retry: (repo, sha) => data.commits[key(repo, sha)]?.retry ?? "none",
    async startRetry(repo, sha) {
      const entry = commit(key(repo, sha))
      if (entry.retry !== undefined) return false
      entry.retry = "sent"
      await save()
      return true
    },
    async setRetry(repo, sha, state) {
      const entry = commit(key(repo, sha))
      if (state === "none") delete entry.retry
      else entry.retry = state
      await save()
    },
    async lined(repo, sha) {
      const entry = commit(key(repo, sha))
      if (entry.lined === true) return false
      entry.lined = true
      await save()
      return true
    },
    async carded(repo, sha) {
      const entry = commit(key(repo, sha))
      if (entry.carded === true) return false
      entry.carded = true
      await save()
      return true
    },
  }
}
