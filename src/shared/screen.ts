import { isActivityStep, type ActivityStep } from "./activity.js"
import { isRecord } from "./guards.js"

// "See my screen": an agent's whole session as one list, the owner's prompts and its replies between the steps of its log.

// key: stable across pages, for the view's list.
export type ScreenItem =
  | { key: string; kind: "prompt"; at: string; id: string; text: string }
  | { key: string; kind: "reply"; at: string; id: string; text: string }
  | { key: string; kind: "blocked"; at: string; id: string }
  | { key: string; kind: "step"; at: string; step: ActivityStep }

// A place in the list: how many log lines and how many of the agent's messages come before it.
export interface ScreenCursor {
  log: number
  messages: number
}

// items run from start to end; earlier: items before start exist; later: items after end exist now.
export interface ScreenPage {
  items: ScreenItem[]
  start: ScreenCursor
  end: ScreenCursor
  earlier: boolean
  later: boolean
}

export function cursorText(cursor: ScreenCursor): string {
  return `${cursor.log}.${cursor.messages}`
}

const CURSOR = /^(\d{1,9})\.(\d{1,9})$/

export function parseCursor(text: string): ScreenCursor | null {
  const match = CURSOR.exec(text)
  return match === null ? null : { log: Number(match[1]), messages: Number(match[2]) }
}

function isCursor(value: unknown): value is ScreenCursor {
  return isRecord(value) && Number.isInteger(value.log) && Number.isInteger(value.messages)
}

function isScreenItem(value: unknown): value is ScreenItem {
  if (!isRecord(value) || typeof value.key !== "string" || typeof value.at !== "string") return false
  switch (value.kind) {
    case "prompt":
    case "reply":
      return typeof value.id === "string" && typeof value.text === "string"
    case "blocked":
      return typeof value.id === "string"
    case "step":
      return isActivityStep(value.step)
    default:
      return false
  }
}

export function isScreenPage(value: unknown): value is ScreenPage {
  return isRecord(value) && Array.isArray(value.items) && value.items.every(isScreenItem) && isCursor(value.start) && isCursor(value.end) && typeof value.earlier === "boolean" && typeof value.later === "boolean"
}
