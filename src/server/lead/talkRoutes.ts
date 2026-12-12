import type { FastifyInstance } from "fastify"
import type { TalkPoll } from "../../shared/talk.js"
import type { Message } from "../../shared/types.js"
import type { Engine, EngineSnapshot } from "../engine/engine.js"
import { queryText } from "../core/requestParams.js"
import type { Store } from "../messages/store.js"

// Talk mode (beta): what the page polls while it waits for the lead's answer to a talk message. Small and local, so it
// can be asked every few hundred milliseconds instead of the whole /api/state. Agent-neutral: the draft is there only
// when the lead's kind reports its text as it writes it; otherwise the page speaks the reply once it is stored.

export interface TalkRouteDeps {
  engine: Pick<Engine, "draft">
  store: Pick<Store, "all">
  poller: { current(): EngineSnapshot | null }
  // The desk's lead now; null when there is none.
  leadPane: () => string | null
  talkOn: () => boolean
}

// The lead's first reply after the given message, which must be in the lead's pane; null when there is none yet.
export function talkReplyAfter(messages: readonly Message[], afterId: string, paneId: string): { id: string; text: string } | null {
  const at = messages.findIndex((message) => message.id === afterId)
  if (at === -1 || messages[at].paneId !== paneId) return null
  const reply = messages.slice(at + 1).find((message) => message.paneId === paneId && message.kind === "reply")
  return reply?.kind === "reply" ? { id: reply.id, text: reply.text } : null
}

const MAX_ID = 200

export function registerTalkRoutes(app: FastifyInstance, deps: TalkRouteDeps): void {
  app.get("/api/lead/talk", async (request, reply) => {
    if (!deps.talkOn()) return reply.code(404).send({ error: "talk_off" })
    const after = queryText(request, "after", MAX_ID)
    if (typeof after !== "string") return reply.code(400).send({ error: "bad_after" })
    const paneId = deps.leadPane()
    if (paneId === null) return reply.code(404).send({ error: "no_lead" })
    const found = talkReplyAfter(deps.store.all(), after, paneId)
    const status = deps.poller.current()?.agents.find((agent) => agent.paneId === paneId)?.status
    const poll: TalkPoll = { draft: found === null ? (deps.engine.draft?.(paneId) ?? null) : null, reply: found, busy: status !== "idle" }
    return poll
  })
}
