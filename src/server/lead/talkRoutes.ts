import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import type { TalkPoll } from "../../shared/talk.js"
import type { Engine, TurnTicket } from "../engine/engine.js"
import { queryText } from "../core/requestParams.js"
import type { Presence, PresenceClient } from "../core/presence.js"

// Talk mode (beta): what the page polls while it waits for the lead's answer to a talk message. Small and local, so it
// can be asked every few hundred milliseconds instead of the whole /api/state. Agent-neutral: it follows the one turn
// that answers the talk message (the engine's ticket from the send), never an earlier turn the lead was still on. The
// draft is there only when the lead's kind reports its text as it writes it; otherwise the reply comes at turn end.

interface TalkWait {
  paneId: string
  // null: the engine could not tell which turn answers it, so there is nothing to follow.
  turn: TurnTicket | null
}

// The talk messages sent lately and the turn that answers each. In memory only; the newest few are enough.
export const MAX_TALK_WAITS = 20

export interface TalkWaits {
  add(messageId: string, paneId: string, turn: TurnTicket | null): void
  get(messageId: string): TalkWait | undefined
}

export function createTalkWaits(): TalkWaits {
  const waits = new Map<string, TalkWait>()
  return {
    add(messageId, paneId, turn) {
      waits.set(messageId, { paneId, turn })
      while (waits.size > MAX_TALK_WAITS) waits.delete(waits.keys().next().value as string)
    },
    get: (messageId) => waits.get(messageId),
  }
}

export interface TalkRouteDeps {
  engine: Pick<Engine, "turnSaid">
  waits: TalkWaits
  // The desk's lead now; null when there is none.
  leadPane: () => string | null
  talkOn: () => boolean
  // Talk runs on one page at a time: who holds it. Without it, any page may talk.
  owner?: { presence: Presence; clientOf: (request: FastifyRequest) => PresenceClient | null }
}

const NOTHING: TalkPoll = { draft: null, reply: null, done: true }
const MAX_ID = 200

export function talkPollFor(wait: TalkWait | undefined, leadPane: string | null, engine: Pick<Engine, "turnSaid">): TalkPoll {
  // Unknown (Got6 restarted, or not a talk message), no longer the lead, or no turn to follow: nothing to say.
  if (wait === undefined || wait.turn === null || wait.paneId !== leadPane || !engine.turnSaid) return NOTHING
  return engine.turnSaid(wait.paneId, wait.turn)
}

export function registerTalkRoutes(app: FastifyInstance, deps: TalkRouteDeps): void {
  app.get("/api/lead/talk", async (request, reply) => {
    if (!deps.talkOn()) return reply.code(404).send({ error: "talk_off" })
    const after = queryText(request, "after", MAX_ID)
    if (typeof after !== "string") return reply.code(400).send({ error: "bad_after" })
    return talkPollFor(deps.waits.get(after), deps.leadPane(), deps.engine)
  })

  const owner = deps.owner
  if (!owner) return
  // Start, take over and end. Talk itself stays on the page; the server holds only whose page it is on.
  // An answer with an error is a 409; null is 204.
  const withClient = (run: (client: PresenceClient) => { error: string; device: string } | { n: number } | null) => async (request: FastifyRequest, reply: FastifyReply) => {
    if (!deps.talkOn()) return reply.code(404).send({ error: "talk_off" })
    const client = owner.clientOf(request)
    if (client === null) return reply.code(400).send({ error: "no_tab" })
    const answer = run(client)
    if (answer === null) return reply.code(204).send()
    return "error" in answer ? reply.code(409).send(answer) : answer
  }
  app.post("/api/lead/talk/start", withClient((client) => {
    const claimed = owner.presence.claimTalk(client)
    return claimed.ok ? { n: claimed.n } : { error: "talk_elsewhere", device: claimed.device }
  }))
  app.post("/api/lead/talk/take", withClient((client) => {
    return { n: owner.presence.takeTalk(client) }
  }))
  app.post("/api/lead/talk/end", withClient((client) => {
    owner.presence.releaseTalk(client)
    return null
  }))
}
