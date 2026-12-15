import type { Message } from "../../shared/types.js"

// When the owner uses Reply on a message in the lead's chat, the lead is told which message it answers, so it need not guess.
// Only what the lead receives; the owner's own message is stored as typed.

const MAX_LINE = 160

function clock(at: string): string {
  const time = new Date(at)
  return Number.isNaN(time.getTime()) ? "" : time.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
}

// The first line with words, cut to MAX_LINE.
function firstLine(text: string): string {
  const line = text.split("\n").find((one) => one.trim() !== "")?.trim() ?? ""
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line
}

// "Replying to your 11:43 message (Got6): <first line>". spaceIds: the reply's stored list, or the Done feed's for older ones (the route
// decides; none means no brackets); names come from the spaces Got6 knows now. Blocked lines have no text, so no header.
export function replyContext(original: Message, spaces: readonly { id: string; label: string }[], spaceIds: readonly string[]): string | undefined {
  if (original.kind === "blocked") return undefined
  const names = spaceIds.flatMap((id) => spaces.find((space) => space.id === id)?.label ?? [])
  const when = clock(original.at)
  const whose = original.kind === "reply" ? "your" : "my own"
  const about = names.length > 0 ? ` (${names.join(", ")})` : ""
  return `Replying to ${whose}${when === "" ? "" : ` ${when}`} message${about}: ${firstLine(original.text)}`
}
