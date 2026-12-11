import type { ActivityStep } from "../../shared/activity.js"
import type { ScreenCursor, ScreenItem, ScreenPage } from "../../shared/screen.js"
import type { Message } from "../../shared/types.js"
import { PAGE_CHARS, PAGE_ENTRIES, stepOfLine } from "./activityLog.js"
import { visibleText } from "../permissions/permissions.js"

// "See my screen": one agent's log lines and its messages, merged by time and read a page at a time.
// Both are append-only, so a cursor (how many of each come before) stays valid as the agent works.

export type ScreenQuery = { mode: "latest" } | { mode: "after"; cursor: ScreenCursor } | { mode: "before"; cursor: ScreenCursor } | { mode: "message"; id: string }

export interface ScreenLimits {
  entries: number
  chars: number
}

const DEFAULT_LIMITS: ScreenLimits = { entries: PAGE_ENTRIES, chars: PAGE_CHARS }

// A prompt comes before the steps it started, a reply after them.
const RANK = { prompt: 0, step: 1, reply: 2, blocked: 2 } as const

// What a tool call or a permission card shows, as permission cards show it.
function shown(step: ActivityStep): ActivityStep {
  if (step.kind === "tool") return { ...step, name: visibleText(step.name), input: visibleText(step.input) }
  if (step.kind === "permission") return { ...step, toolName: visibleText(step.toolName), description: visibleText(step.description) }
  return step
}

function messageItem(message: Message): ScreenItem | null {
  const key = `m${message.id}`
  if (message.kind === "prompt") return { key, kind: "prompt", at: message.at, id: message.id, text: message.text }
  if (message.kind === "reply") return { key, kind: "reply", at: message.at, id: message.id, text: message.text }
  return { key, kind: "blocked", at: message.at, id: message.id }
}

function itemChars(item: ScreenItem): number {
  if (item.kind === "prompt" || item.kind === "reply") return item.text.length
  if (item.kind === "step") {
    const { step } = item
    if (step.kind === "tool") return step.input.length
    if (step.kind === "result") return step.output.length
    if (step.kind === "permission") return step.description.length
  }
  return 64
}

// Later in the list than b.
function after(a: ScreenItem, b: ScreenItem): boolean {
  return a.at === b.at ? RANK[a.kind] > RANK[b.kind] : a.at > b.at
}

interface Source {
  steps: { item: (index: number) => ScreenItem | null; turnOf: (index: number) => string | null; length: number }
  messages: Message[]
}

function sourceOf(lines: readonly string[], messages: readonly Message[]): Source {
  const parsed = new Map<number, { turn: string; item: ScreenItem } | null>()
  const read = (index: number): { turn: string; item: ScreenItem } | null => {
    if (!parsed.has(index)) {
      const line = stepOfLine(lines[index] ?? "")
      parsed.set(index, line === null ? null : { turn: line.turn, item: { key: `l${index}`, kind: "step", at: line.at, step: shown(line.step) } })
    }
    return parsed.get(index) ?? null
  }
  return {
    steps: { item: (index) => read(index)?.item ?? null, turnOf: (index) => read(index)?.turn ?? null, length: lines.length },
    messages: messages.filter((message) => message.kind === "prompt" || message.kind === "reply" || message.kind === "blocked"),
  }
}

function clamp(source: Source, cursor: ScreenCursor): ScreenCursor {
  return { log: Math.min(Math.max(cursor.log, 0), source.steps.length), messages: Math.min(Math.max(cursor.messages, 0), source.messages.length) }
}

function full(items: readonly ScreenItem[], chars: number, next: ScreenItem, limits: ScreenLimits): boolean {
  return items.length > 0 && (items.length >= limits.entries || chars + itemChars(next) > limits.chars)
}

