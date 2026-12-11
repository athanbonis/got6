import { mkdir } from "node:fs/promises"
import path from "node:path"
import { parseWakeState, type WakeState } from "./leadWake.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// Lead desk: the wake's held state, lead-wake.json in the data folder. Agent-neutral.

export const WAKE_FILE = "lead-wake.json"

export interface WakeStore {
  initial: WakeState | null
  save: (state: WakeState) => void
}

export function parseWakeFile(raw: string | null): WakeState | null {
  try {
    return parseWakeState(JSON.parse(raw ?? ""))
  } catch {
    return null
  }
}

export async function openLeadWake(dir: string): Promise<WakeStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, WAKE_FILE)
  const initial = parseWakeFile(await readOptional(file))
  let queue: Promise<unknown> = Promise.resolve()
  return {
    initial,
    // In order, one at a time; a failed write is dropped (the next save carries everything).
    save: (state) => {
      queue = queue.then(() => writeAtomically(file, JSON.stringify(state))).catch(() => undefined)
    },
  }
}
