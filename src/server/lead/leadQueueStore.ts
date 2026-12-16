import { mkdir } from "node:fs/promises"
import path from "node:path"
import { readOptional, writeAtomically } from "../core/folders.js"
import { parseLeadQueue, type LeadQueueStore, type QueuedTask } from "./leadQueue.js"

// Lead desk: the lead's held messages, lead-queue.json in the data folder. Agent-neutral.

export const LEAD_QUEUE_FILE = "lead-queue.json"

export function parseLeadQueueFile(raw: string | null): QueuedTask[] {
  try {
    return parseLeadQueue(JSON.parse(raw ?? ""))
  } catch {
    return []
  }
}

export async function openLeadQueue(dir: string): Promise<LeadQueueStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, LEAD_QUEUE_FILE)
  const initial = parseLeadQueueFile(await readOptional(file))
  let queue: Promise<void> = Promise.resolve()
  return {
    initial,
    // In order, one at a time; a failed write is dropped (the next save carries everything).
    save: (tasks) => {
      queue = queue.then(() => writeAtomically(file, JSON.stringify({ version: 1, tasks }, null, 2))).then(() => undefined, () => undefined)
      return queue
    },
  }
}
