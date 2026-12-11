import { isRecord } from "../../shared/guards.js"
import { MAX_ANSWER, MAX_QUESTION, MAX_REASON } from "../spaces/decisionLog.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { RECORD_DECISION_TOOL } from "../engine/toolNames.js"

// record_decision: the lead (any space) or an agent (its own space) adds a decision made in chat to the space's
// decisions file. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]

export const RECORDS_PER_AGENT = 30
export const RECORD_WINDOW_MS = 60 * 60_000

export type RecordInput = { space: string | null; question: string; answer: string; reason: string }
export type RecordCheck = { ok: true; input: RecordInput } | { ok: false; error: string }

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return trimmed === "" || trimmed.length > max ? null : trimmed
}

export function checkRecordInput(args: unknown): RecordCheck {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const space = args.space === undefined || args.space === null || args.space === "" ? null : text(args.space, 100)
  if (space === null && args.space !== undefined && args.space !== null && args.space !== "") return { ok: false, error: "space: the space's name." }
  const question = text(args.question, 1000)
  if (question === null) return { ok: false, error: "question: what was decided, one line." }
  const answer = text(args.answer, 1000)
  if (answer === null) return { ok: false, error: "answer: the decision, one line." }
  const reason = args.reason === undefined || args.reason === null ? "" : typeof args.reason === "string" ? args.reason.trim() : null
  if (reason === null || reason.length > 1000) return { ok: false, error: "reason: one line, optional." }
  return { ok: true, input: { space, question, answer, reason } }
}

// Calls per agent in the window, in memory.
export interface RecordLimiter {
  check(paneId: string): boolean
  record(paneId: string): void
}

export function createRecordLimiter(now: () => number = Date.now): RecordLimiter {
  const calls = new Map<string, number[]>()
  const recent = (paneId: string): number[] => (calls.get(paneId) ?? []).filter((at) => now() - at < RECORD_WINDOW_MS)
  return {
    check: (paneId) => recent(paneId).length < RECORDS_PER_AGENT,
    record: (paneId) => calls.set(paneId, [...recent(paneId), now()]),
  }
}

export type RecordedEntry = { workspaceId: string; question: string; answer: string; reason: string; who: string; link: string }

export interface RecordDecisionDeps {
  paneId: string
  // lead: any space but the desk, by name; agent: only its own.
  role: "lead" | "agent"
  snapshot: () => EngineSnapshot | null
  deskWorkspaceId: () => string | null
  // A refusal while the lead is paused or off; null when it may call.
  blocked?: () => string | null
  limiter: RecordLimiter
  // Appends the line; the file's path.
  record: (entry: RecordedEntry) => Promise<string>
}

const refuse = (text: string): { text: string; isError: boolean } => ({ text, isError: true })

export function recordDecisionTool(deps: RecordDecisionDeps): McpTool {
  const lead = deps.role === "lead"
  return {
    name: RECORD_DECISION_TOOL,
    description: `Adds a decision made in chat to the space's decisions file (DECISIONS.md), one line. Only for what was actually decided; not for questions (use ask_owner or a card). ${lead ? "Name the space." : `Your own space only; at most ${RECORDS_PER_AGENT} per hour.`}`,
    inputSchema: {
      type: "object",
      properties: {
        space: { type: "string", description: lead ? "The space's name." : "Your space's name; optional." },
        question: { type: "string", description: `What was decided, one line (kept to ${MAX_QUESTION} characters).` },
        answer: { type: "string", description: `The decision, one line (kept to ${MAX_ANSWER} characters).` },
        reason: { type: "string", description: `Why, one line, optional (kept to ${MAX_REASON} characters).` },
      },
      required: lead ? ["space", "question", "answer"] : ["question", "answer"],
    },
    call: async (args) => {
      const blocked = deps.blocked?.() ?? null
      if (blocked !== null) return refuse(blocked)
      const checked = checkRecordInput(args)
      if (!checked.ok) return refuse(checked.error)
      const snapshot = deps.snapshot()
      const me = snapshot?.agents.find((candidate) => candidate.paneId === deps.paneId)
      if (!snapshot || !me) return refuse("Got6 can't see you right now. Try again in a minute.")
      const space = lead ? leadSpace(snapshot, deps.deskWorkspaceId(), checked.input.space) : ownSpace(snapshot, me, deps.deskWorkspaceId(), checked.input.space)
      if (!space.ok) return refuse(space.error)
      if (!lead && !deps.limiter.check(me.paneId)) return refuse(`At most ${RECORDS_PER_AGENT} decisions per hour. Wait, or say it in your reply.`)
      const { question, answer, reason } = checked.input
      const who = lead ? "lead" : me.name
      const link = `#/space/${encodeURIComponent(me.workspaceId)}`
      let file: string
      try {
        file = await deps.record({ workspaceId: space.id, question, answer, reason, who, link })
      } catch {
        return refuse("Could not write the decisions file. Try again later.")
      }
      if (!lead) deps.limiter.record(me.paneId)
      return { text: `Recorded in ${file}.`, isError: false }
    },
  }
}

type SpaceLookup = { ok: true; id: string } | { ok: false; error: string }

function leadSpace(snapshot: EngineSnapshot, deskId: string | null, name: string | null): SpaceLookup {
  if (name === null) return { ok: false, error: "space: the space's name. Call status for the names." }
  const wanted = name.toLowerCase()
  const space = snapshot.spaces.find((candidate) => candidate.id !== deskId && candidate.label.toLowerCase() === wanted)
  return space ? { ok: true, id: space.id } : { ok: false, error: `No space "${name}". Call status for the names.` }
}

function ownSpace(snapshot: EngineSnapshot, me: SnapshotAgent, deskId: string | null, name: string | null): SpaceLookup {
  if (me.workspaceId === deskId) return { ok: false, error: "Not from the Lead desk." }
  const label = snapshot.spaces.find((candidate) => candidate.id === me.workspaceId)?.label ?? ""
  if (name !== null && name.toLowerCase() !== label.toLowerCase()) return { ok: false, error: `Only your own space${label === "" ? "" : ` (${label})`}.` }
  return { ok: true, id: me.workspaceId }
}
