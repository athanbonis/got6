import type { Message } from "../../src/shared/types.js"
import type { PastedRange } from "../../src/shared/pastedText.js"
import { withoutReplyTemplate } from "../../src/shared/replyTemplate.js"
import { joinDraft, withoutSegment } from "./drafts.js"

// The owner's message the moment Send is pressed (WhatsApp style). Pure rules: the list of sends not yet in the feed,
// how each becomes the server's message, and how a failure and a retry change it. pendingStore.ts keeps the list.
// The key is the client id: the bubble keeps it from press to confirm, so its DOM node is never replaced.
// The server takes no client id, so a send is matched by the id its answer carries; before that answer, and after a reload,
// by "a new prompt in the same pane with the same text" (see reconcile).

export type PendingStatus = "pending" | "failed"

export interface PendingSend {
  key: string
  // The box it came from: the channel's id.
  draftKey: string
  paneId: string
  workspaceId: string
  agentName: string
  agentType: string
  // What was in the box: its piece of the saved draft.
  typed: string
  // What goes to the agent (pastes expanded).
  text: string
  replyTo: string | null
  images: string[]
  pastes: PastedRange[]
  at: string
  // The pane's prompt ids before this send: a match is a prompt not among them.
  known: string[]
  status: PendingStatus
  error: string | null
  // The server's message id once it answered; the bubble waits for that message to show up in the feed.
  confirmedId: string | null
  confirmedAt: number | null
  // Loaded after a reload while it was still going: it may or may not have reached the server.
  restored: boolean
}

export interface BeginInput {
  key: string
  draftKey: string
  agent: { paneId: string; workspaceId: string; name: string; agentType: string }
  typed: string
  text: string
  replyTo: string | null
  images: readonly string[]
  pastes: readonly PastedRange[]
  at: string
  messages: readonly Message[]
}

// After the server answered, a bubble whose message never shows in the feed is dropped after this long.
export const CONFIRMED_GRACE_MS = 15_000

export const pendingMessageId = (key: string): string => `pending:${key}`

export const isPendingMessageId = (id: string): boolean => id.startsWith("pending:")

export function knownPrompts(messages: readonly Message[], paneId: string): string[] {
  return messages.filter((message) => message.kind === "prompt" && message.paneId === paneId).map((message) => message.id)
}

// In flight: pressed, not yet answered. Its text is still part of the saved draft.
export function inFlight(entry: PendingSend): boolean {
  return entry.status === "pending" && entry.confirmedId === null && !entry.restored
}

export function inFlightTexts(list: readonly PendingSend[], draftKey: string): string[] {
  return list.filter((entry) => entry.draftKey === draftKey && inFlight(entry)).map((entry) => entry.typed)
}

// What the saved draft holds: what the box shows, and in front of it what is still going.
export function savedDraft(list: readonly PendingSend[], draftKey: string, shown: string): string {
  return joinDraft(inFlightTexts(list, draftKey), shown)
}

// What a box opened now shows: the saved draft without what is going (that is a bubble now).
export function shownDraft(list: readonly PendingSend[], draftKey: string, saved: string): string {
  return inFlightTexts(list, draftKey).reduce(withoutSegment, saved)
}

// A new send covers a "Not sent" bubble when its text is that bubble's text: the bubble goes, so it cannot be sent twice.
function covers(sent: string, failed: PendingSend): boolean {
  return withoutSegment(sent, failed.typed) !== sent
}

export function beginPending(list: readonly PendingSend[], input: BeginInput): PendingSend[] {
  const entry: PendingSend = {
    key: input.key,
    draftKey: input.draftKey,
    paneId: input.agent.paneId,
    workspaceId: input.agent.workspaceId,
    agentName: input.agent.name,
    agentType: input.agent.agentType,
    typed: input.typed,
    text: input.text,
    replyTo: input.replyTo,
    images: [...input.images],
    pastes: [...input.pastes],
    at: input.at,
    known: knownPrompts(input.messages, input.agent.paneId),
    status: "pending",
    error: null,
    confirmedId: null,
    confirmedAt: null,
    restored: false,
  }
  const kept = list.filter((other) => !(other.status === "failed" && other.draftKey === input.draftKey && covers(input.typed, other)))
  return [...kept, entry]
}

function change(list: readonly PendingSend[], key: string, edit: (entry: PendingSend) => PendingSend): PendingSend[] {
  return list.map((entry) => (entry.key === key ? edit(entry) : entry))
}

// The server answered ok. id is null when it kept the message to type later (a handover): then nothing will show, so the bubble goes.
export function confirmPending(list: readonly PendingSend[], key: string, id: string | null, now: number): PendingSend[] {
  if (id === null) return list.filter((entry) => entry.key !== key)
  return change(list, key, (entry) => ({ ...entry, confirmedId: id, confirmedAt: now }))
}

export function failPending(list: readonly PendingSend[], key: string, error: string): PendingSend[] {
  return change(list, key, (entry) => (entry.confirmedId === null ? { ...entry, status: "failed", error, restored: false } : entry))
}

// Edit: the text goes back to the box and the bubble goes, so it cannot be sent twice. Only a "Not sent" bubble can be edited.
export function editPending(list: readonly PendingSend[], key: string): { list: PendingSend[]; entry: PendingSend | null } {
  const found = list.find((entry) => entry.key === key)
  if (found === undefined || found.status !== "failed") return { list: [...list], entry: null }
  return { list: list.filter((entry) => entry.key !== key), entry: found }
}

// Dismiss: the "Not sent" bubble goes for good, text and all. Only a "Not sent" bubble can be dismissed.
export function dismissPending(list: readonly PendingSend[], key: string): { list: PendingSend[]; entry: PendingSend | null } {
  const found = list.find((entry) => entry.key === key)
  if (found === undefined || found.status !== "failed") return { list: [...list], entry: null }
  return { list: list.filter((entry) => entry.key !== key), entry: found }
}

