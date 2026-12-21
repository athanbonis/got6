import { stat } from "node:fs/promises"
import type { RecordCheck } from "../../shared/recordCheck.js"
import { recordQuestion } from "../../shared/recordQuestion.js"
import type { FastifyInstance, FastifyRequest } from "fastify"
import { latestForOwner } from "../../shared/quietReply.js"
import { isReactionEmoji, isRecord } from "../../shared/guards.js"
import { parseAttachedFiles, type AttachedFile } from "../../shared/attachedFiles.js"
import { parseImageIds } from "../../shared/imageId.js"
import { parsePastedRanges, type PastedRange } from "../../shared/pastedText.js"
import { goAheadText } from "../../shared/goAhead.js"
import { foldedReplyIds, handedOverTo } from "../../shared/handoverLine.js"
import { leadMessageText } from "../../shared/replyTemplate.js"
import type { Message, Reaction, ReactionEmoji } from "../../shared/types.js"
import { adapterFor } from "../engine/adapters.js"
import type { FormerNames } from "./formerNames.js"
import type { EngineSnapshot, TurnTicket } from "../engine/engine.js"
import { stringParam } from "../core/requestParams.js"
import type { AttachedImage, SendPath } from "../engine/sendPath.js"
import type { HeldMessage } from "../handover/handover.js"
import type { DoneEntry } from "../../shared/leadDone.js"
import { doneSpaceIds } from "../../shared/leadSpaceTurn.js"
import type { Store } from "./store.js"
import { replyContext } from "./replyContext.js"
import { ownerWordsOnly, promptsOf } from "./transcriptWords.js"

type SnapshotAgent = EngineSnapshot["agents"][number]

export const MAX_TEXT_LENGTH = 20_000

// Text may be empty only when images go with it.
function parseMessageBody(body: unknown): { paneId: string; text: string; replyTo: unknown; images: string[]; files: AttachedFile[]; pastes: PastedRange[]; talk: boolean } | null {
  if (!isRecord(body) || typeof body.paneId !== "string" || typeof body.text !== "string") return null
  const images = parseImageIds(body.images)
  const pastes = parsePastedRanges(body.pastes, body.text.length)
  const files = images === null ? null : parseAttachedFiles(body.files, images)
  if (images === null || files === null || pastes === null || body.text.length > MAX_TEXT_LENGTH) return null
  if (!body.text.trim() && images.length === 0) return null
  if (body.talk !== undefined && typeof body.talk !== "boolean") return null
  return { paneId: body.paneId, text: body.text, replyTo: body.replyTo, images, files, pastes, talk: body.talk === true }
}

// The attached files carry their (cleaned) name and the size of the stored file, not the client's word for it.
async function withFileInfo(images: AttachedImage[], files: readonly AttachedFile[]): Promise<AttachedImage[]> {
  return Promise.all(
    images.map(async (image) => {
      const file = files.find((item) => item.id === image.id)
      if (file === undefined) return image
      const size = await stat(image.path).then((info) => info.size, () => file.size)
      return { ...image, name: file.name, size }
    }),
  )
}

function isReply(message: Message | undefined): message is Extract<Message, { kind: "reply" }> {
  return message?.kind === "reply"
}

// A go-ahead answers what the agent asks now, so nothing may have come from or gone to the pane since.
function isLatestInPane(messages: Message[], message: Message, folded: ReadonlySet<string>): boolean {
  // The lead's quiet turns and Got6's own handover messages don't count: the reply the owner sees last is still the latest.
  return latestForOwner(messages, message.paneId, folded) === message.id
}

export interface MessageRouteDeps {
  store: Store
  poller: { tick(): Promise<EngineSnapshot | null> }
  findAgent: (paneId: string) => SnapshotAgent | undefined
  formerNames: FormerNames
  send: SendPath
  // 👍 reactions the engine took but the store could not save; shown for this process.
  unsavedReactions: Reaction[]
  // Keeps the owner's message for after a handover under way; false when none is.
  holdForHandover?: (agent: SnapshotAgent, message: HeldMessage) => Promise<boolean>
  // A handover under way in the pane: the session it ends and the messages it folds away.
  handoverUnderway?: (paneId: string) => { sessionId: string | null; folded: readonly string[]; held: boolean } | undefined
  // The Done feed, for the header of a Reply to a lead message saved before replies kept their spaces.
  doneEntries?: () => DoneEntry[]
  // The desk's lead: the owner's messages to it lose a trailing reply template.
  isLead?: (agent: SnapshotAgent) => boolean
  // A Lead-only device's request: it may message the lead only.
  leadOnly?: (request: FastifyRequest) => boolean
  // Talk mode (beta) is on in Settings; without it, off. A talk message counts only to the lead while it is on.
  talkOn?: () => boolean
  // A talk message went to the lead: the turn that answers it, for Talk's poll.
  talkSent?: (messageId: string, paneId: string, turn: TurnTicket | null) => void
  // The owner's message to the lead went, or waits for a handover: a card it is about ("Other…") closes.
  leadSent?: (text: string) => Promise<void>
  // The automatic record lookup for the lead (words from recordQuestion): the Record: block and what ran; never throws.
  leadRecord?: (paneId: string, words: string) => Promise<{ block: string; check: RecordCheck } | null>
  // A check ran for the turn the message starts: kept for the reply's footer.
  leadChecked?: (paneId: string, check: RecordCheck) => void
  // The paired device a request came from: its name, kept on the message; undefined on this computer.
  deviceName?: (request: FastifyRequest) => string | undefined
}

