import { SUPPORTED_AGENT_TYPES, type Agent, type Message } from "../../src/shared/types.js"
import { saysStillRunning } from "../../src/shared/replyMarkers.js"
import { waitsForYou } from "./derive.js"
import { durationWords } from "./format.js"
import { limitWaitText } from "./limitWait.js"

const PULL_NUMBER = /\/pull\/(\d+)/

type ReplyMessage = Extract<Message, { kind: "reply" }>
interface PaneLatest {
  message?: Message
  reply?: ReplyMessage
}

function latestByPane(messages: Message[]): Map<string, PaneLatest> {
  const byPane = new Map<string, PaneLatest>()
  for (const message of messages) {
    const entry = byPane.get(message.paneId) ?? {}
    if (!entry.message || message.at >= entry.message.at) entry.message = message
    if (message.kind === "reply" && (!entry.reply || message.at >= entry.reply.at)) entry.reply = message
    byPane.set(message.paneId, entry)
  }
  return byPane
}

function since(at: string, now: number): string {
  return durationWords(now - Date.parse(at))
}

// The muted line under a member's name; the first match wins.
function statusLine(agent: Agent, { message: last, reply }: PaneLatest, now: number, acknowledged: ReadonlySet<string>): string | null {
  if (agent.gone) return "closed"
  if (!SUPPORTED_AGENT_TYPES.includes(agent.agentType)) return "no replies yet"
  if (agent.status === "blocked") return "blocked, needs you"
  if (agent.limitWait !== undefined && agent.status !== "working") return limitWaitText(agent.limitWait, now)
  if (last?.kind === "reply" && waitsForYou(last, acknowledged)) return `waiting on you for ${since(last.at, now)}`
  if (agent.status === "working" && last?.kind === "prompt") return `working for ${since(last.at, now)}`
  if (last !== undefined && saysStillRunning(last)) return `still running, ${since(last.at, now)}`
  const pull = reply ? PULL_NUMBER.exec(reply.text) : null
  return pull ? `last: PR #${pull[1]}` : null
}

// One pass over the messages for all members, keyed by pane id.
export function memberStatusLines(
  agents: Agent[],
  messages: Message[],
  now: number,
  acknowledged: ReadonlySet<string>,
): Map<string, string | null> {
  const byPane = latestByPane(messages)
  return new Map(agents.map((agent) => [agent.paneId, statusLine(agent, byPane.get(agent.paneId) ?? {}, now, acknowledged)]))
}
