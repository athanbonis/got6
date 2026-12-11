import { mkdir } from "node:fs/promises"
import path from "node:path"
import { EMPTY_PROGRESS, parseProgress, type SetupProgress } from "../../shared/firstRun.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// Where the first-run setup got to, so it can be resumed. setup.json is the CLI's own file; this is another.
export interface FirstRunStore {
  progress(): SetupProgress
  save(progress: SetupProgress): Promise<void>
}

const FIRST_RUN_FILE = "first-run.json"

export function createMemoryFirstRun(persist: (text: string) => Promise<void> = async () => undefined, initial: SetupProgress = EMPTY_PROGRESS): FirstRunStore {
  let current = initial
  let queue: Promise<unknown> = Promise.resolve()
  return {
    progress: () => current,
    save: (progress) => {
      const write = async (): Promise<void> => {
        await persist(JSON.stringify(progress))
        current = progress
      }
      const next = queue.then(write)
      queue = next.catch(() => undefined)
      return next
    },
  }
}

function parseFile(raw: string | null): SetupProgress {
  try {
    return parseProgress(JSON.parse(raw ?? ""))
  } catch {
    return EMPTY_PROGRESS
  }
}

export async function openFirstRun(dir: string): Promise<FirstRunStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FIRST_RUN_FILE)
  return createMemoryFirstRun((text) => writeAtomically(file, text), parseFile(await readOptional(file)))
}
