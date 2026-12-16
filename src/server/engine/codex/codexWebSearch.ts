import { isRecord } from "../../../shared/guards.js"
import type { SearchSource } from "../headless.js"

// A hosted web search as Codex reports it: ThreadItem "webSearch" {query, action, results}. Seen with codex 0.178.0: at
// item/started the query is empty; query, action and results come with item/completed.
export interface CodexWebSearch {
  // What it searched for; empty when it opened a page.
  queries: string[]
  // The page it opened, and the text it looked for there.
  page: { url: string; pattern: string | null } | null
  sources: SearchSource[]
}

const text = (value: unknown): string => (typeof value === "string" ? value : "")

export function codexWebSearch(item: Record<string, unknown>): CodexWebSearch | null {
  if (item.type !== "webSearch") return null
  const action = isRecord(item.action) ? item.action : {}
  const results = Array.isArray(item.results) ? item.results : []
  const sources = results.flatMap((result) => (isRecord(result) && text(result.url) !== "" ? [{ title: text(result.title), url: text(result.url) }] : []))
  if ((action.type === "openPage" || action.type === "findInPage") && text(action.url) !== "") return { queries: [], page: { url: text(action.url), pattern: text(action.pattern) || null }, sources }
  const listed = Array.isArray(action.queries) ? action.queries.map(text).filter((query) => query !== "") : []
  const query = text(action.query) || text(item.query)
  return { queries: listed.length > 0 ? listed : query === "" ? [] : [query], page: null, sources }
}

// The same for "What it did".
export function webSearchStep(search: CodexWebSearch): { name: string; input: string; output: string } {
  const output = search.sources.map(({ title, url }) => (title === "" ? url : `${title}\n${url}`)).join("\n\n")
  if (search.page === null) return { name: "Web search", input: search.queries.join("\n"), output }
  return { name: "Open web page", input: search.page.pattern === null ? search.page.url : `${search.page.url}\nLooked for: ${search.page.pattern}`, output }
}