// Items from the cursor on; stop says when to end before an item.
function walkForward(source: Source, from: ScreenCursor, stop: (items: readonly ScreenItem[], chars: number, next: ScreenItem) => boolean): { items: ScreenItem[]; end: ScreenCursor; later: boolean } {
  const { steps, messages } = source
  let log = from.log
  let index = from.messages
  const items: ScreenItem[] = []
  let chars = 0
  for (;;) {
    while (log < steps.length && steps.item(log) === null) log++
    const step = log < steps.length ? steps.item(log) : null
    const message = index < messages.length ? messageItem(messages[index]) : null
    const takeStep = step !== null && (message === null || !after(step, message))
    const next = takeStep ? step : message
    if (next === null) return { items, end: { log, messages: index }, later: false }
    if (stop(items, chars, next)) return { items, end: { log, messages: index }, later: true }
    items.push(next)
    chars += itemChars(next)
    if (takeStep) log++
    else index++
  }
}

function walkBack(source: Source, to: ScreenCursor, limits: ScreenLimits): { items: ScreenItem[]; start: ScreenCursor; earlier: boolean } {
  const { steps, messages } = source
  let log = to.log - 1
  let index = to.messages - 1
  const items: ScreenItem[] = []
  let chars = 0
  for (;;) {
    while (log >= 0 && steps.item(log) === null) log--
    const step = log >= 0 ? steps.item(log) : null
    const message = index >= 0 ? messageItem(messages[index]) : null
    const takeStep = step !== null && (message === null || after(step, message))
    const next = takeStep ? step : message
    if (next === null) return { items: items.reverse(), start: { log: 0, messages: 0 }, earlier: false }
    if (full(items, chars, next, limits)) return { items: items.reverse(), start: { log: log + 1, messages: index + 1 }, earlier: true }
    items.push(next)
    chars += itemChars(next)
    if (takeStep) log--
    else index--
  }
}

function hasBefore(source: Source, cursor: ScreenCursor): boolean {
  if (cursor.messages > 0) return true
  for (let log = cursor.log - 1; log >= 0; log--) if (source.steps.item(log) !== null) return true
  return false
}

function pageForward(source: Source, from: ScreenCursor, limits: ScreenLimits): ScreenPage {
  const { items, end, later } = walkForward(source, from, (shown, chars, next) => full(shown, chars, next, limits))
  return { items, start: from, end, earlier: hasBefore(source, from), later }
}

function pageBack(source: Source, to: ScreenCursor, limits: ScreenLimits, later: boolean): ScreenPage {
  const { items, start, earlier } = walkBack(source, to, limits)
  return { items, start, end: to, earlier, later }
}

// The key of the first item of a reply's turn: the prompt it answered, else the turn's first step, else the reply.
function anchorKey(source: Source, id: string): string | null {
  const reply = source.messages.find((message) => message.id === id)
  if (reply === undefined || reply.kind !== "reply") return null
  if (reply.replyTo !== undefined && source.messages.some((message) => message.id === reply.replyTo)) return `m${reply.replyTo}`
  const turn = reply.activity
  if (turn !== undefined) {
    for (let log = 0; log < source.steps.length; log++) if (source.steps.turnOf(log) === turn) return `l${log}`
  }
  return `m${reply.id}`
}

// One page of an agent's screen. lines: its log, whole lines, secrets out; messages: its own, in stored order.
export function screenPage(lines: readonly string[], messages: readonly Message[], query: ScreenQuery, limits: ScreenLimits = DEFAULT_LIMITS): ScreenPage {
  const source = sourceOf(lines, messages)
  const end = { log: source.steps.length, messages: source.messages.length }
  switch (query.mode) {
    case "after":
      return pageForward(source, clamp(source, query.cursor), limits)
    case "before": {
      const to = clamp(source, query.cursor)
      return pageBack(source, to, limits, to.log < end.log || to.messages < end.messages)
    }
    case "message": {
      const key = anchorKey(source, query.id)
      if (key === null) return pageBack(source, end, limits, false)
      const found = walkForward(source, { log: 0, messages: 0 }, (_items, _chars, next) => next.key === key)
      return found.later ? pageForward(source, found.end, limits) : pageBack(source, end, limits, false)
    }
    case "latest":
      return pageBack(source, end, limits, false)
  }
}
