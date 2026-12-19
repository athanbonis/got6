import { shownMessageText } from "../../src/shared/replyMarkers.js"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { fold, foldMapped, matchesAll, normalizeSpaces, queryWords } from "../../src/shared/searchText.js"
import { shownAgentName } from "./agentRename.js"
import { toPlainText } from "./richText.js"
import { entryLabel, switcherEntries, type SwitcherEntry } from "./switcherEntries.js"

export const MAX_MESSAGE_HITS = 30
// The server matches the stored text, so it is asked for more than are shown and the plain text decides.
export const SERVER_HITS = 60
const SNIPPET_CHARS = 120
// How much text before the first match the snippet keeps.
const SNIPPET_LEAD = 30
const ELLIPSIS = "…"
const HOME_LABEL = "Spaces"
const ACTIVITY_LABEL = "Activity"
export const MAC_PLATFORM = /mac|iphone|ipad|ipod/i

export type Mark = readonly [number, number]
export interface Snippet {
  text: string
  marks: Mark[]
}
export interface MessageHit {
  message: Message
  agentName: string
  spaceLabel: string
  snippet: Snippet
}
// The Lead desk's Decisions tab, for one space or all.
export interface DecisionsItem {
  kind: "decisions"
  spaceId: string | null
  label: string
}
export type SearchItem = SwitcherEntry | { kind: "home" } | { kind: "message"; hit: MessageHit } | DecisionsItem
export type GroupTitle = "Jump to" | "Go to" | "Spaces" | "Agents" | "Messages"
export interface SearchGroup {
  title: GroupTitle
  items: SearchItem[]
}
// found: the server's matches for the query; null while they are on their way.
export interface SearchInput {
  spaces: Space[]
  agents: Agent[]
  found: readonly Message[] | null
}
// complete is false while the server's matches are not in yet.
export interface SearchResult {
  groups: SearchGroup[]
  complete: boolean
}

// The same query however it was spaced or cased; "" when there is nothing to search.
export function queryKey(query: string): string {
  return queryWords(query).join(" ")
}

export function itemLabel(item: SearchItem): string {
  if (item.kind === "home") return HOME_LABEL
  if (item.kind === "message") return item.hit.snippet.text
  if (item.kind === "decisions") return item.label
  return entryLabel(item)
}

export function searchHint(platform: string): string {
  return MAC_PLATFORM.test(platform) ? "⌘K" : "Ctrl K"
}

function isHigh(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

function isLow(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function mergeMarks(marks: Mark[]): Mark[] {
  const sorted = [...marks].sort((a, b) => a[0] - b[0])
  const out: Array<[number, number]> = []
  for (const [start, end] of sorted) {
    const last = out.at(-1)
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end)
    else out.push([start, end])
  }
  return out
}

// Matches in the original text's offsets, though folding may change lengths.
function originalMarks(text: string, words: string[]): Mark[] {
  const { folded, starts, ends } = foldMapped(text)
  const marks: Mark[] = []
  for (const word of words) {
    for (let at = folded.indexOf(word); at !== -1; at = folded.indexOf(word, at + word.length)) marks.push([starts[at], ends[at + word.length - 1]])
  }
  return mergeMarks(marks)
}

// One line around the first match; words are already folded.
export function snippet(text: string, words: string[]): Snippet {
  const all = originalMarks(text, words)
  const first = all.length > 0 ? all[0][0] : 0
  let start = text.length <= SNIPPET_CHARS ? 0 : Math.max(0, Math.min(first - SNIPPET_LEAD, text.length - SNIPPET_CHARS))
  let end = Math.min(text.length, start + SNIPPET_CHARS)
  if (start > 0 && isLow(text.charCodeAt(start))) start++
  if (end < text.length && isHigh(text.charCodeAt(end - 1))) end--
  const prefix = start > 0 ? ELLIPSIS : ""
  const suffix = end < text.length ? ELLIPSIS : ""
  const marks = all
    .filter(([from, to]) => to > start && from < end)
    .map(([from, to]): Mark => [Math.max(from, start) - start + prefix.length, Math.min(to, end) - start + prefix.length])
  return { text: `${prefix}${text.slice(start, end)}${suffix}`, marks }
}

// Matched again on the plain text, so formatting markers never match.
function messageHits(words: string[], { spaces, agents, found }: SearchInput): MessageHit[] {
  const matched: Array<{ message: Message; text: string }> = []
  for (const message of found ?? []) {
    if (message.kind === "blocked") continue
    const text = normalizeSpaces(toPlainText(shownMessageText(message)))
    if (matchesAll(fold(text), words)) matched.push({ message, text })
  }
  matched.sort((a, b) => (a.message.at < b.message.at ? 1 : a.message.at > b.message.at ? -1 : 0))
  const labels = new Map(spaces.map((space) => [space.id, space.label]))
  const byPane = new Map(agents.map((agent) => [agent.paneId, agent]))
  return matched.slice(0, MAX_MESSAGE_HITS).map(({ message, text }) => ({
    message,
    agentName: shownAgentName(message, byPane.get(message.paneId)),
    spaceLabel: labels.get(message.workspaceId) ?? message.workspaceId,
    snippet: snippet(text, words),
  }))
}

const DECISIONS_WORD = "decisions"
const DECISIONS_LABEL = "Decisions"

// "decisions" (or its first three letters or more) opens the Decisions tab; words after it name a space to filter by.
function decisionsItem(words: string[], spaces: readonly Space[]): DecisionsItem | null {
  const [first, ...rest] = words
  if (first.length < 3 || !DECISIONS_WORD.startsWith(first)) return null
  if (rest.length === 0) return { kind: "decisions", spaceId: null, label: DECISIONS_LABEL }
  const space = spaces.find((candidate) => matchesAll(fold(normalizeSpaces(candidate.label)), rest))
  return space === undefined ? null : { kind: "decisions", spaceId: space.id, label: `${DECISIONS_LABEL} · ${space.label}` }
}

// An empty query lists what the quick switcher listed, in its order.
export function searchGroups(query: string, input: SearchInput): SearchResult {
  const words = queryWords(query)
  const all = switcherEntries("", input.spaces, input.agents)
  if (words.length === 0) return { groups: [{ title: "Jump to", items: all }], complete: true }
  const hits = (label: string): boolean => matchesAll(fold(normalizeSpaces(label)), words)
  const sections: SearchItem[] = []
  if (hits(HOME_LABEL)) sections.push({ kind: "home" })
  if (hits(ACTIVITY_LABEL)) sections.push({ kind: "activity" })
  const decisions = decisionsItem(words, input.spaces)
  if (decisions !== null) sections.push(decisions)
  const groups: SearchGroup[] = [
    { title: "Go to", items: sections },
    { title: "Spaces", items: all.filter((entry) => entry.kind === "space" && hits(entry.label)) },
    { title: "Agents", items: all.filter((entry) => entry.kind === "agent" && hits(entry.name)) },
    { title: "Messages", items: messageHits(words, input).map((hit): SearchItem => ({ kind: "message", hit })) },
  ]
  return { groups: groups.filter((group) => group.items.length > 0), complete: input.found !== null }
}

export function flatItems(groups: SearchGroup[]): SearchItem[] {
  return groups.flatMap((group) => group.items)
}

// Keys act on the text as typed: results still shown for an older text are replaced first.
export function itemsForKey(typed: string, shown: string, shownItems: SearchItem[], search: (query: string) => SearchItem[]): SearchItem[] {
  return queryKey(typed) === queryKey(shown) ? shownItems : search(typed)
}
