import type { Selection, TextEdit } from "./composeFormat.js"

// Puts the transcript after the selection, so typed text stays. Adds a space only where words would touch.
// Null when there is nothing to add or it would pass maxLength.
export function insertTranscript(value: string, selection: Selection, transcript: string, maxLength: number | undefined): TextEdit | null {
  const said = transcript.trim()
  if (said === "") return null
  const at = Math.min(Math.max(selection.start, selection.end, 0), value.length)
  const before = value.slice(0, at)
  const after = value.slice(at)
  const lead = before !== "" && !/\s$/.test(before) ? " " : ""
  const tail = after !== "" && !/^\s/.test(after) ? " " : ""
  const text = lead + said + tail
  if (maxLength !== undefined && value.length + text.length > maxLength) return null
  const caret = at + lead.length + said.length
  return { start: at, end: at, text, selectionStart: caret, selectionEnd: caret }
}

// Talk mode's words that were not sent, after what is in the box. No length limit: they are never dropped (Send
// says when the box is too long).
export function appendTranscript(value: string, transcript: string): string {
  const edit = insertTranscript(value, { start: value.length, end: value.length }, transcript, undefined)
  return edit === null ? value : value + edit.text
}

// The mic's live words, drawn after the caret as marked text that is not in the box's value, so typing goes on as it
// is. Spaced as the final insert will be. Null when there are none, or when text follows the caret (the words would
// cover it; the note under the box shows them then).
export function liveMark(value: string, caret: number, live: string | null): { at: number; text: string } | null {
  if (live === null || live.trim() === "") return null
  const at = Math.min(Math.max(caret, 0), value.length)
  if (value.slice(at).trim() !== "") return null
  const edit = insertTranscript(value.slice(0, at), { start: at, end: at }, live, undefined)
  return edit === null ? null : { at, text: edit.text }
}
