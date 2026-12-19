import { shownMessageText } from "../../src/shared/replyMarkers.js"
import { latestForOwner } from "../../src/shared/quietReply.js"
import { foldedReplyIds } from "../../src/shared/handoverLine.js"
import { acknowledgedIds } from "../../src/shared/needsYou.js"
import { REACTION_EMOJIS, type Agent, type Message, type Note, type Reaction, type ReactionEmoji } from "../../src/shared/types.js"
import { shownAgentName } from "./agentRename.js"
import { promptAuthor } from "./leadDesk.js"
import { previewPlainText } from "./richText.js"
import { plainPreviewFor } from "./textCache.js"

const SNIPPET_CHARS = 80
const NO_AGENTS: ReadonlyMap<string, Agent> = new Map()
const NO_HIDDEN: ReadonlySet<string> = new Set()

export type Quote = { kind: "found"; id: string; text: string }

// Per message, the emojis given, in a fixed order.
export function reactionChips(reactions: Reaction[]): Map<string, ReactionEmoji[]> {
  const given = new Map<string, Set<ReactionEmoji>>()
  for (const reaction of reactions) given.set(reaction.messageId, (given.get(reaction.messageId) ?? new Set()).add(reaction.emoji))
  return new Map([...given].map(([id, emojis]) => [id, REACTION_EMOJIS.filter((emoji) => emojis.has(emoji))]))
}

export { acknowledgedIds }

function shorten(plain: string): string {
  const chars = Array.from(plain.replace(/\s+/g, " ").trim())
  return chars.length > SNIPPET_CHARS ? `${chars.slice(0, SNIPPET_CHARS).join("")}…` : chars.join("")
}

export function snippet(text: string): string {
  return shorten(previewPlainText(text))
}

function author(message: Message, myName: string, agents: ReadonlyMap<string, Agent>): string {
  return message.kind === "prompt" ? promptAuthor(message, myName) : shownAgentName(message, agents.get(message.paneId))
}

function shownText(message: Message): string {
  return message.kind === "blocked" ? "Blocked, waiting for you" : shorten(plainPreviewFor(message.id, shownMessageText(message)))
}

// The newest message to or from each pane; only that one can take a 👍.
// folded: the messages handover lines fold away; Got6 wrote them, so they are not newer than the reply.
// held: panes whose handover holds a message typed meanwhile; that message is newer, so no reply there is the latest.
export function latestPerPane(messages: Message[], folded?: ReadonlySet<string>, held: ReadonlySet<string> = new Set()): Set<string> {
  // The lead's quiet turns are skipped, as the server does for a 👍.
  const panes = new Set(messages.map((message) => message.paneId).filter((paneId) => !held.has(paneId)))
  return new Set([...panes].flatMap((paneId) => latestForOwner(messages, paneId, folded) ?? []))
}

// agents: live agents by pane id, so a renamed agent shows its name now.
export function replyStripText(original: Message, myName: string, agents: ReadonlyMap<string, Agent> = NO_AGENTS): string {
  return `Replying to ${author(original, myName, agents)}: ${shownText(original)}`
}

// previous is the message right above this one in the channel.
export function quoteFor(
  message: Message,
  previous: Message | undefined,
  byId: ReadonlyMap<string, Message>,
  myName: string,
  agents: ReadonlyMap<string, Agent> = NO_AGENTS,
  // Prompts the chat does not show (a 👍 go-ahead): a quote of one would point at nothing.
  hidden: ReadonlySet<string> = NO_HIDDEN,
): Quote | null {
  if (message.kind === "blocked" || message.replyTo === undefined) return null
  const original = byId.get(message.replyTo)
  // Only a quote the owner can see: one to a hidden Got6 note, or not loaded, shows as a plain new message.
  if (!original || hidden.has(original.id)) return null
  if (message.kind === "reply" && original.kind === "prompt" && previous?.id === original.id) return null
  return { kind: "found", id: original.id, text: `↪ ${author(original, myName, agents)}: ${shownText(original)}` }
}

// The messages handover lines fold away: those of finished handovers (their notes) and of the ones under way.
export function foldedIds(notes: readonly Note[], agents: Iterable<Agent>): Set<string> {
  const ids = foldedReplyIds(notes)
  for (const agent of agents) for (const id of agent.handover?.foldIds ?? []) ids.add(id)
  return ids
}

export function heldPanes(agents: Iterable<Agent>): Set<string> {
  return new Set([...agents].filter((agent) => agent.handover?.held === true).map((agent) => agent.paneId))
}
