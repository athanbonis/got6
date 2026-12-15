import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { readItems } from "../../shared/stepItems.js"
import type { AgentSteps } from "../../shared/types.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import type { StepList } from "./stepTools.js"

// Step lists kept on disk (agent-steps.json in the data folder), so a restart or a new session keeps the last list. Agent-neutral.

export const STEPS_FILE = "agent-steps.json"
// Panes kept; the ones written longest ago go first.
export const MAX_SAVED_PANES = 200

export interface SavedList {
  sessionId: string | null
  list: StepList
}

export interface SavedSteps {
  lists: Record<string, SavedList>
  progress: Record<string, AgentSteps>
}

const count = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0

function readList(value: unknown): SavedList | null {
  if (!isRecord(value) || (value.sessionId !== null && typeof value.sessionId !== "string") || !isRecord(value.list) || !Array.isArray(value.list.steps)) return null
  const steps: StepList["steps"] = []
  for (const step of value.list.steps) {
    if (!isRecord(step) || typeof step.text !== "string" || typeof step.done !== "boolean") return null
    steps.push({ text: step.text, done: step.done })
  }
  const current = value.list.current
  if (current !== null && !count(current)) return null
  return { sessionId: value.sessionId, list: { steps, current } }
}

function readProgress(value: unknown): AgentSteps | null {
  if (!isRecord(value) || !count(value.done) || !count(value.total) || value.total === 0) return null
  const items = readItems(value.items)
  return {
    done: value.done,
    total: value.total,
    ...(typeof value.now === "string" ? { now: value.now } : {}),
    ...(items === null ? {} : { items }),
    ...(count(value.grewFrom) ? { grewFrom: value.grewFrom } : {}),
    ...(typeof value.at === "number" && Number.isFinite(value.at) ? { at: value.at } : {}),
  }
}

export function parseStepsFile(raw: string | null): SavedSteps {
  const out: SavedSteps = { lists: {}, progress: {} }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw ?? "")
  } catch {
    return out
  }
  if (!isRecord(parsed)) return out
  if (isRecord(parsed.lists)) {
    for (const [paneId, value] of Object.entries(parsed.lists)) {
      const list = readList(value)
      if (list !== null) out.lists[paneId] = list
    }
  }
  if (isRecord(parsed.progress)) {
    for (const [paneId, value] of Object.entries(parsed.progress)) {
      const progress = readProgress(value)
      if (progress !== null) out.progress[paneId] = progress
    }
  }
  return out
}

// What is written: only the newest MAX_SAVED_PANES by the time written.
export function serializeSteps(saved: SavedSteps): string {
  const newest = Object.entries(saved.progress)
    .sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0))
    .slice(0, MAX_SAVED_PANES)
  const progress = Object.fromEntries(newest)
  const lists = Object.fromEntries(Object.entries(saved.lists).filter(([paneId]) => paneId in progress || !(paneId in saved.progress)).slice(-MAX_SAVED_PANES))
  return JSON.stringify({ lists, progress })
}

export interface StepStore {
  initial: SavedSteps
  saveList: (paneId: string, saved: SavedList) => void
  saveProgress: (paneId: string, steps: AgentSteps) => void
}

export async function openStepStore(dir: string): Promise<StepStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, STEPS_FILE)
  const initial = parseStepsFile(await readOptional(file))
  const now: SavedSteps = { lists: { ...initial.lists }, progress: { ...initial.progress } }
  let queue: Promise<unknown> = Promise.resolve()
  // In order, one at a time; a failed write is dropped (the next save carries everything).
  const write = (): void => {
    const text = serializeSteps(now)
    queue = queue.then(() => writeAtomically(file, text)).catch(() => undefined)
  }
  return {
    initial,
    saveList: (paneId, saved) => {
      now.lists[paneId] = saved
      write()
    },
    saveProgress: (paneId, steps) => {
      now.progress[paneId] = steps
      write()
    },
  }
}
