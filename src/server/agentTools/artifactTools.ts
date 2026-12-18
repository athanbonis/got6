import { isRecord } from "../../shared/guards.js"
import { ARTIFACT_TYPES, artifactTitle, checkArtifact, LIMITS, type Artifact, type DecisionArtifact } from "../../shared/artifactSchema.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { SHOW_ARTIFACT_TOOL } from "../engine/toolNames.js"
import type { ArtifactStore } from "./artifactStore.js"

// show_artifact: an agent (or the lead) sends JSON for a report, comparison, decision or plan; Got6 checks it, keeps it
// and draws it itself. A bad payload comes back with its exact errors, once; a second bad one for the same type gives up.
// A decision also puts a card on the owner's Decisions list, and its buttons answer that card. Agent-neutral.

export const ARTIFACTS_PER_AGENT = 30
export const ARTIFACT_WINDOW_MS = 60 * 60_000
// A failed attempt counts for this long; after it the agent starts afresh.
export const RETRY_WINDOW_MS = 10 * 60_000
export const MAX_ATTEMPTS = 2

// Failed attempts per agent and type, and sends per agent, in memory.
export interface ArtifactBook {
  // The attempt number this failure is (1, 2, ...).
  failed(paneId: string, type: string): number
  succeeded(paneId: string, type: string): void
  allowed(paneId: string): boolean
  sent(paneId: string): void
}

export function createArtifactBook(now: () => number = Date.now): ArtifactBook {
  const fails = new Map<string, { count: number; at: number }>()
  const sends = new Map<string, number[]>()
  const recent = (paneId: string): number[] => (sends.get(paneId) ?? []).filter((at) => now() - at < ARTIFACT_WINDOW_MS)
  return {
    failed(paneId, type) {
      for (const [old, entry] of fails) if (now() - entry.at >= RETRY_WINDOW_MS) fails.delete(old)
      const key = `${paneId}\n${type}`
      const known = fails.get(key)
      const count = known !== undefined && now() - known.at < RETRY_WINDOW_MS ? known.count + 1 : 1
      fails.set(key, { count, at: now() })
      return count
    },
    succeeded: (paneId, type) => void fails.delete(`${paneId}\n${type}`),
    allowed: (paneId) => recent(paneId).length < ARTIFACTS_PER_AGENT,
    sent: (paneId) => void sends.set(paneId, [...recent(paneId), now()]),
  }
}

export type RaisedCard = { ok: true; id: string } | { ok: false; error: string }

export interface ShowArtifactDeps {
  paneId: string
  role: "lead" | "agent"
  snapshot: () => EngineSnapshot | null
  store: ArtifactStore
  book: ArtifactBook
  // A decision's card on the owner's list (the ask_owner path); not given for the lead, which has decide.
  raiseCard?: (paneId: string, card: { title: string; options: string[]; why: string }) => Promise<RaisedCard>
  // The lead is paused or off: a refusal text, else null.
  blocked?: () => string | null
}

const refuse = (text: string): { text: string; isError: boolean } => ({ text, isError: true })

// The errors as the agent reads them: one per line, then what to do.
export function errorsText(errors: readonly string[], attempt: number): string {
  if (attempt >= MAX_ATTEMPTS) return `Could not draw it after ${attempt} tries:\n${errors.join("\n")}\nDon't send it again. Say it in your reply instead.`
  return `Not drawn. Fix these and send it again, once:\n${errors.join("\n")}`
}

const STR = { type: "string" }
const strings = { type: "array", items: STR }
const step = { type: "object", properties: { title: STR, detail: STR, status: { type: "string", enum: ["done", "doing", "blocked", "todo"] } } }
const tone = { type: "string", enum: ["ok", "warn", "needs", "idle"] }

