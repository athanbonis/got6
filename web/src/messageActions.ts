import type { Message, ReactionEmoji } from "../../src/shared/types.js"
import type { ActionIconName } from "./actionIcons.js"
import { MESSAGE_UNREAD_LABEL } from "./markUnread.js"
import { toPlainText } from "./richText.js"

export type ReplyActionId = "goAhead" | "gotIt" | "reply" | "speak" | "copy" | "details" | "steps" | "screen"
export type MessageActionId = ReplyActionId | "selectText" | "markUnread"

export interface MessageAction<Id extends MessageActionId = MessageActionId> {
  id: Id
  label: string
  icon: ActionIconName
  // Set on a reaction: shown as its emoji.
  emoji?: ReactionEmoji
  disabled: boolean
}

export interface ReplyState {
  // The newest message to or from its pane: only then is a 👍 offered.
  latest: boolean
  // The agent is live and the engine is up.
  usable: boolean
  reactions: readonly ReactionEmoji[]
  // A reply of the lead can be read aloud.
  fromLead: boolean
  speaking: boolean
  details: boolean
  activity: boolean
}

// What a reply offers, in order: the hover toolbar and the touch sheet both show this list.
// iconsBelow: Read aloud and Copy already sit under the reply as icons, so they are left out here.
export function replyActions(state: ReplyState, iconsBelow: boolean): MessageAction<ReplyActionId>[] {
  const actions: MessageAction<ReplyActionId>[] = []
  if (state.latest) actions.push({ id: "goAhead", label: "Go ahead", icon: "thumbsUp", emoji: "👍", disabled: !state.usable || state.reactions.includes("👍") })
  actions.push({ id: "gotIt", label: "Got it", icon: "check", emoji: "✅", disabled: state.reactions.includes("✅") })
  actions.push({ id: "reply", label: "Reply", icon: "reply", disabled: !state.usable })
  if (state.fromLead && !iconsBelow) actions.push({ id: "speak", label: state.speaking ? "Stop" : "Read aloud", icon: state.speaking ? "stopSpeaking" : "speak", disabled: false })
  if (!iconsBelow) actions.push({ id: "copy", label: "Copy", icon: "copy", disabled: false })
  if (state.details) actions.push({ id: "details", label: "Details", icon: "details", disabled: false })
  if (state.activity) {
    actions.push({ id: "steps", label: "What it did", icon: "steps", disabled: false })
    actions.push({ id: "screen", label: "See its screen", icon: "screen", disabled: false })
  }
  return actions
}

// The touch sheet: the toolbar's list, then what a right click adds on a desktop.
export function sheetActions(kind: Message["kind"], state: ReplyState, iconsBelow: boolean): { reactions: MessageAction[]; rows: MessageAction[] } {
  const own = kind === "reply" ? replyActions(state, iconsBelow) : []
  const rows: MessageAction[] = own.filter((action) => action.emoji === undefined)
  if (kind === "prompt") rows.push({ id: "copy", label: "Copy", icon: "copy", disabled: false })
  // A long-press opens this sheet instead of the phone's selection; this item gives the selection back.
  if (kind !== "blocked") rows.push({ id: "selectText", label: "Select text", icon: "selectText", disabled: false })
  rows.push({ id: "markUnread", label: MESSAGE_UNREAD_LABEL, icon: "markUnread", disabled: false })
  return { reactions: own.filter((action) => action.emoji !== undefined), rows }
}

// What Copy puts on the clipboard: a reply as it reads on screen, without the formatting marks; the owner's own text as typed.
export function copyableText(kind: Message["kind"], text: string): string {
  return kind === "reply" ? toPlainText(text) : text
}
