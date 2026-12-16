import { mkdir } from "node:fs/promises"
import path from "node:path"
import { readOptional, writeAtomically } from "../core/folders.js"
import { parseLimitWaits, type LimitWait, type LimitWaitStore } from "./limitWait.js"

// Agents waiting for their usage limit to reset, limit-waits.json in the data folder. Agent-neutral.

export const LIMIT_WAITS_FILE = "limit-waits.json"

export function parseLimitWaitsFile(raw: string | null): LimitWait[] {
  try {
    return parseLimitWaits(JSON.parse(raw ?? ""))
  } catch {
    return []
  }
}

export async function openLimitWaits(dir: string): Promise<LimitWaitStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, LIMIT_WAITS_FILE)
  const initial = parseLimitWaitsFile(await readOptional(file))
  let queue: Promise<void> = Promise.resolve()
  return {
    initial,
    // In order, one at a time; a failed write is dropped (the next save carries everything).
    save: (waits) => {
      queue = queue.then(() => writeAtomically(file, JSON.stringify({ version: 1, waits }, null, 2))).then(() => undefined, () => undefined)
      return queue
    },
  }
}
