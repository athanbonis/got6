import { randomUUID } from "node:crypto"
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { isMessage, isRecord, isStoredLeadReaction, isStoredNote, isStoredPickup, isStoredReaction } from "../../shared/guards.js"
import type { LeadReaction, LeadReactionEmoji, Message, Note, NoteHandover, Reaction, ReactionEmoji, StoredLeadReaction, StoredPickup, StoredReaction } from "../../shared/types.js"

// Who a message came from, copied from the live agent so it outlives the pane.
export function messageSource(
  agent: Pick<Message, "workspaceId" | "paneId" | "agentType"> & { name: string },
): Pick<Message, "workspaceId" | "paneId" | "agentName" | "agentType"> {
  return { workspaceId: agent.workspaceId, paneId: agent.paneId, agentName: agent.name, agentType: agent.agentType }
}

type WithoutIdAndAt<T> = T extends unknown ? Omit<T, "id" | "at"> : never
export type NewMessage = WithoutIdAndAt<Message>

export interface Store {
  add(m: NewMessage): Promise<Message>
  all(): Message[]
  get(id: string): Message | undefined
  // The agent took this prompt in; kept as its own line. Does nothing when already marked or not a tracked prompt.
  markTaken(messageId: string): Promise<void>
  // Null when that emoji is already on the message.
  addReaction(messageId: string, emoji: ReactionEmoji): Promise<StoredReaction | null>
  reactions(): Reaction[]
  hasReaction(messageId: string, emoji: ReactionEmoji): boolean
  // The lead's reaction on the owner's message; null when the lead already gave that emoji there.
  addLeadReaction(messageId: string, emoji: LeadReactionEmoji): Promise<StoredLeadReaction | null>
  leadReactions(): LeadReaction[]
  isManaged(paneId: string): boolean
  setManaged(paneId: string): Promise<void>
  // at: epoch ms, now when not given.
  addNote(note: Omit<Note, "kind" | "id" | "at">, at?: number): Promise<Note>
  notes(): Note[]
  // Saves the session a Got6 handover started on the latest handover note that ended `from` and has none yet; false when none.
  linkHandoverSession(paneId: string, from: string, to: string): Promise<boolean>
  // Runs after each saved write; for live updates.
  onWrite?(listener: () => void): void
}

const MESSAGES_FILE = "messages.jsonl"
const MANAGED_FILE = "managed.json"

const LEGACY_REPORT_FIELDS: readonly string[] = ["ready", "assumed", "question"]

function legacyText(value: Record<string, unknown>): string | null {
  if (value.kind === "plain") return typeof value.text === "string" ? value.text : null
  if (value.kind !== "report" || !isRecord(value.report)) return null
  const parts: string[] = []
  for (const field of LEGACY_REPORT_FIELDS) {
    const part = value.report[field]
    if (typeof part !== "string") return null
    if (part !== "") parts.push(part)
  }
  return parts.join("\n")
}

// History from before free-text replies ("report" and "plain") loads as replies; the file is not rewritten.
function fromLegacy(value: unknown): Message | null {
  if (!isRecord(value)) return null
  const text = legacyText(value)
  if (text === null) return null
  const { id, workspaceId, paneId, agentName, agentType, at, transcriptPath } = value
  const reply: unknown = { id, workspaceId, paneId, agentName, agentType, at, kind: "reply", text, transcriptPath }
  return isMessage(reply) ? reply : null
}

function parseLine(line: string): Message | StoredReaction | StoredLeadReaction | StoredPickup | Note | null {
  try {
    const parsed: unknown = JSON.parse(line)
    if (isStoredReaction(parsed) || isStoredLeadReaction(parsed) || isStoredPickup(parsed) || isStoredNote(parsed)) return parsed
    return isMessage(parsed) ? parsed : fromLegacy(parsed)
  } catch {
    return null
  }
}

function reactionKey(messageId: string, emoji: ReactionEmoji | LeadReactionEmoji): string {
  return `${emoji}:${messageId}`
}

// Where the tracked prompt not yet taken in sits; from the end, since a pickup comes soon after its prompt. -1 when none.
function untakenIndex(messages: readonly Message[], messageId: string): number {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.id === messageId) return message.kind === "prompt" && message.pickup === true && message.taken !== true ? index : -1
  }
  return -1
}

// A new object, so a list handed out earlier does not change.
function setTaken(messages: Message[], index: number): void {
  const message = messages[index]
  if (message?.kind === "prompt") messages[index] = { ...message, taken: true }
}

async function readOptional(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8")
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return ""
    throw error
  }
}

function parseManaged(raw: string): string[] {
  if (!raw.trim()) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : []
  } catch {
    return []
  }
}

