import { randomBytes } from "node:crypto"
import { createReadStream } from "node:fs"
import { appendFile, mkdir, readFile, readdir, rm, stat } from "node:fs/promises"
import path from "node:path"
import { createInterface } from "node:readline"
import { isActivityStep, type ActivityEntry, type ActivityPage, type ActivityStep } from "../../shared/activity.js"
import { isRecord } from "../../shared/guards.js"
import { HIDDEN, redactKeyShapes } from "../core/keyShapes.js"

// The "What it did" log of agents Got6 runs itself: one append-only JSON-lines file per agent in <data folder>/activity.
// Lines: a step of a turn, where the agent worked (repo and branch, for retention), the space it belongs to (for the Usage page),
// a turn's end, and which reply message a turn became. Older logs have no space line; readers skip lines they do not know.

export const ACTIVITY_FOLDER = "activity"
// Per page: at most this many entries, and no more text than this once one entry is in.
export const PAGE_ENTRIES = 100
export const PAGE_CHARS = 1_000_000

// Where the agent worked: a GitHub repo and branch.
export interface ActivityPlace {
  org: string
  repo: string
  branch: string
}

// What retention needs to know about one agent's log. lastAt: epoch ms of its newest line.
export interface ActivitySummary {
  paneId: string
  lastAt: number
  places: ActivityPlace[]
}

// What the process engine tells the log.
export interface ActivityRecorder {
  // spaceId: the agent's space (its pane's workspace); left out when not known.
  record(paneId: string, cwd: string, step: ActivityStep, spaceId?: string): void
  // Ends the turn and returns its id, which the reply message keeps.
  endTurn(paneId: string, cwd: string, spaceId?: string): string
  // The owner ended the agent.
  ended(paneId: string): void
}

export interface ActivityLog extends Omit<ActivityRecorder, "ended"> {
  // The turn became this reply message.
  link(paneId: string, turnId: string, messageId: string): void
  // null when the agent has no log. Sees every write queued before it.
  read(paneId: string, turnId: string, from: number): Promise<ActivityPage | null>
  // Every whole line of the agent's log, oldest first, secrets taken out; empty when it has none.
  lines(paneId: string): Promise<string[]>
  summaries(): Promise<ActivitySummary[]>
  remove(paneId: string): Promise<void>
  // Resolves once every write so far is on disk.
  idle(): Promise<void>
}

export interface ActivityLogDeps {
  dir: string
  // Where the folder is, as a GitHub repo and branch; null when unknown.
  placeOf: (cwd: string) => Promise<ActivityPlace | null>
  // Got6's own secrets (session key, hook token, permission tokens); never written or shown.
  secrets: () => readonly string[]
  now?: () => number
  newId?: () => string
}

type LogLine =
  | { t: "step"; turn: string; at: string; step: ActivityStep }
  | { t: "place"; at: string; org: string; repo: string; branch: string }
  | { t: "space"; at: string; space: string }
  | { t: "turn"; turn: string; at: string }
  | { t: "reply"; turn: string; at: string; messageId: string }

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/
// Secrets shorter than this are not Got6's tokens and would hide ordinary text.
const MIN_SECRET = 16
const BEARER = /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi

export function isActivityId(value: string): boolean {
  return SAFE_ID.test(value)
}

// Takes Got6's own secrets, any bearer token and common key shapes out of a text.
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let out = redactKeyShapes(text.replace(BEARER, `$1${HIDDEN}`))
  for (const secret of secrets) if (secret.length >= MIN_SECRET) out = out.split(secret).join(HIDDEN)
  return out
}

function parseLogLine(raw: string): LogLine | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(value) || typeof value.at !== "string") return null
  const { t, turn, at } = value
  if (t === "step" && typeof turn === "string" && isActivityStep(value.step)) return { t, turn, at, step: value.step }
  if (t === "turn" && typeof turn === "string") return { t, turn, at }
  if (t === "space" && typeof value.space === "string" && value.space !== "") return { t, at, space: value.space }
  if (t === "reply" && typeof turn === "string" && typeof value.messageId === "string") return { t, turn, at, messageId: value.messageId }
  if (t === "place" && typeof value.org === "string" && typeof value.repo === "string" && typeof value.branch === "string") return { t, at, org: value.org, repo: value.repo, branch: value.branch }
  return null
}

