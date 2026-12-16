import { open, readdir, lstat } from "node:fs/promises"
import path from "node:path"
import { isAccountId } from "../../../shared/accounts.js"
import { isRecord } from "../../../shared/guards.js"
import type { TranscriptItem } from "../../../shared/types.js"

// A Codex agent's history, read-only and local: only its own session file under $CODEX_HOME/sessions
// (default ~/.codex), found by its thread id. Nothing else under that folder is opened, never auth.json.
// Layout from codex-rs/rollout: sessions/YYYY/MM/DD/rollout-<timestamp>-<thread id>.jsonl, one JSON line each:
// {timestamp, type, payload}. A compressed (.zst) file is not read. Line shapes: unconfirmed against the real CLI.

const THREAD_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const REF = "codex:"
// The newest part of a long file is what the card shows.
const MAX_BYTES = 4 * 1024 * 1024
const MAX_ITEM_TEXT = 20_000
const MAX_FOLDERS = 4000

export interface CodexHome {
  env: NodeJS.ProcessEnv
  homedir: string
  // The login folder of an added account by its id (null when unknown, or the setting is off); an account's chats are in its own folder.
  accountFolder?: (accountId: string) => string | null
}

// What a reply stores as its transcript path: the thread id, and the id of the added account it ran on (none: the usual
// login). Never a file path: the folder is found again from the account's id.
export function codexTranscriptRef(threadId: string, accountId?: string): string {
  if (!THREAD_ID.test(threadId)) return ""
  return accountId !== undefined && isAccountId(accountId) ? `${REF}${threadId}@${accountId}` : `${REF}${threadId}`
}

// ref is "codex:<thread>" (the usual login) or "codex:<thread>@<account id>"; anything else is not read.
function partsOf(ref: string): { thread: string; account: string | null } | null {
  if (!ref.startsWith(REF)) return null
  const [thread, account, ...extra] = ref.slice(REF.length).split("@")
  if (extra.length > 0 || thread === undefined || !THREAD_ID.test(thread)) return null
  if (account === undefined) return { thread, account: null }
  return isAccountId(account) ? { thread, account } : null
}

function sessionsFolder(home: CodexHome, account: string | null): string | null {
  if (account !== null) {
    const folder = home.accountFolder?.(account) ?? null
    return folder === null ? null : path.join(folder, "sessions")
  }
  const set = home.env.CODEX_HOME
  return path.join(set !== undefined && set.trim() !== "" ? set : path.join(home.homedir, ".codex"), "sessions")
}

async function names(folder: string, pattern: RegExp): Promise<string[]> {
  const found = await readdir(folder, { withFileTypes: true }).catch(() => [])
  return found.filter((entry) => entry.isDirectory() && pattern.test(entry.name)).map((entry) => entry.name).sort().reverse()
}

// The thread's file: newest dates first; a plain regular file only, never a link.
async function findSessionFile(root: string, id: string): Promise<string | null> {
  const named = new RegExp(`^rollout-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-${id}(_[A-Za-z0-9-]+)?\\.jsonl$`)
  let seen = 0
  for (const year of await names(root, /^\d{4}$/)) {
    for (const month of await names(path.join(root, year), /^\d{2}$/)) {
      for (const day of await names(path.join(root, year, month), /^\d{2}$/)) {
        if (++seen > MAX_FOLDERS) return null
        const folder = path.join(root, year, month, day)
        const files = await readdir(folder).catch(() => [])
        const file = files.find((name) => named.test(name))
        if (file === undefined) continue
        const full = path.join(folder, file)
        const info = await lstat(full).catch(() => null)
        return info?.isFile() === true ? full : null
      }
    }
  }
  return null
}

// The last MAX_BYTES of the file as text, cut at a line start.
async function readTail(file: string): Promise<string> {
  const handle = await open(file, "r").catch(() => null)
  if (handle === null) return ""
  try {
    const { size } = await handle.stat()
    const length = Math.min(size, MAX_BYTES)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, size - length)
    const text = buffer.toString("utf8")
    if (size <= MAX_BYTES) return text
    const newline = text.indexOf("\n")
    return newline === -1 ? "" : text.slice(newline + 1)
  } catch {
    return ""
  } finally {
    await handle.close().catch(() => undefined)
  }
}

function cut(text: string): string {
  return text.length > MAX_ITEM_TEXT ? `${text.slice(0, MAX_ITEM_TEXT)}…` : text
}

function userItem(words: string, pictures: number): TranscriptItem | null {
  const text = [words.trim(), pictures > 0 ? `[${pictures === 1 ? "a picture" : `${pictures} pictures`}]` : ""].filter((part) => part !== "").join(" ")
  return text === "" ? null : { role: "user", text: cut(text) }
}

const listLength = (value: unknown): number => (Array.isArray(value) ? value.length : 0)

// A message as Codex 0.178.0 writes it: an `item_completed` event with a UserMessage or AgentMessage in it (seen in a real file).
function completedMessage(item: unknown): TranscriptItem | null {
  if (!isRecord(item) || !Array.isArray(item.content)) return null
  const parts = item.content.filter(isRecord)
  const words = parts.flatMap((part) => (typeof part.text === "string" ? [part.text] : [])).join("\n").trim()
  if (item.type === "UserMessage") return userItem(words, parts.filter((part) => part.type === "local_image" || part.type === "image").length)
  return item.type === "AgentMessage" && words !== "" ? { role: "assistant", text: cut(words) } : null
}

// What one line shows; null for any line that is not a message or a tool call (skipped, never an error).
function itemOf(raw: string): TranscriptItem | null {
  let line: unknown
  try {
    line = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(line) || !isRecord(line.payload) || typeof line.payload.type !== "string") return null
  const { payload } = line
  if (line.type === "event_msg") {
    if (payload.type === "item_completed") return completedMessage(payload.item)
    // Older files; the picture fields are from Codex's source.
    if (typeof payload.message !== "string") return null
    if (payload.type === "user_message") return userItem(payload.message, Math.max(listLength(payload.local_images), listLength(payload.images)))
    if (payload.type === "agent_message" && payload.message.trim() !== "") return { role: "assistant", text: cut(payload.message.trim()) }
  }
  if (line.type === "response_item") {
    if (payload.type === "local_shell_call") return { role: "tool", text: "shell" }
    if ((payload.type === "function_call" || payload.type === "custom_tool_call") && typeof payload.name === "string") return { role: "tool", text: cut(payload.name) }
  }
  return null
}

export function codexSessionReader(home: CodexHome): {
  readTranscript(ref: string): Promise<TranscriptItem[]>
  readLastText(ref: string): Promise<string | null>
} {
  const readTranscript = async (ref: string): Promise<TranscriptItem[]> => {
    const parts = partsOf(ref)
    const root = parts === null ? null : sessionsFolder(home, parts.account)
    const file = parts === null || root === null ? null : await findSessionFile(root, parts.thread).catch(() => null)
    if (file === null) return []
    return (await readTail(file)).split(/\r?\n/).flatMap((line) => {
      const item = line.trim() === "" ? null : itemOf(line)
      return item === null ? [] : [item]
    })
  }
  return {
    readTranscript,
    async readLastText(ref) {
      const items = await readTranscript(ref)
      return items.findLast((item) => item.role === "assistant")?.text ?? null
    },
  }
}
