import { createContext } from "react"
import type { Agent, Message } from "../../src/shared/types.js"
import type { Block, Inline } from "./richText.js"

// Agent names in a message, shown as a bold @name that opens the agent's chat. Done when drawing, so it does not depend on how the writer wrote it.

// Where the link goes: the lead's page, or the space the agent chats in. null: an ended agent, bold only.
export type MentionTarget = { view: "lead" } | { view: "space"; id: string }

export interface Roster {
  // Lower-case name to the name as the agent has it and where it opens.
  names: ReadonlyMap<string, { name: string; target: MentionTarget | null }>
}

export const EMPTY_ROSTER: Roster = { names: new Map() }

// Names are words with hyphens or underscores; anything else is not matched.
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/

// Got6's own notes are saved with this sender. It is the product's name, not an agent's, so it never links bare.
const GOT6 = "got6"

// Live agents first (the first one of a name wins), then ended ones (gone, or only seen as a sender in the loaded messages).
export function buildRoster(agents: readonly Agent[], messages: readonly Pick<Message, "agentName">[]): Roster {
  const names = new Map<string, { name: string; target: MentionTarget | null }>()
  const add = (name: string, target: MentionTarget | null): void => {
    const key = name.toLowerCase()
    if (!NAME.test(name)) return
    const known = names.get(key)
    if (known === undefined || (known.target === null && target !== null)) names.set(key, { name, target })
  }
  for (const agent of agents) if (!agent.gone) add(agent.name, agent.deskLead ? { view: "lead" } : { view: "space", id: agent.workspaceId })
  for (const agent of agents) if (agent.gone) add(agent.name, null)
  for (const message of messages) if (message.agentName.toLowerCase() !== GOT6) add(message.agentName, null)
  return { names }
}

// A bare name (no @) must look like a name: a hyphen, underscore or digit in it. "main" or "docs" would hit ordinary words; those need the @.
// "Got6" is the product's name, so a lead named Got6 needs the @ too.
function bareOk(name: string): boolean {
  return name.toLowerCase() !== GOT6 && /[-_0-9]/.test(name)
}

const TOKEN = /@?[A-Za-z0-9_][A-Za-z0-9_-]*/g
// Before a name: nothing that makes it part of a word, an address, a path, an email or a tag.
const BEFORE = /[\w./\\@#~%=&?+:$-]/
// After it: no more word, no path or address going on ("lead-auto.ts", "lead-auto/x"), no @ or "://".
function afterOk(text: string, end: number): boolean {
  const next = text[end]
  if (next === undefined) return true
  if (/[\w/\\@-]/.test(next)) return false
  if (next === "." && /\w/.test(text[end + 1] ?? "")) return false
  if (next === ":" && /[/\\]/.test(text[end + 1] ?? "")) return false
  return true
}

// Splits one text into text and mentions; null when it has none.
export function findMentions(text: string, roster: Roster): Inline[] | null {
  if (roster.names.size === 0) return null
  const out: Inline[] = []
  let last = 0
  for (const match of text.matchAll(TOKEN)) {
    const start = match.index
    let token = match[0]
    // A trailing hyphen is punctuation, as in "see lead-auto- and".
    token = token.replace(/-+$/, "")
    const at = token.startsWith("@")
    const word = at ? token.slice(1) : token
    const end = start + token.length
    if (word === "" || (start > 0 && BEFORE.test(text[start - 1])) || !afterOk(text, end)) continue
    const found = roster.names.get(word.toLowerCase())
    if (found === undefined) continue
    if (!at && (found.name !== word || !bareOk(word))) continue
    if (start > last) out.push({ kind: "text", text: text.slice(last, start) })
    out.push({ kind: "mention", name: found.name, target: found.target })
    last = end
  }
  if (out.length === 0) return null
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) })
  return out
}

// Text nodes only: code, paths, URLs and link labels are left as they are.
function inlines(content: Inline[], roster: Roster): Inline[] {
  return content.flatMap((node): Inline[] => {
    if (node.kind === "text") return findMentions(node.text, roster) ?? [node]
    if (node.kind === "bold" || node.kind === "italic" || node.kind === "strike") return [{ ...node, children: inlines(node.children, roster) }]
    return [node]
  })
}

export function addMentions(blocks: Block[], roster: Roster): Block[] {
  if (roster.names.size === 0) return blocks
  return blocks.map((block): Block => {
    if ("content" in block) return { ...block, content: inlines(block.content, roster) }
    if (block.kind === "table") return { ...block, header: block.header.map((cell) => inlines(cell, roster)), rows: block.rows.map((row) => row.map((cell) => inlines(cell, roster))) }
    return block
  })
}

// The roster and how a link opens a chat; without it (the paired phone's own screen) mentions stay plain text.
export interface Mentions {
  roster: Roster
  open: (target: MentionTarget) => void
}
export const MentionsContext = createContext<Mentions | null>(null)
