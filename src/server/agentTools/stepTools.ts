import { isRecord } from "../../shared/guards.js"
import type { StepItem } from "../../shared/types.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { REPORT_STEPS_TOOL } from "../engine/toolNames.js"

// report_steps: an agent reports its step list and marks steps done; it feeds progress bars and the shell's project panel (OpenSteps).
// No list, no bar. Agent-neutral.

export const MAX_STEPS = 30
export const MAX_STEP_TEXT = 120
export const STEP_CALLS = 60
export const STEP_WINDOW_MS = 10 * 60_000

export interface StepList {
  steps: { text: string; done: boolean }[]
  // 0-based index of the step in progress, if any.
  current: number | null
}

export type StepsInput = { steps?: string[]; done?: number[]; current?: number }
export type StepsCheck = { ok: true; input: StepsInput } | { ok: false; error: string }

const place = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_STEPS ? value : null)

export function checkStepsInput(args: unknown): StepsCheck {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const input: StepsInput = {}
  if (args.steps !== undefined) {
    if (!Array.isArray(args.steps) || args.steps.length === 0 || args.steps.length > MAX_STEPS) return { ok: false, error: `steps: 1 to ${MAX_STEPS} short texts.` }
    const texts: string[] = []
    for (const entry of args.steps) {
      const text = typeof entry === "string" ? entry.replace(/\s+/g, " ").trim() : ""
      if (text === "") return { ok: false, error: "steps: each step is a non-empty text." }
      texts.push(text.slice(0, MAX_STEP_TEXT))
    }
    input.steps = texts
  }
  if (args.done !== undefined) {
    if (!Array.isArray(args.done) || args.done.length > MAX_STEPS) return { ok: false, error: "done: step numbers, counted from 1." }
    const places = args.done.map(place)
    if (places.some((entry) => entry === null)) return { ok: false, error: `done: whole numbers from 1 to ${MAX_STEPS}.` }
    input.done = places.filter((entry): entry is number => entry !== null)
  }
  if (args.current !== undefined) {
    const at = place(args.current)
    if (at === null) return { ok: false, error: `current: a whole number from 1 to ${MAX_STEPS}.` }
    input.current = at
  }
  if (input.steps === undefined && input.done === undefined && input.current === undefined) return { ok: false, error: "Give steps, done or current." }
  return { ok: true, input }
}

// The new list after one call; null with a reason when the call does not fit the list.
export function applySteps(list: StepList | null, input: StepsInput): { list: StepList } | { error: string } {
  let next: StepList | null = input.steps === undefined ? list : { steps: input.steps.map((text) => ({ text, done: false })), current: null }
  if (next === null) return { error: "No step list yet. Send steps first." }
  const size = next.steps.length
  const bad = [...(input.done ?? []), ...(input.current === undefined ? [] : [input.current])].find((at) => at > size)
  if (bad !== undefined) return { error: `Step ${bad} does not exist; the list has ${size}.` }
  next = { steps: next.steps.map((step, index) => ({ ...step, done: step.done || (input.done ?? []).includes(index + 1) })), current: next.current }
  if (input.current !== undefined) next.current = input.current - 1
  // A finished step is no longer the one in progress.
  if (next.current !== null && next.steps[next.current]?.done === true) next.current = null
  return { list: next }
}

// What Progress gets: open, done, total, and the step in progress. Agents send only done as they go, so with no
// current the first open step is taken as the one in progress.
export function stepCounts(list: StepList): { open: number; done: number; total: number; now?: string; items: StepItem[] } {
  const done = list.steps.filter((step) => step.done).length
  const at = list.current ?? list.steps.findIndex((step) => !step.done)
  const now = list.steps[at]?.text
  const items = list.steps.map((step, index): StepItem => ({ text: step.text, state: step.done ? "done" : index === at ? "now" : "open" }))
  return { open: list.steps.length - done, done, total: list.steps.length, ...(now === undefined ? {} : { now }), items }
}

// Lists per agent and session, saved when a store is given (a restart keeps them); call times in memory.
export interface StepBook {
  // A call from the agent in this session; the new list, or why not.
  report(paneId: string, sessionId: string | null, input: StepsInput): { list: StepList } | { error: string }
  // The agent has a list in this session.
  has(paneId: string, sessionId: string | null): boolean
}

export interface ListKeeping {
  initial: Readonly<Record<string, { sessionId: string | null; list: StepList }>>
  save: (paneId: string, saved: { sessionId: string | null; list: StepList }) => void
}

export function createStepBook(now: () => number = Date.now, keeping?: ListKeeping): StepBook {
  const lists = new Map<string, { sessionId: string | null; list: StepList }>(Object.entries(keeping?.initial ?? {}))
  const calls = new Map<string, number[]>()
  return {
    has: (paneId, sessionId) => lists.get(paneId)?.sessionId === sessionId,
    report(paneId, sessionId, input) {
      const recent = (calls.get(paneId) ?? []).filter((at) => now() - at < STEP_WINDOW_MS)
      if (recent.length >= STEP_CALLS) return { error: `At most ${STEP_CALLS} calls per ${STEP_WINDOW_MS / 60_000} minutes. Update your steps less often.` }
      calls.set(paneId, [...recent, now()])
      const known = lists.get(paneId)
      const result = applySteps(known !== undefined && known.sessionId === sessionId ? known.list : null, input)
      if ("list" in result) {
        lists.set(paneId, { sessionId, list: result.list })
        keeping?.save(paneId, { sessionId, list: result.list })
      }
      return result
    },
  }
}

export interface ReportStepsDeps {
  paneId: string
  snapshot: () => EngineSnapshot | null
  book: StepBook
  // Hands the counts to the progress bars.
  publish: (paneId: string, sessionId: string | null, counts: ReturnType<typeof stepCounts>) => void
}

export function reportStepsTool(deps: ReportStepsDeps): McpTool {
  return {
    name: REPORT_STEPS_TOOL,
    description: `Shows your progress to the owner as a checklist. Send your plan once as steps: short texts that each name the concrete thing for this task (such as "Settings: Make default button" or "Fix the retry in the upload route"), never generic ones like "Implement changes" or "Run tests". Then call again only with done (step numbers, from 1) when a step is finished; the next open step shows as in progress. Steps that finish together go in one call. Only report real work; at most ${MAX_STEPS} steps.`,
    inputSchema: {
      type: "object",
      properties: {
        steps: { type: "array", items: { type: "string" }, description: `The whole step list; replaces the old one (max ${MAX_STEPS}, ${MAX_STEP_TEXT} characters each).` },
        done: { type: "array", items: { type: "integer" }, description: "Step numbers finished, counted from 1." },
        current: { type: "integer", description: "Only when you work out of order: the step you are on now, counted from 1." },
      },
    },
    call: async (args) => {
      const checked = checkStepsInput(args)
      if (!checked.ok) return { text: checked.error, isError: true }
      const me = deps.snapshot()?.agents.find((candidate) => candidate.paneId === deps.paneId)
      if (me === undefined) return { text: "Got6 can't see you right now. Try again in a minute.", isError: true }
      const result = deps.book.report(me.paneId, me.sessionId, checked.input)
      if ("error" in result) return { text: result.error, isError: true }
      const counts = stepCounts(result.list)
      deps.publish(me.paneId, me.sessionId, counts)
      return { text: `${counts.done} of ${counts.total} steps done.`, isError: false }
    },
  }
}
