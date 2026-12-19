import { checkFollowMessage, checkPrWait, checkRun, checkTimerMinutes, isFollowWhen, type FollowAfter, type FollowAgent, type FollowResult, type FollowTo, type FollowUp } from "../../shared/followUp.js"

// Follow-ups in schedule.json: a damaged entry is dropped, never trusted.

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null)
const record = (value: unknown): Record<string, unknown> | null => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null)

function agentOf(one: Record<string, unknown>): FollowAgent | null {
  const paneId = text(one.paneId)
  const workspaceId = text(one.workspaceId)
  const name = text(one.name)
  const space = typeof one.space === "string" ? one.space : null
  return paneId === null || workspaceId === null || name === null || space === null ? null : { paneId, workspaceId, name, space }
}

function parseAfter(value: unknown): FollowAfter | null {
  const one = record(value)
  if (one === null) return null
  if (one.kind === "agent") {
    const agent = agentOf(one)
    return agent === null ? null : { kind: "agent", ...agent }
  }
  if (one.kind === "run") {
    const run = checkRun(one.repo, one.runId)
    return run === null ? null : { kind: "run", ...run }
  }
  if (one.kind === "pr") {
    const pr = checkPrWait(typeof one.pr === "number" ? String(one.pr) : one.pr, one.repo, one.events)
    return pr === null || !Array.isArray(one.events) ? null : { kind: "pr", ...pr }
  }
  if (one.kind === "timer") {
    const minutes = checkTimerMinutes(one.minutes)
    return minutes === null ? null : { kind: "timer", minutes }
  }
  return null
}

function parseTo(value: unknown): FollowTo | null {
  const one = record(value)
  if (one === null) return null
  if (one.kind === "lead") return { kind: "lead" }
  if (one.kind !== "agent") return null
  const agent = agentOf(one)
  return agent === null ? null : { kind: "agent", ...agent }
}

const RESULTS: readonly FollowResult[] = ["sent", "dropped", "expired", "failed"]

export function parseFollowUp(value: unknown): FollowUp | null {
  const one = record(value)
  if (one === null) return null
  const id = text(one.id)
  const createdAt = text(one.createdAt)
  const message = checkFollowMessage(one.message)
  const after = parseAfter(one.after)
  const to = parseTo(one.to)
  if (id === null || createdAt === null || !Number.isFinite(Date.parse(createdAt)) || message === null || after === null || to === null || !isFollowWhen(one.when)) return null
  const finishedAt = text(one.finishedAt)
  const result = RESULTS.find((known) => known === one.result)
  return {
    id,
    after,
    when: one.when,
    to,
    message,
    createdAt,
    ...(Array.isArray(one.requested) && one.requested.every((name) => typeof name === "string") ? { requested: one.requested as string[] } : {}),
    ...(typeof one.attempt === "number" && Number.isInteger(one.attempt) ? { attempt: one.attempt } : {}),
    ...(one.held === "lead_paused" && (finishedAt === null || result === undefined) ? { held: "lead_paused" as const } : {}),
    ...(finishedAt !== null && result !== undefined ? { finishedAt, result } : {}),
    ...(typeof one.note === "string" ? { note: one.note } : {}),
  }
}
