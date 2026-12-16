import { mkdir } from "node:fs/promises"
import path from "node:path"
import { EMPTY_PROGRESS, parseProgress, withPicks, type SetupProgress } from "../../shared/firstRun.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// Where the first-run setup got to, so it can be resumed. setup.json is the CLI's own file; this is another.
export interface FirstRunStore {
  progress(): SetupProgress
  save(progress: SetupProgress): Promise<void>
  // Changes what is saved when its turn comes, so two changes at once both stay.
  update(change: (current: SetupProgress) => SetupProgress): Promise<void>
}

const FIRST_RUN_FILE = "first-run.json"

export function createMemoryFirstRun(persist: (text: string) => Promise<void> = async () => undefined, initial: SetupProgress = EMPTY_PROGRESS): FirstRunStore {
  let current = initial
  let queue: Promise<unknown> = Promise.resolve()
  const update: FirstRunStore["update"] = (change) => {
    const next = queue.then(async () => {
      const progress = change(current)
      await persist(JSON.stringify(progress))
      current = progress
    })
    queue = next.catch(() => undefined)
    return next
  }
  return { progress: () => current, save: (progress) => update(() => progress), update }
}

// known: the ids that exist now; a saved pick that is not one is dropped.
function parseFile(raw: string | null, known?: () => readonly string[]): SetupProgress {
  try {
    const progress = parseProgress(JSON.parse(raw ?? ""))
    return progress.picks === undefined || known === undefined ? progress : withPicks(progress, progress.picks.filter((id) => known().includes(id)))
  } catch {
    return EMPTY_PROGRESS
  }
}

export async function openFirstRun(dir: string, known?: () => readonly string[]): Promise<FirstRunStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FIRST_RUN_FILE)
  return createMemoryFirstRun((text) => writeAtomically(file, text), parseFile(await readOptional(file), known))
}
