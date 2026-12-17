import { SOURCE_ORDER, type FoundProject, type SourceId, type SourceItem } from "../../shared/foundProjects.js"
import { searchingSources, type FoundSnapshot, type SourceState } from "../../shared/foundSnapshot.js"
import type { SourceResult } from "./importSources.js"

// Setup's "Your projects" as a run: all sources start at once, and a snapshot goes out each time some finish, so the
// owner sees rows and statuses as they come. A source that takes longer than the limit counts as not answering.

export const SOURCE_LIMIT_MS = 8000

export interface RunDeps {
  tasks: Record<SourceId, () => Promise<SourceResult>>
  // Every find so far, looked at and merged into rows (git is asked about each folder here).
  resolve: (items: SourceItem[]) => Promise<FoundProject[]>
  limitMs?: number
}

const LATE: SourceResult = { items: [], availability: "not_running", note: null }

// A task's result, or LATE once the limit passes; the timer never outlives the task.
async function within(task: () => Promise<SourceResult>, limitMs: number): Promise<SourceResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<SourceResult>((resolve) => {
    timer = setTimeout(() => resolve(LATE), limitMs)
  })
  try {
    return await Promise.race([task().catch((): SourceResult => LATE), late])
  } finally {
    clearTimeout(timer)
  }
}

function stateOf(result: SourceResult, projects: readonly FoundProject[], id: SourceId): SourceState {
  if (result.availability === "installed") return { kind: "found", count: projects.filter((project) => project.source === id).length }
  return { kind: result.availability }
}

export async function* runFinder(deps: RunDeps): AsyncGenerator<FoundSnapshot> {
  const limit = deps.limitMs ?? SOURCE_LIMIT_MS
  const results = new Map<SourceId, SourceResult>()
  const sources = searchingSources()
  let projects: FoundProject[] = []
  let waiting: ((id: SourceId) => void) | null = null
  const arrived: SourceId[] = []
  for (const id of SOURCE_ORDER) {
    void within(deps.tasks[id], limit).then((result) => {
      results.set(id, result)
      arrived.push(id)
      waiting?.(id)
    })
  }
  // The sources whose finds are in the list: a source that arrives while rows are being looked at waits for the next round.
  const included = new Set<SourceId>()
  const snapshot = (): FoundSnapshot => ({
    sources: { ...sources },
    projects,
    notes: SOURCE_ORDER.flatMap((id) => {
      const note = included.has(id) ? results.get(id)?.note : null
      return note === null || note === undefined ? [] : [note]
    }),
    done: included.size === SOURCE_ORDER.length,
  })
  yield snapshot()
  while (included.size < SOURCE_ORDER.length) {
    if (arrived.length === 0) await new Promise<void>((resolve) => (waiting = () => resolve()))
    waiting = null
    const batch = arrived.splice(0)
    for (const id of batch) included.add(id)
    if (batch.some((id) => (results.get(id)?.items.length ?? 0) > 0)) {
      const items = SOURCE_ORDER.flatMap((id) => (included.has(id) ? (results.get(id)?.items ?? []) : []))
      projects = await deps.resolve(items).catch(() => projects)
    }
    for (const id of included) {
      const result = results.get(id)
      if (result !== undefined) sources[id] = stateOf(result, projects, id)
    }
    yield snapshot()
  }
}
