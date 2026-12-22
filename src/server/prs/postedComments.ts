import { mkdir } from "node:fs/promises"
import path from "node:path"
import type { ActivityStep } from "../../shared/activity.js"
import { isRecord } from "../../shared/guards.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// The GitHub comments and reviews Got6's agents posted, by id, so the PR watch keeps them quiet and tells everything
// else, the owner's own replies included (they post from the same login). Read from the agents' tool calls. Agent-neutral.

export const POSTED_FILE = "pr-posted.json"
const POSTED_VERSION = 1
export const MAX_POSTED = 2000
const MAX_PENDING = 200

// A comment, inline comment or review address, as GitHub prints it after a post.
const POSTED_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(?:pull|issues)\/\d{1,9}#(issuecomment-\d{1,20}|discussion_r\d{1,20}|pullrequestreview-\d{1,20})$/
const REF = /^(?:issuecomment-|discussion_r|pullrequestreview-)\d{1,20}$/

// A call that may post a comment, a thread reply or a review: gh pr/issue comment, gh pr review, or a writing gh api call on comments, replies or reviews.
export function isGhCommentWrite(input: string): boolean {
  if (/\bgh\s+(?:pr|issue)\s+comment\b/.test(input) || /\bgh\s+pr\s+review\b/.test(input)) return true
  if (!/\bgh\s+api\b/.test(input) || !/(?:comments|replies|reviews)\b/.test(input)) return false
  return /(?:-X|--method)[\s=]*(?:POST|PATCH)\b/i.test(input) || /\s(?:-f|-F|--field|--raw-field|--input)[\s=]/.test(input)
}

// The ids in a post's output: a line that is only the new comment's address (gh pr comment, a --jq .html_url), or a
// JSON object whose own html_url is one (gh api). Addresses quoted inside a body never count.
export function postedRefsIn(output: string): string[] {
  const found = new Set<string>()
  for (const line of output.split(/\r?\n/)) {
    const match = POSTED_URL.exec(line.trim())
    if (match?.[1] !== undefined) found.add(match[1])
  }
  try {
    const parsed: unknown = JSON.parse(output.trim())
    const match = isRecord(parsed) && typeof parsed.html_url === "string" ? POSTED_URL.exec(parsed.html_url) : null
    if (match?.[1] !== undefined) found.add(match[1])
  } catch {
    // Not one JSON object.
  }
  return [...found]
}

export interface PostedBook {
  has(ref: string): boolean
  add(refs: readonly string[]): void
}

// Watches the agents' steps: a result counts only when its call was a write.
export function createPostedWatch(book: Pick<PostedBook, "add">): { step(step: ActivityStep): void } {
  const writes = new Set<string>()
  return {
    step(step) {
      if (step.kind === "tool" && step.toolUseId !== null && isGhCommentWrite(step.input)) {
        writes.add(step.toolUseId)
        if (writes.size > MAX_PENDING) writes.delete(writes.values().next().value as string)
      } else if (step.kind === "result" && step.toolUseId !== null && writes.delete(step.toolUseId) && !step.error) {
        const refs = postedRefsIn(step.output)
        if (refs.length > 0) book.add(refs)
      }
    },
  }
}

export function parsePostedFile(raw: string | null): string[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!isRecord(parsed) || parsed.version !== POSTED_VERSION || !Array.isArray(parsed.ids)) return []
    return parsed.ids.filter((id): id is string => typeof id === "string" && REF.test(id)).slice(-MAX_POSTED)
  } catch {
    return []
  }
}

// In memory, oldest out past MAX_POSTED; saved after each add when a file is given.
export function createPostedBook(initial: readonly string[] = [], save?: (ids: readonly string[]) => void): PostedBook {
  const ids = new Set(initial)
  return {
    has: (ref) => ids.has(ref),
    add(refs) {
      let changed = false
      for (const ref of refs) {
        if (!REF.test(ref) || ids.has(ref)) continue
        ids.add(ref)
        changed = true
        if (ids.size > MAX_POSTED) ids.delete(ids.values().next().value as string)
      }
      if (changed) save?.([...ids])
    },
  }
}

export async function openPostedBook(dir: string): Promise<PostedBook> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, POSTED_FILE)
  let queue: Promise<unknown> = Promise.resolve()
  // In order, one at a time; a failed write is dropped (the next add carries everything).
  return createPostedBook(parsePostedFile(await readOptional(file)), (ids) => {
    const text = JSON.stringify({ version: POSTED_VERSION, ids })
    queue = queue.then(() => writeAtomically(file, text)).catch(() => undefined)
  })
}
