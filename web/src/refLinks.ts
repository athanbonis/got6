import { looksLikeCommit } from "../../src/shared/commitRefs.js"
import type { Block, Inline } from "./richText.js"

// A bare #123 and a commit hash in a message, shown as links to the space's GitHub repo. Done when drawing, so nobody
// has to write the link. Text only: code, paths, URLs and Markdown links are left as they are.

export interface RefTarget {
  // "org/repo"
  repo: string
  // Hashes the repo is known to have, lower case.
  commits: ReadonlySet<string>
}

// Not part of a word, tag, entity, path or address before; no word, "-" or ".x" after ("#1st", "#12.5").
const PR = /(?<![\w#&/.:@~-])#([1-9]\d{0,6})(?![\w-]|\.\w)/g
const HASH = /(?<![\w#/.:@~%=-])[0-9a-f]{7,40}(?![\w/-]|\.\w)/g

function hashesIn(text: string): string[] {
  return [...text.matchAll(HASH)].map((match) => match[0]).filter(looksLikeCommit)
}

// glued: the text follows a path, URL or code right away, so a match at its very start is part of that ("/a/#12").
export function findRefs(text: string, target: RefTarget, glued = false): Inline[] | null {
  const found: { start: number; end: number; url: string }[] = []
  for (const match of text.matchAll(PR)) if (!(glued && match.index === 0)) found.push({ start: match.index, end: match.index + match[0].length, url: `https://github.com/${target.repo}/pull/${match[1]}` })
  for (const match of text.matchAll(HASH)) {
    if (!(glued && match.index === 0) && looksLikeCommit(match[0]) && target.commits.has(match[0])) found.push({ start: match.index, end: match.index + match[0].length, url: `https://github.com/${target.repo}/commit/${match[0]}` })
  }
  if (found.length === 0) return null
  found.sort((a, b) => a.start - b.start)
  const out: Inline[] = []
  let last = 0
  for (const item of found) {
    if (item.start < last) continue
    if (item.start > last) out.push({ kind: "text", text: text.slice(last, item.start) })
    out.push({ kind: "url", url: item.url })
    last = item.end
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) })
  return out
}

function inlines(content: Inline[], target: RefTarget): Inline[] {
  return content.flatMap((node, index): Inline[] => {
    if (node.kind === "text") return findRefs(node.text, target, index > 0 && content[index - 1].kind !== "text") ?? [node]
    if (node.kind === "bold" || node.kind === "italic" || node.kind === "strike") return [{ ...node, children: inlines(node.children, target) }]
    return [node]
  })
}

export function addRefLinks(blocks: Block[], target: RefTarget | null): Block[] {
  if (target === null) return blocks
  return blocks.map((block): Block => {
    if ("content" in block) return { ...block, content: inlines(block.content, target) }
    if (block.kind === "table") return { ...block, header: block.header.map((cell) => inlines(cell, target)), rows: block.rows.map((row) => row.map((cell) => inlines(cell, target))) }
    return block
  })
}

function walk(content: Inline[], out: Set<string>): void {
  for (const node of content) {
    if (node.kind === "text") for (const hash of hashesIn(node.text)) out.add(hash)
    else if (node.kind === "bold" || node.kind === "italic" || node.kind === "strike") walk(node.children, out)
  }
}

// Hash-like words in the text nodes, to ask the server about; sorted so the same message gives the same list.
export function commitCandidates(blocks: readonly Block[]): string[] {
  const out = new Set<string>()
  for (const block of blocks) {
    if ("content" in block) walk(block.content, out)
    else if (block.kind === "table") for (const cell of [...block.header, ...block.rows.flat()]) walk(cell, out)
  }
  return [...out].sort()
}
