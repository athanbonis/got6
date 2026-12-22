import { isRunningReply } from "../../shared/agentGuidance.js"
import { DIGEST_HEADER, parseDigest } from "../../shared/digest.js"
import { foldedReplyIds } from "../../shared/handoverLine.js"
import { NOTEBOOK_ASK, TAKEOVER_LINE } from "../../shared/notebook.js"
import { isQuietReply } from "../../shared/quietReply.js"
import { shownReplyText } from "../../shared/replyMarkers.js"
import type { Agent, FinishedJob, Message, Note } from "../../shared/types.js"

// The jobs agents finished lately, per space, from the stored messages: so they outlast the agent, a rename and a
// restart. Pure. The page keeps those of its own day.

// One local day at most, with the hour a clock change can add.
export const FINISHED_WINDOW_MS = 25 * 60 * 60 * 1000
const MAX_SAID = 400

type JobAgent = Pick<Agent, "paneId" | "name" | "status" | "subagents" | "gone" | "deskLead">

// The reply's first two lines with words, for the page to shorten; "" when it only has a digest.
export function firstSaid(text: string): string {
  const lines: string[] = []
  let fenced = false
  for (const line of shownReplyText(text).split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.toLowerCase() === DIGEST_HEADER.toLowerCase()) break
    if (/^(```|~~~)/.test(trimmed)) {
      fenced = !fenced
      continue
    }
    if (fenced || trimmed.startsWith("|") || !/[\p{L}\p{N}]/u.test(trimmed)) continue
    lines.push(trimmed)
    if (lines.length === 2) break
  }
  return lines.join("\n").slice(0, MAX_SAID)
}

interface PaneState {
  // The job's newest reply; null before its first one.
  last: Extract<Message, { kind: "reply" }> | null
  // Got6 asked for the notebook: the next reply is that, not work.
  notebook: boolean
  // A fresh session took over after the job was finished: what it says is no job until it gets a new prompt.
  resting: boolean
}

function isFinished(reply: Extract<Message, { kind: "reply" }>): boolean {
  if (reply.interim === true || isRunningReply(reply.text)) return false
  const digest = parseDigest(reply.text)
  return digest === null || digest.status === "done"
}

// A job is the prompts to an agent and its replies up to the next prompt; the last reply gives its time and words.
// Not a job: one that ended without a reply, still running, or reported blocked, failed or waiting on a decision, and
// one its live agent is still on.
export function finishedJobs(messages: readonly Message[], notes: readonly Note[], agents: readonly JobAgent[], now: number): Map<string, FinishedJob[]> {
  const since = new Date(now - FINISHED_WINDOW_MS).toISOString()
  let start = messages.length
  while (start > 0 && (messages[start - 1]?.at ?? "") >= since) start--
  const folded = foldedReplyIds(notes)
  const byPane = new Map(agents.map((agent) => [agent.paneId, agent]))
  const panes = new Map<string, PaneState>()
  const out = new Map<string, FinishedJob[]>()
  const close = (state: PaneState): void => {
    const reply = state.last
    state.last = null
    if (reply === null || !isFinished(reply)) return
    const job: FinishedJob = { id: reply.id, paneId: reply.paneId, name: byPane.get(reply.paneId)?.name ?? reply.agentName, at: reply.at, said: firstSaid(reply.text) }
    const list = out.get(reply.workspaceId)
    if (list) list.push(job)
    else out.set(reply.workspaceId, [job])
  }
  for (const message of messages.slice(start)) {
    if (message.kind === "blocked" || byPane.get(message.paneId)?.deskLead === true) continue
    const state = panes.get(message.paneId) ?? { last: null, notebook: false, resting: false }
    panes.set(message.paneId, state)
    if (message.kind === "prompt") {
      if (message.system === true) {
        // Got6's own words never start a new job.
        if (message.text.startsWith(NOTEBOOK_ASK)) state.notebook = true
        else if (message.text.startsWith(TAKEOVER_LINE)) {
          state.notebook = false
          state.resting = state.last !== null && isFinished(state.last)
        }
        continue
      }
      close(state)
      state.notebook = false
      state.resting = false
      continue
    }
    if (folded.has(message.id) || isQuietReply(message)) continue
    if (state.notebook) {
      state.notebook = false
      continue
    }
    if (!state.resting) state.last = message
  }
  for (const [paneId, state] of panes) {
    const agent = byPane.get(paneId)
    const busy = agent !== undefined && !agent.gone && (agent.status === "working" || agent.subagents.length > 0)
    // Writing its notebook or starting from it is not the job.
    if (!busy || state.notebook || state.resting) close(state)
  }
  for (const list of out.values()) list.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  return out
}
