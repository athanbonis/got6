import type { LeadReaction, LeadReactionEmoji, Message } from "./types.js"

// The lead's reaction on the owner's message: a 👍, 👀 or ✅ instead of a reply that only says "got it". It goes on
// the owner's latest message to the lead, never on Got6's own notes or a Talk message (that one needs a spoken
// answer). After it, a reply that is the quiet marker alone is kept quiet (src/shared/quietReply.ts). Agent-neutral.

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

// The owner's latest message in the lead's pane.
export function leadReactTarget(messages: readonly Message[], leadPaneId: string): ReactTarget {
  const message = messages.findLast((candidate): candidate is Prompt => candidate.paneId === leadPaneId && isOwnerPrompt(candidate))
  if (message === undefined) return { ok: false, error: "The owner hasn't written to you yet." }
  if (message.talk === true) return { ok: false, error: "That message was said in Talk mode: answer it in words." }
  return { ok: true, message }
}

// The owner's messages the lead reacted to.
export function leadReactedIds(reactions: readonly LeadReaction[]): Set<string> {
  return new Set(reactions.map((reaction) => reaction.messageId))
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
  return `When the owner's message only needs acknowledging (thanks, an ok, a choice, an answer you simply act on), call ${tool} with 👍 (👀 when you start on it, ✅ when it is done) and reply with just ${quietMarker}: the reaction is your answer, so no "Got it" message. A reaction is not an emoji in your text; style notes about emojis don't rule it out.`
}
