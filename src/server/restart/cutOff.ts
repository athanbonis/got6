import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { RunFresh } from "../engine/freshGuard.js"

// Agents and helpers that were working when Got6 last stopped, crash or not. Saved as the busy set changes, read at
// start before the first poll; each one still there is told once to check and continue. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface CutOffEntry {
  paneId: string
  name: string
  // Helpers (subagents, background jobs) it had running.
  helpers: number
}

export interface CutOff {
  // Not told yet, from the last run.
  left(): CutOffEntry[]
  // Every agent the last run left working, told or not: the restart note leaves them out.
  paneIds(): ReadonlySet<string>
  // This run's busy agents; saved with those not told yet when it changed.
  record(busy: readonly CutOffEntry[]): Promise<void>
  // Off the list, saved, before it is told; false when it was not on it.
  take(paneId: string): Promise<boolean>
}

const FILE = "busy-at-stop.json"

function isEntry(value: unknown): value is CutOffEntry {
  return isRecord(value) && typeof value.paneId === "string" && typeof value.name === "string" && typeof value.helpers === "number"
}

export function parseCutOff(raw: string | null): CutOffEntry[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]")
    return Array.isArray(parsed) ? parsed.filter(isEntry) : []
  } catch {
    return []
  }
}

export function createCutOff(persist: (text: string) => Promise<void>, initial: CutOffEntry[] = []): CutOff {
  const all = new Set(initial.map((entry) => entry.paneId))
  let pending = [...initial]
  let busy: CutOffEntry[] = []
  let saved = JSON.stringify(initial)
  let queue: Promise<unknown> = Promise.resolve()
  const save = (): Promise<void> => {
    const run = async (): Promise<void> => {
      const list = [...busy, ...pending.filter((entry) => !busy.some((one) => one.paneId === entry.paneId))]
      const text = JSON.stringify(list)
      if (text === saved) return
      await persist(text)
      saved = text
    }
    const done = queue.then(run)
    queue = done.catch(() => undefined)
    return done
  }
  return {
    left: () => [...pending],
    paneIds: () => all,
    record: (next) => {
      busy = [...next]
      return save()
    },
    take: async (paneId) => {
      if (!pending.some((entry) => entry.paneId === paneId)) return false
      pending = pending.filter((entry) => entry.paneId !== paneId)
      await save()
      return true
    },
  }
}

export async function openCutOff(dir: string): Promise<CutOff> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FILE)
  return createCutOff((text) => writeAtomically(file, text, { mode: 0o600 }), parseCutOff(await readOptional(file)))
}

export function continueText(helpers: number): string {
  const lost = helpers > 0 ? ` Your ${helpers === 1 ? "helper" : `${helpers} helpers`} stopped too.` : ""
  return `Got6 restarted while you were working, so your last turn was cut off.${lost} Check where your work stands and continue.`
}

export interface NotTold {
  name: string
  reason: string
}

// The lead's one line, once every cut-off agent was told or could not be.
export function cutOffNotice(entries: readonly CutOffEntry[], notTold: readonly NotTold[] = []): string {
  const names = entries.map((entry) => (entry.helpers > 0 ? `@${entry.name} (${entry.helpers} ${entry.helpers === 1 ? "helper" : "helpers"})` : `@${entry.name}`))
  const missed = notTold.length > 0 ? ` not told: ${notTold.map((one) => `${one.name} (${one.reason})`).join(", ")}.` : ""
  return `Got6 restarted while these were working: ${names.join(", ")}. Each is told once to check and continue.${missed}`
}

// An entry whose agent is not seen this long after start is dropped: it ended while Got6 was down.
export const CUT_OFF_GONE_MS = 5 * 60_000

export interface TellDeps {
  cutOff: CutOff
  run: RunFresh
  takesMessage: (agent: SnapshotAgent) => boolean
  // status 502 or a throw: it may have arrived, so it counts as told.
  send: (agent: SnapshotAgent, text: string) => Promise<{ ok: true } | { ok: false; status?: number; error: string }>
  startedAt: number
  now: () => number
}

// On a fresh snapshot under the shared guard: tells each cut-off agent that takes messages now, once. Taken off the
// list before typing, so it is never told twice; a stop mid-send is the outbox's to settle. Those that can't be told
// come back with the reason, for the lead's line.
export async function tellCutOff(deps: TellDeps): Promise<{ told: number; notTold: NotTold[] }> {
  const none = { told: 0, notTold: [] }
  if (deps.cutOff.left().length === 0) return none
  const outcome = await deps.run(async (fresh) => {
    let told = 0
    const notTold: NotTold[] = []
    for (const entry of deps.cutOff.left()) {
      const agent = fresh.agents.find((candidate) => candidate.paneId === entry.paneId)
      if (agent === undefined) {
        if (deps.now() - deps.startedAt >= CUT_OFF_GONE_MS && (await deps.cutOff.take(entry.paneId))) notTold.push({ name: entry.name, reason: "ended" })
        continue
      }
      // Another agent on that pane now: not the one that was cut off.
      if (agent.name !== entry.name) {
        if (await deps.cutOff.take(entry.paneId)) notTold.push({ name: entry.name, reason: "ended" })
        continue
      }
      if (!deps.takesMessage(agent)) continue
      if (!(await deps.cutOff.take(entry.paneId))) continue
      const sent = await deps.send(agent, continueText(entry.helpers)).catch(() => ({ ok: false as const, status: 502, error: "thrown" }))
      if (sent.ok || sent.status === 502) told++
      else notTold.push({ name: entry.name, reason: sent.error })
    }
    return { told, notTold }
  })
  return outcome.ok ? outcome.value : none
}