// The shape goes here, not in the description: it costs the same tokens once, and the agent reads it as a schema.
export const SHOW_ARTIFACT_SCHEMA = {
  type: "object",
  properties: {
    type: { type: "string", enum: ["report", "compare", "decision", "plan"] },
    title: { ...STR, description: "report, compare, plan: a few words" },
    summary: { ...STR, description: `report, compare, plan: at most ${LIMITS.lede.words} words` },
    tags: { type: "array", items: { type: "object", properties: { t: STR, tone } }, description: "report" },
    callouts: { type: "array", items: { type: "object", properties: { tone, title: STR, text: STR } }, description: "report, up to 3" },
    stats: { type: "array", items: { type: "object", properties: { label: STR, value: STR, delta: STR, good: { type: "boolean" } } }, description: `report, up to ${LIMITS.stats}` },
    sections: { type: "array", items: { type: "object", properties: { title: STR, text: STR, bullets: strings } }, description: `report, up to ${LIMITS.sections}; bullets under ${LIMITS.bullet.words} words` },
    table: { type: "object", properties: { caption: STR, columns: strings, numeric: { type: "array", items: { type: "integer" } }, rows: { type: "array", items: { type: "array" } } }, description: `report; a cell is text or {pill, tone}; up to ${LIMITS.rows} rows` },
    options: {
      type: "array",
      items: { type: "object", properties: { name: STR, tag: STR, tone, pick: { type: "boolean" }, preview: STR, pros: strings, cons: strings, id: STR, label: STR, why: STR } },
      description: `compare (name, tag, tone, pick, preview, pros, cons) or decision (id, label, why); ${LIMITS.options.min} to ${LIMITS.options.max}`,
    },
    question: { ...STR, description: "decision" },
    context: { ...STR, description: "decision" },
    recommend: { ...STR, description: "decision: an option id" },
    waiting: { ...STR, description: "plan: what waits on the owner" },
    steps: { type: "array", items: step, description: `plan, up to ${LIMITS.stepsPerGroup}` },
    groups: { type: "array", items: { type: "object", properties: { title: STR, steps: { type: "array", items: step } } }, description: `plan, instead of steps; up to ${LIMITS.groups}, ${LIMITS.stepsPerGroup} steps each` },
  },
  required: ["type"],
} as const

export function artifactLine(id: string): string {
  return `artifact:${id}`
}

export function showArtifactTool(deps: ShowArtifactDeps): McpTool {
  return {
    name: SHOW_ARTIFACT_TOOL,
    description: "Shows the owner a drawn report, comparison, decision (buttons) or plan from JSON. Got6 checks it and returns exact errors to fix; one retry. Text only, no HTML. Put the returned artifact:ID line alone in your reply.",
    inputSchema: SHOW_ARTIFACT_SCHEMA,
    call: async (args) => {
      const blocked = deps.blocked?.() ?? null
      if (blocked !== null) return refuse(blocked)
      // Only the four types count apart; any other value shares one key, so a made-up type gets no fresh try.
      const type = isRecord(args) && typeof args.type === "string" && (ARTIFACT_TYPES as readonly string[]).includes(args.type) ? args.type : "?"
      const checked = checkArtifact(args)
      if (!checked.ok) return refuse(errorsText(checked.errors, deps.book.failed(deps.paneId, type)))
      const snapshot = deps.snapshot()
      const me = snapshot?.agents.find((candidate) => candidate.paneId === deps.paneId)
      if (!snapshot || !me) return refuse("Got6 can't see you right now. Try again in a minute.")
      if (!deps.book.allowed(me.paneId)) return refuse(`At most ${ARTIFACTS_PER_AGENT} artifacts per hour. Say it in your reply.`)
      let cardId: string | undefined
      if (checked.artifact.type === "decision") {
        if (deps.raiseCard === undefined) return refuse("A decision for the owner: use decide, not a decision artifact.")
        const raised = await raiseFor(deps.raiseCard, me.paneId, checked.artifact)
        if (!raised.ok) return refuse(raised.error)
        cardId = raised.id
      }
      let id: string
      try {
        id = (await deps.store.save({ spaceId: me.workspaceId, paneId: me.paneId, agent: deps.role === "lead" ? "lead" : me.name, at: Date.now(), artifact: checked.artifact as Artifact, ...(deps.role === "lead" ? { lead: true as const } : {}), ...(cardId === undefined ? {} : { cardId }) })).id
      } catch {
        // The card is already up: a retry would raise a second one.
        if (cardId !== undefined) return refuse("The decision is on the owner's Decisions list, but its page could not be kept. Don't send it again; the answer comes to you as a message.")
        return refuse("Could not keep it. Try again later.")
      }
      deps.book.succeeded(me.paneId, type)
      deps.book.sent(me.paneId)
      const extra = cardId === undefined ? "" : " Its buttons answer the card on the owner's Decisions list; the answer comes to you as a message. Carry on meanwhile, or end your turn."
      return { text: `Drawn: ${artifactTitle(checked.artifact)}. Put this line alone in your reply to show it: ${artifactLine(id)}.${extra}`, isError: false }
    },
  }
}

async function raiseFor(raise: NonNullable<ShowArtifactDeps["raiseCard"]>, paneId: string, decision: DecisionArtifact): Promise<RaisedCard> {
  return raise(paneId, { title: decision.question, options: decision.options.map((option) => option.label), why: decision.context ?? "" })
}
