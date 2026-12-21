import { isRunningReply, RUNNING_MARKER } from "./agentGuidance.js"
import { markerEmojis } from "./markerText.js"
import { QUIET_MARKER } from "./quietReply.js"
import type { Message } from "./types.js"

// An agent ends a reply with "(running)" or "(quiet)" for Got6, not for the owner: the stored reply keeps the marker
// (the lead's wake reads it), every place that shows a reply leaves it out.

const MARKERS = [RUNNING_MARKER, QUIET_MARKER]

// The marker alone on the last line (reaction emojis beside it go too), or right after the last sentence. "The job is (running)" is the agent's own words.
export function shownReplyText(text: string): string {
  let shown = text
  for (;;) {
    const end = shown.trimEnd()
    const lineStart = end.lastIndexOf("\n") + 1
    if (MARKERS.some((candidate) => markerEmojis(end.slice(lineStart), candidate) !== null)) {
      shown = end.slice(0, lineStart).trimEnd()
      continue
    }
    const marker = MARKERS.find((candidate) => end.toLowerCase().endsWith(candidate))
    if (marker === undefined) return shown
    const before = end.slice(0, -marker.length)
    if (before.trim() !== "" && !/(\n[ \t]*|[.!?…][ \t]+)$/.test(before)) return shown
    shown = before.trimEnd()
  }
}

// What the owner reads of a message; "" for a blocked notice.
export function shownMessageText(message: Message): string {
  return message.kind === "blocked" ? "" : message.kind === "reply" ? shownReplyText(message.text) : (message.line ?? message.text)
}

// The agent's newest word is that its work still runs, so it counts as working though its turn ended.
export function saysStillRunning(message: Message | undefined): boolean {
  return message?.kind === "reply" && isRunningReply(message.text)
}