// A text that is an agent command ("/clear"): Retry asks first, since it may change the agent (a new context).
export function retryCommand(text: string): string | null {
  const match = /^\/([A-Za-z][\w:-]*)(?:\s|$)/.exec(text.trim())
  return match === null ? null : `/${match[1]}`
}

export function retryCommandAsk(command: string, agentName: string): string {
  return `${command} is a command, not a message. Send it to ${agentName} again?`
}

// Retry: the same text, once. Only a "Not sent" bubble can be retried, so a second press does nothing.
export function retryPending(list: readonly PendingSend[], key: string): { list: PendingSend[]; entry: PendingSend | null } {
  const found = list.find((entry) => entry.key === key)
  if (found === undefined || found.status !== "failed") return { list: [...list], entry: null }
  const entry: PendingSend = { ...found, status: "pending", error: null, confirmedId: null, confirmedAt: null, restored: false }
  return { list: change(list, key, () => entry), entry }
}

// A load after a reload: a send that was still going may have reached the server or not, and a slow server may still store it.
// It keeps its clock (no Retry, so it cannot go twice) until the feed has it, or until RESTORED_GRACE_MS turn it into "Not sent".
export function afterReload(list: readonly PendingSend[]): PendingSend[] {
  return list.map((entry) => (entry.status === "pending" && entry.confirmedId === null ? { ...entry, restored: true } : entry))
}

// How long a send restored by a reload waits for the feed before it shows as "Not sent".
export const RESTORED_GRACE_MS = 15_000

// The wait is over: a restored send the feed still lacks shows as "Not sent". It can still match if the message comes later.
export function expireRestored(list: readonly PendingSend[]): PendingSend[] {
  return list.map((entry) => (entry.restored && entry.status === "pending" && entry.confirmedId === null ? { ...entry, status: "failed", error: "interrupted" } : entry))
}

export function pendingMessage(entry: PendingSend): Message {
  return {
    id: pendingMessageId(entry.key),
    kind: "prompt",
    workspaceId: entry.workspaceId,
    paneId: entry.paneId,
    agentName: entry.agentName,
    agentType: entry.agentType,
    at: entry.at,
    text: entry.text,
    queued: false,
    ...(entry.replyTo === null ? {} : { replyTo: entry.replyTo }),
    ...(entry.images.length === 0 ? {} : { images: entry.images }),
    ...(entry.pastes.length === 0 ? {} : { pastes: entry.pastes }),
  }
}

export interface Reconciled {
  // The feed with the unmatched sends: "Not sent" ones in time order, ones still going at the end.
  messages: Message[]
  // Server message id → the id its bubble had as a pending one: the row's React key stays the same.
  aliases: Map<string, string>
  // Pending message id → how it shows.
  views: Map<string, { key: string; status: PendingStatus }>
  // Sends the feed now has (or gave up on): to drop from the list.
  settled: string[]
}

// Matches each send to the server's message. By id when the server answered; otherwise (answer not here yet, or after a reload)
// the first prompt in the same pane that was not there before and has the same text, each message used once.
// The lead's copy loses a trailing reply template, so that form matches too.
// A failed send is matched only when it is a restored one: a real failure never reached the server.
export function reconcile(list: readonly PendingSend[], messages: readonly Message[], aliases: ReadonlyMap<string, string>, now: number): Reconciled {
  const claimed = new Set<string>()
  const nextAliases = new Map(aliases)
  const views = new Map<string, { key: string; status: PendingStatus }>()
  const settled: string[] = []
  const waiting: Message[] = []
  for (const entry of list) {
    const canMatch = entry.confirmedId !== null || entry.status === "pending" || entry.restored
    const hit = !canMatch
      ? undefined
      : messages.find((message) => {
          if (message.kind !== "prompt" || claimed.has(message.id)) return false
          if (entry.confirmedId !== null) return message.id === entry.confirmedId
          return message.paneId === entry.paneId && !entry.known.includes(message.id) && !nextAliases.has(message.id) && (message.text === entry.text || message.text === withoutReplyTemplate(entry.text))
        })
    if (hit !== undefined) {
      claimed.add(hit.id)
      nextAliases.set(hit.id, pendingMessageId(entry.key))
      settled.push(entry.key)
      continue
    }
    if (entry.confirmedAt !== null && now - entry.confirmedAt > CONFIRMED_GRACE_MS) {
      settled.push(entry.key)
      continue
    }
    const message = pendingMessage(entry)
    waiting.push(message)
    views.set(message.id, { key: entry.key, status: entry.status })
  }
  return { messages: placeWaiting(messages, waiting, views), aliases: nextAliases, views, settled }
}

const timeOf = (at: string): number => {
  const ms = Date.parse(at)
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms
}

// A "Not sent" bubble goes where it was sent, before the first later message, so it never sits under newer talk.
// One still going stays last: the phone's clock may be off from the server's, and the owner just pressed Send.
function placeWaiting(messages: readonly Message[], waiting: readonly Message[], views: ReadonlyMap<string, { status: PendingStatus }>): Message[] {
  if (waiting.length === 0) return [...messages]
  const out = [...messages]
  const going: Message[] = []
  for (const message of waiting) {
    if (views.get(message.id)?.status !== "failed") {
      going.push(message)
      continue
    }
    const at = timeOf(message.at)
    const index = out.findIndex((other) => !isPendingMessageId(other.id) && timeOf(other.at) > at)
    if (index === -1) out.push(message)
    else out.splice(index, 0, message)
  }
  return [...out, ...going]
}
