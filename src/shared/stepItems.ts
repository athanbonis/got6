import { isRecord } from "./guards.js"
import type { StepItem } from "./types.js"

// Step lists as the page shows them: bounded, one line each. Agent-neutral.

export const MAX_STEP_ITEMS = 30
export const MAX_STEP_ITEM_TEXT = 120

// The list kept to its bounds; steps with no text are left out.
export function boundedItems(items: readonly StepItem[]): StepItem[] {
  const out: StepItem[] = []
  for (const item of items) {
    const text = item.text.replace(/\s+/g, " ").trim().slice(0, MAX_STEP_ITEM_TEXT)
    if (text !== "") out.push({ text, state: item.state })
    if (out.length === MAX_STEP_ITEMS) break
  }
  return out
}

// A saved or received list, checked; null when it is not one.
export function readItems(value: unknown): StepItem[] | null {
  if (!Array.isArray(value)) return null
  const items: StepItem[] = []
  for (const entry of value) {
    if (!isRecord(entry)) return null
    const { text, state } = entry
    if (typeof text !== "string" || (state !== "done" && state !== "now" && state !== "open")) return null
    items.push({ text, state })
  }
  return boundedItems(items)
}
