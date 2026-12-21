// The chips a reply shows again, marked updated: the server stored them on the reply (message.updated), as the chat's
// earlier chips open them, so a chip on a page not loaded here still counts.
import type { Message } from "../../src/shared/types.js"
import type { HtmlLink } from "./localPaths.js"

export interface UpdatedChips {
  notes: string[]
  pages: HtmlLink[]
}

export const NO_UPDATED: UpdatedChips = { notes: [], pages: [] }

// A page as its chip opens it: path, then its query and hash.
const PAGE = /^(.*?\.html?)(\?[^#]*)?(#.*)?$/i

export function updatedChipsOf(message: Message): UpdatedChips {
  if (message.kind !== "reply" || message.updated === undefined || message.updated.length === 0) return NO_UPDATED
  const out: UpdatedChips = { notes: [], pages: [] }
  for (const target of message.updated) {
    const page = PAGE.exec(target)
    if (page === null) out.notes.push(target)
    else out.pages.push({ start: 0, end: 0, path: page[1], query: page[2] ?? "", hash: page[3] ?? "" })
  }
  return out
}
