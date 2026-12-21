// The preview chips a reply shows again, marked updated: files its turn wrote (message.wrote) that an earlier
// message in the same chat already showed as a chip. A file no earlier chip showed gets none.
import type { Message } from "../../src/shared/types.js"
import type { HtmlLink } from "./localPaths.js"
import { htmlLinksFor, mdPathsFor } from "./textCache.js"

export interface UpdatedChips {
  notes: string[]
  pages: HtmlLink[]
}

export const NO_UPDATED: UpdatedChips = { notes: [], pages: [] }

// Windows paths match whatever their slashes and case.
function fileKey(path: string): string {
  return /^[A-Za-z]:[\\/]/.test(path) ? path.replace(/\\/g, "/").toLowerCase() : path
}

type Shown = { kind: "note"; path: string } | { kind: "page"; link: HtmlLink }

// By message id; only replies that show at least one chip again are in it.
export function updatedChips(messages: readonly Message[], textOf: (message: Message) => string): Map<string, UpdatedChips> {
  const shown = new Map<string, Shown>()
  const out = new Map<string, UpdatedChips>()
  for (const message of messages) {
    const text = textOf(message)
    const notes = mdPathsFor(message.id, text)
    const pages = htmlLinksFor(message.id, text)
    if (message.kind === "reply" && message.wrote !== undefined) {
      // A file the reply names has its own chip already.
      const own = new Set([...notes, ...pages.map((link) => link.path)].map(fileKey))
      const again: UpdatedChips = { notes: [], pages: [] }
      for (const file of message.wrote) {
        const earlier = own.has(fileKey(file)) ? undefined : shown.get(fileKey(file))
        if (earlier?.kind === "note") again.notes.push(earlier.path)
        if (earlier?.kind === "page") again.pages.push(earlier.link)
      }
      if (again.notes.length > 0 || again.pages.length > 0) out.set(message.id, again)
    }
    for (const path of notes) if (!shown.has(fileKey(path))) shown.set(fileKey(path), { kind: "note", path })
    for (const link of pages) if (!shown.has(fileKey(link.path))) shown.set(fileKey(link.path), { kind: "page", link })
  }
  return out
}

// Worked out once per message list, for every row that asks.
const cache = new WeakMap<readonly Message[], Map<string, UpdatedChips>>()

export function updatedChipsOf(messages: readonly Message[], id: string, textOf: (message: Message) => string): UpdatedChips {
  let all = cache.get(messages)
  if (all === undefined) {
    all = updatedChips(messages, textOf)
    cache.set(messages, all)
  }
  return all.get(id) ?? NO_UPDATED
}