// A step line's turn, time and step; null for any other line.
export function stepOfLine(raw: string): { turn: string; at: string; step: ActivityStep } | null {
  const line = raw.trim() === "" ? null : parseLogLine(raw)
  return line?.t === "step" ? { turn: line.turn, at: line.at, step: line.step } : null
}

// The space an agent's log last names; null for an older log or one that never did.
export function spaceOfLines(lines: readonly string[]): string | null {
  let space: string | null = null
  for (const raw of lines) {
    if (!raw.includes('"space"')) continue
    const line = parseLogLine(raw)
    if (line?.t === "space") space = line.space
  }
  return space
}

function entryChars(entry: ActivityEntry): number {
  const { step } = entry
  if (step.kind === "tool") return step.input.length
  if (step.kind === "result") return step.output.length
  if (step.kind === "permission") return step.description.length
  return 64
}

// One page of a turn's steps, from the from-th one.
export async function pageOfLines(lines: Iterable<string> | AsyncIterable<string>, turnId: string, from: number, secrets: readonly string[] = [], limits = { entries: PAGE_ENTRIES, chars: PAGE_CHARS }): Promise<ActivityPage> {
  const entries: ActivityEntry[] = []
  let index = 0
  let chars = 0
  for await (const raw of lines) {
    if (raw.trim() === "" || !raw.includes(turnId)) continue
    const line = parseLogLine(redactSecrets(raw, secrets))
    if (line === null || line.t !== "step" || line.turn !== turnId) continue
    if (index++ < from) continue
    const entry = { at: line.at, step: line.step }
    const size = entryChars(entry)
    if (entries.length > 0 && (entries.length >= limits.entries || chars + size > limits.chars)) return { entries, next: index - 1 }
    entries.push(entry)
    chars += size
  }
  return { entries, next: null }
}

// The newest line's time and every place the agent worked, for retention.
export async function summaryOfLines(paneId: string, lines: Iterable<string> | AsyncIterable<string>): Promise<ActivitySummary> {
  let lastAt = 0
  const places = new Map<string, ActivityPlace>()
  for await (const raw of lines) {
    const line = raw.trim() === "" ? null : parseLogLine(raw)
    if (line === null) continue
    const at = Date.parse(line.at)
    if (Number.isFinite(at) && at > lastAt) lastAt = at
    if (line.t === "place") places.set(`${line.org}/${line.repo}#${line.branch}`.toLowerCase(), { org: line.org, repo: line.repo, branch: line.branch })
  }
  return { paneId, lastAt, places: [...places.values()] }
}

function fileLines(file: string): AsyncIterable<string> {
  return createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity })
}

function isMissing(error: unknown): boolean {
  return isRecord(error) && error.code === "ENOENT"
}

function samePlace(a: ActivityPlace | undefined, b: ActivityPlace): boolean {
  return a !== undefined && a.org === b.org && a.repo === b.repo && a.branch === b.branch
}

