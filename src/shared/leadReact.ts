import { markerEmojis } from "./markerText.js"
import { isQuietReply, promptsSinceReply, QUIET_MARKER } from "./quietReply.js"
import type { LeadReaction, LeadReactionEmoji, Message } from "./types.js"

// The lead's reaction on the owner's message: a 👍 or ✅ instead of a reply that only says "got it" or "done", or a 👀
// first when the work takes more than a moment (a reply still follows). It goes on the owner's latest message the lead
// has, or an earlier unanswered one, never on Got6's own notes or a Talk message (that one needs a spoken answer).
// After a 👍 or ✅, a reply that is the quiet marker alone is kept quiet (src/shared/quietReply.ts). Agent-neutral.

type Prompt = Extract<Message, { kind: "prompt" }>

// Typed by the owner: not the lead's, not Got6's, not a command, standup or watchdog line.
export function isOwnerPrompt(message: Message): message is Prompt {
  return (
    message.kind === "prompt" &&
    message.lead === undefined &&
    message.source === undefined &&
    message.system !== true &&
    message.command !== true &&
    message.watchdog !== true &&
    message.standup !== true
  )
}

export type ReactTarget = { ok: true; message: Prompt } | { ok: false; error: string }

// Still waiting for its turn: the lead has not seen it, so it can't be the one it means.
function isWaiting(prompt: Prompt): boolean {
  return prompt.queued && prompt.pickup === true && prompt.taken !== true
}

// The owner's latest message the lead has; back counts from it to the earlier ones with no shown reply after them.
export function leadReactTarget(messages: readonly Message[], leadPaneId: string, back = 0): ReactTarget {
  const mine = messages.filter((message) => message.paneId === leadPaneId)
  const typed = mine.filter(isOwnerPrompt)
  const read = typed.filter((prompt) => !isWaiting(prompt))
  const known = read.length > 0 ? read : typed
  if (known.length === 0) return { ok: false, error: "The owner hasn't written to you yet." }
  const lastReply = mine.findLastIndex((message) => message.kind === "reply" && !isQuietReply(message))
  const open = back === 0 ? known : known.filter((prompt) => mine.indexOf(prompt) > lastReply)
  const message = open.at(-1 - back)
  if (message === undefined) return { ok: false, error: `back: the owner has ${open.length} unanswered ${open.length === 1 ? "message" : "messages"}, the latest included.` }
  if (message.talk === true) return { ok: false, error: "That message was said in Talk mode: answer it in words." }
  return { ok: true, message }
}

// Emojis the lead typed beside the quiet marker instead of calling react: the same reaction, on the owner's message this
// reply answers. Null when it answers none (only Got6's notes), or one the lead has not seen yet. messages: before the reply.
export function quietReactions(messages: readonly Message[], leadPaneId: string, text: string): { messageId: string; emojis: LeadReactionEmoji[] } | null {
  const emojis = markerEmojis(text, QUIET_MARKER)
  if (emojis === null || emojis.length === 0) return null
  const target = leadReactTarget(messages, leadPaneId)
  if (!target.ok || isWaiting(target.message)) return null
  if (!promptsSinceReply(messages, leadPaneId).some((prompt) => prompt.id === target.message.id)) return null
  return { messageId: target.message.id, emojis }
}

// The owner's messages a reaction answered. 👀 only says the lead is on it, so that one still needs a reply.
export function leadAnsweredIds(reactions: readonly LeadReaction[]): Set<string> {
  return new Set(reactions.filter((reaction) => reaction.emoji !== "👀").map((reaction) => reaction.messageId))
}

// Per message, the lead's emojis, in a fixed order.
export function leadReactionChips(reactions: readonly LeadReaction[], order: readonly LeadReactionEmoji[]): Map<string, LeadReactionEmoji[]> {
  const given = new Map<string, Set<LeadReactionEmoji>>()
  for (const reaction of reactions) given.set(reaction.messageId, (given.get(reaction.messageId) ?? new Set()).add(reaction.emoji))
  return new Map([...given].map(([id, emojis]) => [id, order.filter((emoji) => emojis.has(emoji))]))
}

export const LEAD_REACTION_LABEL: Record<LeadReactionEmoji, string> = { "👍": "got it", "👀": "on it", "✅": "done" }

// What the lead is told about reacting: in its role text, and again in the reminder a resumed lead gets, as a lead
// started before the tool existed never saw the role text line.
export function leadReactGuidance(tool: string, quietMarker: string): string {
  return `When the owner's message only needs acknowledging (thanks, an ok, a choice, an answer you simply act on), call ${tool} with 👍 (✅ when it is already done) and reply with just ${quietMarker}: the reaction is your answer, so no "Got it" message. When the work for a message takes more than a moment, call ${tool} with 👀 first, before any other tool call, so the owner sees you are on it; then do the work and reply as usual. A reaction is not an emoji in your text; style notes about emojis don't rule it out. The emoji goes through ${tool}, never in the text next to ${quietMarker}.`
}
