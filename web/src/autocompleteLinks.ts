import { classifyLink, linkKey } from "../../src/shared/linkKinds.js"
import type { SpaceLink } from "../../src/shared/spaceAbout.js"
import { findTicketKeys } from "./autocompleteTokens.js"
import type { CaretWord } from "./autocompleteSuggest.js"

// One row of the "#" list: a ticket or a pull request.
export interface LinkItem {
  kind: "ticket" | "pr"
  // Shown in bold.
  shown: string
  // What goes in the text: "PAY-1432" or "sample-api#57".
  insert: string
  title: string
}

const PR_KEY = /^pr:[^/]+\/[^/]+\/([^#]+)#(\d+)$/
const MAX_ITEMS = 8

// Tickets and PRs of the space: its links, and ticket keys seen in chat.
export function linkItems(links: readonly SpaceLink[], messages: readonly string[]): LinkItem[] {
  const out = new Map<string, LinkItem>()
  for (const link of links) {
    const info = classifyLink(link.url)
    if (info === null) continue
    if (info.kind === "jira") {
      out.set(info.label, { kind: "ticket", shown: info.label, insert: info.label, title: link.label === info.label ? "" : link.label })
    } else if (info.kind === "pr") {
      const found = PR_KEY.exec(linkKey(link.url) ?? "")
      if (found === null) continue
      const insert = `${found[1]}#${found[2]}`
      out.set(insert, { kind: "pr", shown: `${found[1]} #${found[2]}`, insert, title: link.label })
    }
  }
  for (const text of messages) {
    for (const key of findTicketKeys(text)) if (!out.has(key)) out.set(key, { kind: "ticket", shown: key, insert: key, title: "" })
  }
  return [...out.values()]
}

// Items that fit what follows the "#": a ticket key, a PR number, or words of the title.
export function filterLinks(items: readonly LinkItem[], query: string): LinkItem[] {
  const q = query.toLowerCase()
  const fits = items.filter((item) => `${item.shown} ${item.insert} ${item.title}`.toLowerCase().includes(q))
  return [...fits.filter((item) => item.kind === "ticket"), ...fits.filter((item) => item.kind === "pr")].slice(0, MAX_ITEMS)
}

// The "#" list opens after a space or at the start, never inside a word or a URL.
export function hashQuery(word: CaretWord | null): string | null {
  return word !== null && word.sigil === "#" && /^[A-Za-z0-9_.\-/ ]{0,40}$/.test(word.word) ? word.word : null
}
