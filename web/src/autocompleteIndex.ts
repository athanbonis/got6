import { findTicketKeys, findTokens } from "./autocompleteTokens.js"
import { humpStarts, initialsOf, type Entry, type Lookup } from "./autocompleteMatch.js"

// What one space's index is built from, as plain data.
export interface IndexSource {
  spaceName: string
  agentNames: readonly string[]
  repoNames: readonly string[]
  // Names of files and top-level entries of attached repos; same array while unchanged.
  repoFiles: readonly string[]
  tickets: readonly string[]
  messages: readonly { id: string; text: string }[]
}

const MAX_ENTRIES = 40_000

export class SpaceIndex implements Lookup {
  readonly entries = new Map<string, Entry>()
  // The same entries, grouped for a quick search.
  readonly byFirst = new Map<string, Entry[]>()
  readonly byInitial = new Map<string, Entry[]>()
  clock = 0
  private seen = new Set<string>()
  private files: readonly string[] | null = null

  private add(text: string, kind: Entry["kind"], weight: number, strong: boolean): void {
    let entry = this.entries.get(text)
    if (entry === undefined) {
      if (this.entries.size >= MAX_ENTRIES) return
      entry = { text, lower: text.toLowerCase(), initials: initialsOf(text), starts: humpStarts(text), kind, count: 0, last: 0, strong }
      this.entries.set(text, entry)
      this.group(this.byFirst, entry.lower[0], entry)
      for (const letter of new Set(entry.initials)) this.group(this.byInitial, letter, entry)
    }
    entry.count += weight
    entry.last = ++this.clock
    entry.strong ||= strong
  }

  private group(into: Map<string, Entry[]>, letter: string, entry: Entry): void {
    const list = into.get(letter)
    if (list === undefined) into.set(letter, [entry])
    else list.push(entry)
  }

  // Cheap to call on every change: only unseen messages and a changed list of repo names are read.
  sync(source: IndexSource): void {
    if (source.spaceName.length >= 3) this.add(source.spaceName, "space", 0, true)
    for (const name of source.agentNames) this.add(name, "agent", 0, true)
    for (const name of source.repoNames) this.add(name, "repo", 0, true)
    for (const ticket of source.tickets) this.add(ticket, "ticket", 0, true)
    if (this.files !== source.repoFiles) {
      this.files = source.repoFiles
      for (const name of source.repoFiles) if (name.length >= 3) this.add(name, "repo", 0, true)
    }
    for (const message of source.messages) {
      if (this.seen.has(message.id)) continue
      this.seen.add(message.id)
      for (const token of findTokens(message.text)) this.add(token.text, "chat", 1, token.strong)
      for (const key of findTicketKeys(message.text)) this.add(key, "ticket", 1, true)
    }
  }

  // The owner took a suggestion, so it ranks higher next time.
  used(text: string): void {
    const entry = this.entries.get(text)
    if (entry === undefined) return
    entry.count++
    entry.last = ++this.clock
  }
}

const KEPT = 12
const kept = new Map<string, SpaceIndex>()

// One index per space, kept while the box is remounted; the least recently used are dropped.
export function indexFor(spaceId: string): SpaceIndex {
  let index = kept.get(spaceId)
  if (index !== undefined) kept.delete(spaceId)
  else index = new SpaceIndex()
  kept.set(spaceId, index)
  for (const key of kept.keys()) {
    if (kept.size <= KEPT) break
    kept.delete(key)
  }
  return index
}
