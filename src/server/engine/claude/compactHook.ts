import type { NoteHandover } from "../../../shared/types.js"
import { isRecord } from "../../../shared/guards.js"
import { NOTEBOOK_HEADINGS, NOTEBOOK_LIMIT_TEXT } from "../../../shared/notebook.js"

// Claude Code compacts on its own; Got6 turns that into a safe handover. PreCompact steers the summary to be a notebook,
// PostCompact saves the summary as the notebook, SessionStart(compact) hands the notebook back. All best effort.

// Claude Code caps what PreCompact prints at 10 000 characters.
export const MAX_COMPACT_INSTRUCTIONS = 10_000
const MAX_TEXT = 100_000

export type CompactEvent = "precompact" | "postcompact" | "sessionstart"

export interface CompactBody {
  event: CompactEvent
  paneId: string
  sessionId: string | null
  trigger: string | null
  summary: string | null
}

export function parseCompactBody(value: unknown): CompactBody | null {
  if (!isRecord(value)) return null
  const { event, paneId, sessionId, trigger, summary } = value
  if (event !== "precompact" && event !== "postcompact" && event !== "sessionstart") return null
  if (typeof paneId !== "string" || paneId === "" || paneId.length > 200) return null
  const text = (item: unknown, max: number): string | null | undefined => (item === undefined || item === null ? null : typeof item === "string" && item.length <= max ? item : undefined)
  const session = text(sessionId, 200)
  const kind = text(trigger, 50)
  const body = text(summary, MAX_TEXT)
  if (session === undefined || kind === undefined || body === undefined) return null
  return { event, paneId, sessionId: session, trigger: kind, summary: body }
}

// What the summary should be: the notebook, with where the space's decisions are and its newest entries. Under the cap.
export function compactInstructions(decisionsFile: string | null, decisionsText: string | null): string {
  const head = `Write the summary as a notebook so a fresh you can carry on, in markdown, under these headings: ${NOTEBOOK_HEADINGS}. ${NOTEBOOK_LIMIT_TEXT}`
  const file = decisionsFile === null ? "" : ` Check ${decisionsFile} and keep the decisions that still matter in the Decisions section.`
  const base = `${head}${file}`
  if (decisionsText === null) return base
  const room = MAX_COMPACT_INSTRUCTIONS - base.length - 2
  return room <= 0 ? base : `${base}\n\n${decisionsText.slice(0, room)}`
}

// What the compacted session is told. When the summary was just saved as the notebook it already holds it, so only a pointer.
export function compactContext(notebook: string | null, decisionsFile: string | null, summarySaved: boolean): string | null {
  const where = decisionsFile === null ? "" : ` The space's decisions are in ${decisionsFile}.`
  if (notebook === null || notebook.trim() === "") return where === "" ? null : `Your context was compacted.${where}`
  if (summarySaved) return `Your context was compacted and Got6 saved your summary as your notebook.${where}`
  return `Your context was compacted. Your saved notebook:\n\n${notebook.trim()}${where}`
}

export function compactedNoteText(name: string, trigger: string | null): string {
  return `${name} compacted its context${trigger === null ? "" : ` (${trigger})`}; the summary is saved as its notebook.`
}

interface CompactAgent {
  workspaceId: string
  paneId: string
  name: string
}

export interface CompactHookDeps {
  findAgent: (paneId: string) => CompactAgent | undefined
  notebooks: { read(agentId: string): Promise<string | null>; write(agentId: string, text: string): Promise<void> }
  // The notebook in a compaction summary (handover/handoverText.ts); null when empty.
  notebookFromReply: (text: string) => { text: string } | null
  decisionsFileOf: (agent: CompactAgent) => string | null
  decisionsText: (agent: CompactAgent) => string | null
  addNote: (source: { workspaceId: string; paneId: string; name: string }, text: string, shift?: boolean, leadAction?: boolean, handover?: NoteHandover) => Promise<void>
  // The agent's context tokens now; null when unknown.
  tokens?: (agent: CompactAgent) => number | null
}

export interface CompactHook {
  // The text for the hook to print; null when there is nothing to add.
  handle(body: CompactBody): Promise<string | null>
}

export function createCompactHook(deps: CompactHookDeps): CompactHook {
  // Panes whose summary was just saved as the notebook (until the next session start reads it).
  const saved = new Set<string>()
  // Context tokens at PreCompact: the reading that led to the compaction.
  const before = new Map<string, number | null>()
  // The reading the last compaction note gave. Readings come at turn ends, so a second compaction in the same turn
  // would repeat it; then the note gives no number.
  const lastGiven = new Map<string, number>()
  const fresh = (agent: CompactAgent): number | null => {
    const tokens = deps.tokens?.(agent) ?? null
    return tokens !== null && lastGiven.get(agent.paneId) === tokens ? null : tokens
  }
  return {
    async handle(body) {
      const agent = deps.findAgent(body.paneId)
      if (agent === undefined) return null
      const file = deps.decisionsFileOf(agent)
      if (body.event === "precompact") {
        before.set(agent.paneId, fresh(agent))
        return compactInstructions(file, deps.decisionsText(agent))
      }
      if (body.event === "postcompact") {
        const notebook = body.summary === null ? null : deps.notebookFromReply(body.summary)
        if (notebook === null) return null
        if (await deps.notebooks.write(agent.paneId, notebook.text).then(() => true, () => false)) {
          saved.add(agent.paneId)
          const tokens = before.has(agent.paneId) ? (before.get(agent.paneId) ?? null) : fresh(agent)
          before.delete(agent.paneId)
          if (tokens !== null) lastGiven.set(agent.paneId, tokens)
          await deps.addNote(agent, compactedNoteText(agent.name, body.trigger), false, false, { kind: "compact", tokens })
        }
        return null
      }
      const summarySaved = saved.delete(agent.paneId)
      return compactContext(await deps.notebooks.read(agent.paneId).catch(() => null), file, summarySaved)
    },
  }
}