export function openActivityLog(deps: ActivityLogDeps): ActivityLog {
  const folder = path.join(deps.dir, ACTIVITY_FOLDER)
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? (() => randomBytes(8).toString("hex"))
  const turns = new Map<string, string>()
  const places = new Map<string, ActivityPlace>()
  const spaces = new Map<string, string>()
  let queue: Promise<unknown> = Promise.resolve()

  const fileOf = (paneId: string): string => path.join(folder, `${paneId}.jsonl`)
  const at = (): string => new Date(now()).toISOString()

  // Writes in order, one after another; a failed write is dropped, never thrown at the engine.
  const enqueue = (work: () => Promise<void>): void => {
    queue = queue.then(work).catch(() => undefined)
  }

  const append = async (paneId: string, line: LogLine): Promise<void> => {
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await appendFile(fileOf(paneId), `${redactSecrets(JSON.stringify(line), deps.secrets())}\n`, { encoding: "utf8", mode: 0o600 })
  }

  const notePlace = (paneId: string, cwd: string): void => {
    enqueue(async () => {
      const place = await deps.placeOf(cwd).catch(() => null)
      if (place === null || samePlace(places.get(paneId), place)) return
      places.set(paneId, place)
      await append(paneId, { t: "place", at: at(), ...place })
    })
  }

  const noteSpace = (paneId: string, spaceId: string | undefined): void => {
    if (spaceId === undefined || spaceId === "" || spaces.get(paneId) === spaceId) return
    spaces.set(paneId, spaceId)
    enqueue(() => append(paneId, { t: "space", at: at(), space: spaceId }))
  }

  // The current turn's id; a new turn also notes where the agent works now and which space it is in.
  const turnOf = (paneId: string, cwd: string, spaceId: string | undefined): string => {
    const known = turns.get(paneId)
    if (known !== undefined) return known
    const turn = newId()
    turns.set(paneId, turn)
    notePlace(paneId, cwd)
    noteSpace(paneId, spaceId)
    return turn
  }

  return {
    record(paneId, cwd, step, spaceId) {
      if (!isActivityId(paneId)) return
      const turn = turnOf(paneId, cwd, spaceId)
      const line: LogLine = { t: "step", turn, at: at(), step }
      enqueue(() => append(paneId, line))
    },
    endTurn(paneId, cwd, spaceId) {
      if (!isActivityId(paneId)) return newId()
      const turn = turnOf(paneId, cwd, spaceId)
      turns.delete(paneId)
      const line: LogLine = { t: "turn", turn, at: at() }
      enqueue(() => append(paneId, line))
      return turn
    },
    link(paneId, turnId, messageId) {
      if (!isActivityId(paneId) || !isActivityId(turnId)) return
      const line: LogLine = { t: "reply", turn: turnId, at: at(), messageId }
      enqueue(() => append(paneId, line))
    },
    async read(paneId, turnId, from) {
      if (!isActivityId(paneId) || !isActivityId(turnId)) return null
      // A reply can be shown before its turn's last lines are on disk: wait for the writes queued so far.
      await queue
      try {
        await stat(fileOf(paneId))
      } catch {
        return null
      }
      return pageOfLines(fileLines(fileOf(paneId)), turnId, from, deps.secrets())
    },
    async lines(paneId) {
      if (!isActivityId(paneId)) return []
      let text: string
      try {
        text = await readFile(fileOf(paneId), "utf8")
      } catch {
        return []
      }
      // The part after the last newline may still be being written.
      const lines = text.split("\n").slice(0, -1)
      const secrets = deps.secrets()
      return lines.map((line) => redactSecrets(line, secrets))
    },
    async summaries() {
      let names: string[]
      try {
        names = await readdir(folder)
      } catch (error) {
        if (isMissing(error)) return []
        throw error
      }
      const out: ActivitySummary[] = []
      for (const name of names) {
        const paneId = name.endsWith(".jsonl") ? name.slice(0, -".jsonl".length) : ""
        if (!isActivityId(paneId)) continue
        try {
          out.push(await summaryOfLines(paneId, fileLines(fileOf(paneId))))
        } catch {
          // Unreadable now: kept, and looked at again next time.
        }
      }
      return out
    },
    remove(paneId) {
      if (!isActivityId(paneId)) return Promise.resolve()
      // Queued, so no write still waiting can bring the file back.
      const done = queue.then(() => rm(fileOf(paneId), { force: true }))
      queue = done.catch(() => undefined)
      places.delete(paneId)
      spaces.delete(paneId)
      return done
    },
    async idle() {
      for (let seen = queue; ; seen = queue) {
        await seen
        if (seen === queue) return
      }
    },
  }
}
