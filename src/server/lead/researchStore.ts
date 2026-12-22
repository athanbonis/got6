import { mkdir, readFile } from "node:fs/promises"
import path from "node:path"
import { writeAtomically } from "../core/folders.js"
import { isRecord } from "../../shared/guards.js"
import { DEFAULT_BUDGET, MAX_NOTES_INLINE, NO_SPEND, parseBudget, type ResearchBudget, type ResearchEnd, type ResearchPhase, type Spend } from "../../shared/research.js"

// research.json in the data folder: the owner's switch for the next task, their default cap, and the last research runs
// with the builder start each one holds. Kept so a restart neither loses a held start nor starts a builder twice.

const FILE = "research.json"
const MAX_BYTES = 2 * 1024 * 1024
export const MAX_RUNS = 20

export interface ResearchAgentRef {
  paneId: string
  name: string
}

export interface ResearchRun {
  id: string
  // Epoch ms.
  at: number
  spaceId: string
  spaceLabel: string
  topic: string
  // The lead's start_agent arguments for the builder, as it sent them (checked again when read).
  held: Record<string, unknown>
  budget: ResearchBudget
  by: "owner" | "preset"
  phase: ResearchPhase
  end: ResearchEnd
  kind: string
  login: boolean
  researcher: ResearchAgentRef | null
  builder: ResearchAgentRef | null
  startedAt: number | null
  endedAt: number | null
  // The dollar cap now: the budget's plus each "$1 more".
  capUsd: number
  // When the time limit counts from: the start, or the last "$1 more".
  clockFrom: number | null
  spent: Spend
  notes: string | null
  // What the notes file held last, so "$1 more" can go on after its agent (and folder) is gone.
  saved: string | null
  more: boolean
  error: string | null
}

export interface ResearchData {
  armed: ResearchBudget | null
  budget: ResearchBudget
  runs: ResearchRun[]
}

export interface ResearchStore {
  data(): ResearchData
  change(edit: (data: ResearchData) => ResearchData): Promise<ResearchData>
}

const PHASES: readonly ResearchPhase[] = ["asked", "researching", "building", "skipped", "failed"]
const ENDS: readonly ResearchEnd[] = ["done", "cap", "time", "stopped", null]

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)
const text = (value: unknown, max = 400): string | null => (typeof value === "string" && value.length <= max ? value : null)

function agentRef(raw: unknown): ResearchAgentRef | null {
  if (!isRecord(raw)) return null
  const paneId = text(raw.paneId, 200)
  const name = text(raw.name, 200)
  return paneId === null || name === null ? null : { paneId, name }
}

function parseRun(raw: unknown): ResearchRun | null {
  if (!isRecord(raw)) return null
  const id = text(raw.id, 80)
  const at = num(raw.at)
  const spaceId = text(raw.spaceId, 200)
  const spaceLabel = text(raw.spaceLabel, 200)
  const topic = text(raw.topic, 200)
  const budget = parseBudget(raw.budget)
  const kind = text(raw.kind, 40)
  const phase = PHASES.find((one) => one === raw.phase)
  const end = ENDS.find((one) => one === (raw.end ?? null))
  const capUsd = num(raw.capUsd)
  if (id === null || at === null || spaceId === null || spaceLabel === null || topic === null || budget === null || kind === null || phase === undefined || end === undefined || capUsd === null || !isRecord(raw.held)) return null
  const spent = isRecord(raw.spent) && num(raw.spent.usd) !== null && num(raw.spent.tokens) !== null ? { usd: num(raw.spent.usd) as number, tokens: num(raw.spent.tokens) as number } : NO_SPEND
  return {
    id,
    at,
    spaceId,
    spaceLabel,
    topic,
    held: raw.held,
    budget,
    by: raw.by === "owner" ? "owner" : "preset",
    phase,
    end,
    kind,
    login: raw.login === true,
    researcher: agentRef(raw.researcher),
    builder: agentRef(raw.builder),
    startedAt: num(raw.startedAt),
    endedAt: num(raw.endedAt),
    capUsd,
    clockFrom: num(raw.clockFrom),
    spent,
    notes: text(raw.notes, 4096),
    saved: text(raw.saved, MAX_NOTES_INLINE),
    more: raw.more === true,
    error: text(raw.error, 400),
  }
}

export function parseResearchData(raw: unknown): ResearchData {
  const found = isRecord(raw) ? raw : {}
  const runs = (Array.isArray(found.runs) ? found.runs : []).flatMap((one) => {
    const run = parseRun(one)
    return run === null ? [] : [run]
  })
  return { armed: parseBudget(found.armed), budget: parseBudget(found.budget) ?? DEFAULT_BUDGET, runs: runs.slice(-MAX_RUNS) }
}

export async function openResearchStore(dir: string): Promise<ResearchStore> {
  const file = path.join(dir, FILE)
  let value: ResearchData = parseResearchData({})
  try {
    const raw = await readFile(file, "utf8")
    value = parseResearchData(raw.length > MAX_BYTES ? {} : JSON.parse(raw))
  } catch {
    // Missing or unreadable: nothing armed, the default cap, no runs; written on the next change.
  }
  return memoryStore(value, async (next) => {
    await mkdir(dir, { recursive: true })
    await writeAtomically(file, JSON.stringify(next, null, 2))
  })
}

// One change at a time; a failed write changes nothing.
export function memoryStore(initial: ResearchData, write: (data: ResearchData) => Promise<void> = async () => undefined): ResearchStore {
  let value = initial
  let queue: Promise<unknown> = Promise.resolve()
  return {
    data: () => value,
    change(edit) {
      const done = queue.then(async () => {
        const next = edit(value)
        if (next === value) return value
        const kept = { ...next, runs: next.runs.slice(-MAX_RUNS) }
        await write(kept)
        value = kept
        return kept
      })
      queue = done.catch(() => undefined)
      return done
    },
  }
}
