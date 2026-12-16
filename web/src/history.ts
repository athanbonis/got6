import type { HistoryStarts, Message, MessagePage } from "../../src/shared/types.js"

// A loaded stretch of history: from `start` (null: the very beginning) up to `through`, with nothing missing.
export interface Tail {
  start: string | null
  through: string | null
}

// Every message seen this visit, from the state and from pages; messages never change, so none is replaced.
export interface History {
  known: ReadonlyMap<string, Message>
  // known, oldest first.
  messages: Message[]
  all: Tail
  spaces: ReadonlyMap<string, Tail>
}

export const EMPTY_HISTORY: History = { known: new Map(), messages: [], all: { start: null, through: null }, spaces: new Map() }

function byTime(a: Message, b: Message): number {
  return a.at < b.at ? -1 : a.at > b.at ? 1 : 0
}

function newestAt(messages: readonly Message[]): string | null {
  let newest: string | null = null
  for (const message of messages) if (newest === null || message.at > newest) newest = message.at
  return newest
}

function older(a: string | null, b: string | null): string | null {
  return a === null || b === null ? null : a < b ? a : b
}

// The stretch grows while the server's window still overlaps what was loaded; past a gap it starts over.
export function nextTail(prev: Tail | undefined, serverStart: string | null, through: string | null): Tail {
  if (prev === undefined || prev.through === null) return { start: serverStart, through }
  const overlaps = serverStart === null || serverStart <= prev.through
  return { start: overlaps ? older(prev.start, serverStart) : serverStart, through }
}

// A known prompt the agent has taken in since: the one thing about a message that changes later.
function nowTaken(known: Message | undefined, message: Message): boolean {
  return known?.kind === "prompt" && message.kind === "prompt" && message.taken === true && known.taken !== true
}

// Adds new messages by id and the ones just taken in; the same object comes back when nothing was new.
export function mergeMessages(history: History, incoming: readonly Message[]): History {
  const fresh = incoming.filter((message) => !history.known.has(message.id) || nowTaken(history.known.get(message.id), message))
  if (fresh.length === 0) return history
  const known = new Map(history.known)
  for (const message of fresh) known.set(message.id, message)
  return { ...history, known, messages: [...known.values()].sort(byTime) }
}

export function withState(history: History, state: { messages: Message[]; history: HistoryStarts }): History {
  const merged = mergeMessages(history, state.messages)
  const bySpace = new Map<string, Message[]>()
  for (const message of state.messages) bySpace.set(message.workspaceId, [...(bySpace.get(message.workspaceId) ?? []), message])
  const spaces = new Map(history.spaces)
  for (const [spaceId, messages] of bySpace) {
    spaces.set(spaceId, nextTail(history.spaces.get(spaceId), state.history.spaces[spaceId] ?? null, newestAt(messages)))
  }
  return { ...merged, all: nextTail(history.all, state.history.all, newestAt(state.messages)), spaces }
}

// spaceId null: the page went back across every space.
export function withPage(history: History, spaceId: string | null, page: MessagePage): History {
  const merged = mergeMessages(history, page.messages)
  const start = page.more ? (page.messages[0]?.at ?? null) : null
  if (spaceId === null) return { ...merged, all: { ...history.all, start } }
  const spaces = new Map(history.spaces)
  spaces.set(spaceId, { start, through: history.spaces.get(spaceId)?.through ?? null })
  return { ...merged, spaces }
}

// Where a space's shown history begins; null: nothing older exists.
export function spaceStart(history: History, spaceId: string): string | null {
  const own = history.spaces.get(spaceId)
  if (own === undefined) return history.all.start
  return older(own.start, history.all.start)
}

// A space's messages with none missing between them, oldest first.
export function spaceMessages(history: History, spaceId: string): Message[] {
  const start = spaceStart(history, spaceId)
  return history.messages.filter((message) => message.workspaceId === spaceId && (start === null || message.at >= start))
}

// Whether a channel shows the message: it is loaded with none missing after it in its space.
export function isShown(history: History, spaceId: string, messageId: string): boolean {
  const message = history.known.get(messageId)
  const start = spaceStart(history, spaceId)
  return message !== undefined && message.workspaceId === spaceId && (start === null || message.at >= start)
}

// Messages across all spaces with none missing between them, oldest first.
export function feedMessages(history: History): Message[] {
  const start = history.all.start
  return start === null ? history.messages : history.messages.filter((message) => message.at >= start)
}

// The message a page of older ones goes back from; undefined when the beginning is loaded.
export function pageAnchor(history: History, spaceId: string | null): Message | undefined {
  if (spaceId === null) return history.all.start === null ? undefined : feedMessages(history)[0]
  return spaceStart(history, spaceId) === null ? undefined : spaceMessages(history, spaceId)[0]
}