export async function openStore(dir: string): Promise<Store> {
  await mkdir(dir, { recursive: true })
  const messagesFile = path.join(dir, MESSAGES_FILE)
  const managedFile = path.join(dir, MANAGED_FILE)

  const rawMessages = await readOptional(messagesFile)
  const messages: Message[] = []
  const reactions: Reaction[] = []
  const notes: Note[] = []
  const reacted = new Set<string>()
  const leadReactions: LeadReaction[] = []
  const leadReacted = new Set<string>()
  for (const line of rawMessages.split(/\r?\n/)) {
    const parsed = line.trim() ? parseLine(line) : null
    if (parsed === null) continue
    if (parsed.kind === "note") {
      // A note saved again under its id (a session linked later) replaces the earlier line.
      const at = notes.findIndex((note) => note.id === parsed.id)
      if (at >= 0) notes[at] = parsed
      else notes.push(parsed)
    }
    else if (parsed.kind === "pickup") setTaken(messages, untakenIndex(messages, parsed.messageId))
    else if (parsed.kind === "lead_reaction") {
      if (leadReacted.has(reactionKey(parsed.messageId, parsed.emoji))) continue
      leadReacted.add(reactionKey(parsed.messageId, parsed.emoji))
      leadReactions.push({ messageId: parsed.messageId, emoji: parsed.emoji, at: parsed.at })
    } else if (parsed.kind !== "reaction") messages.push(parsed)
    else if (!reacted.has(reactionKey(parsed.messageId, parsed.emoji))) {
      reacted.add(reactionKey(parsed.messageId, parsed.emoji))
      reactions.push({ messageId: parsed.messageId, emoji: parsed.emoji, at: parsed.at })
    }
  }
  const managed = new Set(parseManaged(await readOptional(managedFile)))
  // A torn last line must not swallow the next appended message.
  let needsNewline = rawMessages.length > 0 && !rawMessages.endsWith("\n")

  const writeListeners: (() => void)[] = []
  let queue: Promise<unknown> = Promise.resolve()
  function enqueue<T>(write: () => Promise<T>): Promise<T> {
    const next = queue.then(write).then((value) => {
      for (const listener of writeListeners) listener()
      return value
    })
    queue = next.catch(() => undefined)
    return next
  }

  const appendLine = async (value: Message | StoredReaction | StoredLeadReaction | StoredPickup | Note): Promise<void> => {
    const prefix = needsNewline ? "\n" : ""
    await appendFile(messagesFile, `${prefix}${JSON.stringify(value)}\n`, "utf8")
    needsNewline = false
  }

  return {
    add(m) {
      const message: Message = { ...m, id: randomUUID(), at: new Date().toISOString() }
      return enqueue(async () => {
        await appendLine(message)
        messages.push(message)
        return message
      })
    },
    all: () => [...messages],
    get: (id) => messages.find((message) => message.id === id),
    markTaken(messageId) {
      return enqueue(async () => {
        const index = untakenIndex(messages, messageId)
        if (index === -1) return
        await appendLine({ kind: "pickup", id: randomUUID(), messageId, at: new Date().toISOString() })
        setTaken(messages, index)
      })
    },
    addReaction(messageId, emoji) {
      return enqueue(async () => {
        const key = reactionKey(messageId, emoji)
        if (reacted.has(key)) return null
        const reaction: StoredReaction = { kind: "reaction", id: randomUUID(), messageId, emoji, at: new Date().toISOString() }
        await appendLine(reaction)
        reacted.add(key)
        reactions.push({ messageId, emoji, at: reaction.at })
        return reaction
      })
    },
    reactions: () => [...reactions],
    hasReaction: (messageId, emoji) => reacted.has(reactionKey(messageId, emoji)),
    addLeadReaction(messageId, emoji) {
      return enqueue(async () => {
        const key = reactionKey(messageId, emoji)
        if (leadReacted.has(key)) return null
        const reaction: StoredLeadReaction = { kind: "lead_reaction", id: randomUUID(), messageId, emoji, at: new Date().toISOString() }
        await appendLine(reaction)
        leadReacted.add(key)
        leadReactions.push({ messageId, emoji, at: reaction.at })
        return reaction
      })
    },
    leadReactions: () => [...leadReactions],
    isManaged: (paneId) => managed.has(paneId),
    setManaged(paneId) {
      return enqueue(async () => {
        if (managed.has(paneId)) return
        await writeFile(managedFile, JSON.stringify([...managed, paneId]), "utf8")
        managed.add(paneId)
      })
    },
    addNote(fields, at) {
      const note: Note = { kind: "note", ...fields, id: randomUUID(), at: new Date(at ?? Date.now()).toISOString() }
      return enqueue(async () => {
        await appendLine(note)
        notes.push(note)
        return note
      })
    },
    notes: () => [...notes],
    linkHandoverSession(paneId, from, to) {
      return enqueue(async () => {
        const index = notes.findLastIndex((note) => note.paneId === paneId && note.handover?.kind === "handover" && note.handover.sessionId === from && note.handover.toSessionId === undefined)
        if (index < 0) return false
        const linked: Note = { ...notes[index], handover: { ...(notes[index].handover as NoteHandover), toSessionId: to } }
        await appendLine(linked)
        notes[index] = linked
        return true
      })
    },
    onWrite(listener) {
      writeListeners.push(listener)
    },
  }
}
