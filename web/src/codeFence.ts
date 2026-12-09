import type { Selection, TextEdit } from "./composeFormat.js"
import { closesFence, isFenceLine } from "./richText.js"

const FENCE = "```"
const FENCED = /^```[^\n]*\n([\s\S]*)\n```$/

// Puts a multi-line selection in a ``` block on its own lines, or takes the block off when it is one.
export function toggleFence(value: string, selection: Selection): TextEdit {
  const { start } = selection
  // A selection of whole lines ends after the newline; that newline stays outside.
  const end = selection.end > start && value[selection.end - 1] === "\n" ? selection.end - 1 : selection.end
  const selected = value.slice(start, end)
  const fenced = FENCED.exec(selected)
  if (fenced !== null) {
    const inner = fenced[1]
    return { start, end, text: inner, selectionStart: start, selectionEnd: start + inner.length }
  }
  const before = start > 0 && value[start - 1] !== "\n" ? "\n" : ""
  const after = end < value.length && value[end] !== "\n" ? "\n" : ""
  const text = `${before}${FENCE}\n${selected}\n${FENCE}${after}`
  const from = start + before.length + FENCE.length + 1
  return { start, end, text, selectionStart: from, selectionEnd: from + selected.length }
}

export function isFencedSelection(value: string, selection: Selection): boolean {
  return FENCED.test(value.slice(selection.start, selection.end).replace(/\n$/, ""))
}

// True when Enter at the caret belongs inside a ``` block: its line opens one, or sits in one still open.
export function insideOpenFence(value: string, caret: number): boolean {
  const lines = value.split("\n")
  const caretLine = value.slice(0, caret).split("\n").length - 1
  let open = false
  for (let index = 0; index < caretLine; index++) {
    if (!open) open = isFenceLine(lines[index])
    else if (closesFence(lines[index])) open = false
  }
  const line = lines[caretLine] ?? ""
  return open ? !closesFence(line) : isFenceLine(line)
}