// Sending a message, the 👍 go-ahead and a reply's transcript.
export function registerMessageRoutes(app: FastifyInstance, deps: MessageRouteDeps): void {
  const { store, poller, findAgent, formerNames, unsavedReactions } = deps
  const { sendPrompt, attachedImages, pendingWrites } = deps.send

  // The spaces a lead reply was about: its own list, or for an older one what the Done feed says its turn touched.
  const savedSpaces = (original: Message, spaces: readonly { id: string }[]): string[] => {
    if (original.kind !== "reply") return []
    if (original.spaces !== undefined) return original.spaces
    const before = store.all().filter((message) => message.paneId === original.paneId && message.at < original.at).map((message) => Date.parse(message.at))
    const from = before.length === 0 ? Number.NEGATIVE_INFINITY : Math.max(...before)
    return doneSpaceIds(deps.doneEntries?.() ?? [], from, Date.parse(original.at), new Set(spaces.map((space) => space.id)), original.workspaceId)
  }

  // Two 👍 at once must not both reach the agent.
  const goAheadsInFlight = new Set<string>()
  // The engine took these; kept for this process even if storing the 👍 failed, so a retry cannot send twice.
  const goAheadsSent = new Set<string>()
  const givenReaction = (messageId: string, emoji: ReactionEmoji): Reaction | undefined =>
    store.reactions().find((given) => given.messageId === messageId && given.emoji === emoji)
  const rememberUnsaved = (messageId: string, emoji: ReactionEmoji): Reaction => {
    const reaction: Reaction = { messageId, emoji, at: new Date().toISOString() }
    unsavedReactions.push(reaction)
    return reaction
  }

  app.post("/api/messages", async (request, reply) => {
    const body = parseMessageBody(request.body)
    if (!body) return reply.code(400).send({ error: "invalid_body" })
    const found = await attachedImages(body.images)
    if (found === null) return reply.code(400).send({ error: "image_missing" })
    const images = await withFileInfo(found, body.files)
    const agent = findAgent(body.paneId)
    if (!agent) return reply.code(404).send({ error: "not_found" })
    if (deps.leadOnly?.(request) === true && deps.isLead?.(agent) !== true) return reply.code(403).send({ error: "forbidden" })
    const { text, pastes } = deps.isLead?.(agent) === true ? leadMessageText(body.text, body.pastes) : body
    let replyTo: string | undefined
    let context: string | undefined
    if (body.replyTo !== undefined) {
      const original = typeof body.replyTo === "string" ? store.get(body.replyTo) : undefined
      if (!original || original.workspaceId !== agent.workspaceId) return reply.code(400).send({ error: "bad_reply_to" })
      replyTo = original.id
      // Only the lead is told what the owner answers and which spaces it was about; the stored message stays as typed.
      if (deps.isLead?.(agent) === true) {
        const spaces = (await poller.tick().catch(() => null))?.spaces ?? []
        context = replyContext(original, spaces, savedSpaces(original, spaces))
      }
    }
    const lead = deps.isLead?.(agent) === true
    // A question about how things work, what shipped or what was decided: Got6 looks it up first and puts the top lines
    // before the message on the wire only. The stored text stays as typed; a slow or failed lookup sends without it.
    let check: RecordCheck | null = null
    const words = lead && deps.leadRecord !== undefined ? recordQuestion(text) : null
    if (words !== null) {
      const found = await deps.leadRecord?.(agent.paneId, words).catch(() => null)
      if (found) {
        check = found.check
        if (found.block !== "") context = context === undefined ? found.block : `${found.block}\n\n${context}`
      }
    }
    // Typed during a handover: it waits and goes to the new session after the first message.
    if (await deps.holdForHandover?.(agent, { text, replyTo, ...(context === undefined ? {} : { context }), images, pastes })) {
      if (lead) await deps.leadSent?.(text).catch(() => undefined)
      return reply.code(202).send({ held: true })
    }
    // Talk mode: only to the lead and only while the switch is on; otherwise it is a plain message.
    const talk = body.talk && deps.isLead?.(agent) === true && deps.talkOn?.() === true
    const sent = await sendPrompt(agent, text, replyTo, undefined, false, images, false, undefined, pastes, undefined, false, talk, context, deps.deviceName?.(request))
    if (sent.ok && talk) deps.talkSent?.(sent.message.id, agent.paneId, sent.turn ?? null)
    if (sent.ok && check !== null) deps.leadChecked?.(agent.paneId, check)
    if (sent.ok && lead) await deps.leadSent?.(text).catch(() => undefined)
    return sent.ok ? sent.message : reply.code(sent.status).send({ error: sent.error })
  })

  app.post("/api/messages/:id/reactions", async (request, reply) => {
    const emoji = isRecord(request.body) ? request.body.emoji : undefined
    if (!isReactionEmoji(emoji)) return reply.code(400).send({ error: "bad_emoji" })
    const message = store.get(stringParam(request, "id"))
    if (!isReply(message)) return reply.code(404).send({ error: "not_found" })
    if (emoji === "✅") {
      await store.addReaction(message.id, emoji)
      return { reaction: givenReaction(message.id, emoji), prompt: null }
    }

    // A restart can be seconds old, so decide on fresh data; every check below runs without an await before the claim.
    const fresh = await poller.tick().catch(() => null)
    if (!fresh) return reply.code(502).send({ error: "engine_failed" })
    const given = goAheadsInFlight.has(message.id) || goAheadsSent.has(message.id) || store.hasReaction(message.id, emoji)
    if (given) return reply.code(409).send({ error: "already_reacted" })
    // Only the agent that wrote the reply, still in that pane under that name or one it was renamed from, gets the words.
    formerNames.retain(fresh.agents)
    const agent = fresh.agents.find((candidate) => candidate.paneId === message.paneId)
    if (!agent || agent.workspaceId !== message.workspaceId) return reply.code(404).send({ error: "not_found" })
    // A handover Got6 made itself changes the session, not the agent: the old session's last reply still takes the 👍,
    // which then goes to the new session. Any other session in the pane, even under the same name, is not the agent that asked.
    const underway = deps.handoverUnderway?.(message.paneId)
    const handedOver = underway !== undefined ? (underway.sessionId !== null && message.sessionId === underway.sessionId) : message.sessionId !== undefined && agent.sessionId !== null && agent.sessionId !== message.sessionId && handedOverTo(store.notes(), message.paneId, message.sessionId, agent.sessionId)
    if (message.sessionId !== undefined && message.sessionId !== agent.sessionId && !handedOver) return reply.code(409).send({ error: "agent_changed" })
    if (!formerNames.wrote(agent, message.agentName)) return reply.code(404).send({ error: "not_found" })
    const folded = foldedReplyIds(store.notes())
    for (const id of underway?.folded ?? []) folded.add(id)
    if (pendingWrites.has(message.paneId) || underway?.held === true || !isLatestInPane(store.all(), message, folded)) return reply.code(409).send({ error: "not_latest" })
    // The lead is told which message the 👍 answers, as with a typed Reply.
    // The same for a new session after a handover: it did not write that reply, so it is told which one.
    const context = deps.isLead?.(agent) === true || (handedOver && message.sessionId !== agent.sessionId) ? replyContext(message, fresh.spaces ?? [], savedSpaces(message, fresh.spaces ?? [])) : undefined
    if (underway !== undefined) {
      // Held like typed text: the new session gets it once, after its first message, with what it answers.
      goAheadsInFlight.add(message.id)
      try {
        const words = goAheadText(message.text)
        const held = await deps.holdForHandover?.(agent, { text: words, replyTo: message.id, ...(context === undefined ? {} : { context }), images: [] })
        if (held !== true) return reply.code(409).send({ error: "not_latest" })
        goAheadsSent.add(message.id)
        await store.addReaction(message.id, emoji).catch(() => undefined)
        return { reaction: givenReaction(message.id, emoji) ?? rememberUnsaved(message.id, emoji), prompt: null }
      } finally {
        goAheadsInFlight.delete(message.id)
      }
    }
    goAheadsInFlight.add(message.id)
    try {
      let prompt: Message | null = null
      try {
        const sent = await sendPrompt(agent, goAheadText(message.text), message.id, () => goAheadsSent.add(message.id), false, [], false, undefined, [], undefined, false, false, context)
        if (!sent.ok) return reply.code(sent.status).send({ error: sent.error })
        prompt = sent.message
        await store.addReaction(message.id, emoji)
      } catch (error) {
        // The agent already has the words, so the 👍 stands even though it could not be saved.
        if (!goAheadsSent.has(message.id)) throw error
      }
      const reaction = givenReaction(message.id, emoji) ?? rememberUnsaved(message.id, emoji)
      return { reaction, prompt }
    } finally {
      goAheadsInFlight.delete(message.id)
    }
  })

  app.get("/api/messages/:id/transcript", async (request, reply) => {
    const message = store.get(stringParam(request, "id"))
    if (!isReply(message)) return reply.code(404).send({ error: "not_found" })
    if (!message.transcriptPath) return []
    const adapter = adapterFor(message.agentType)
    if (!adapter) return []
    return ownerWordsOnly(await adapter.readTranscript(message.transcriptPath), promptsOf(store.all(), message.paneId))
  })
}
