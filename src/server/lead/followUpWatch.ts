import { parseDigest } from "../../shared/digest.js"
import type { FollowOutcome } from "../../shared/followUp.js"
import type { Message } from "../../shared/types.js"

// Follow-ups: how an agent or a GitHub run counts as finished. Pure. Agent-neutral.

// The first reply of the agent after `since` that ends with a done or failed digest: done is success, failed is failure.
// blocked and decision digests, and replies without a digest, don't count. Read from saved messages, so a reply that
// came while Got6 was down is found.
export function agentOutcome(messages: readonly Message[], paneId: string, since: string): FollowOutcome | null {
  const after = Date.parse(since)
  const replies = messages.filter((message): message is Extract<Message, { kind: "reply" }> => message.kind === "reply" && message.paneId === paneId && Date.parse(message.at) > after)
  replies.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  for (const reply of replies) {
    const status = parseDigest(reply.text)?.status
    if (status === "done") return "success"
    if (status === "failed") return "failure"
  }
  return null
}

// The `changed` line of the same digest agentOutcome counted: what the agent says it did, one line; null when none.
export function agentReportLine(messages: readonly Message[], paneId: string, since: string): string | null {
  const after = Date.parse(since)
  const replies = messages.filter((message): message is Extract<Message, { kind: "reply" }> => message.kind === "reply" && message.paneId === paneId && Date.parse(message.at) > after)
  replies.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  for (const reply of replies) {
    const digest = parseDigest(reply.text)
    if (digest?.status === "done" || digest?.status === "failed") return digest.changed === "" ? null : digest.changed
  }
  return null
}

export interface RunView {
  status: string
  conclusion: string
  attempt: number
}

export const runViewArgs = (repo: string, runId: string): string[] => ["run", "view", runId, "--repo", repo, "--json", "status,conclusion,attempt"]

// gh's answer; null when it isn't one.
export function parseRunView(stdout: string): RunView | null {
  try {
    const value: unknown = JSON.parse(stdout)
    if (typeof value !== "object" || value === null) return null
    const one = value as Record<string, unknown>
    if (typeof one.status !== "string" || typeof one.attempt !== "number" || !Number.isInteger(one.attempt)) return null
    return { status: one.status, conclusion: typeof one.conclusion === "string" ? one.conclusion : "", attempt: one.attempt }
  } catch {
    return null
  }
}

// Not finished: null. Finished: success only for the conclusion "success"; failure, cancelled, timed_out and the rest are failure.
export function runOutcome(view: RunView): FollowOutcome | null {
  if (view.status !== "completed") return null
  return view.conclusion === "success" ? "success" : "failure"
}
