import type { PanelsView } from "./extensions.js"
import { isRecord } from "./guards.js"
import type { ChangeStatus } from "./changes.js"
import type { PanelChip } from "./panelFields.js"
import { gateVerdict, SLOT_LABEL, sourceLabel, tokensText, estimateTokens, type GateSlot, type SizeReading, type SlotPlan, type SlotResult, type Verdict, type ResultState } from "./qualityGate.js"

// The code-health badge, the PR card and the lead's summary line. Pure; agent-neutral.

export interface Health {
  // null for a branch with only new files.
  base: number | null
  head: number
}

const ARROW = /^\s*(\d+(?:\.\d+)?)\s*(?:→|->)\s*(\d+(?:\.\d+)?)\s*$/
const FRESH = /^\s*new files\s+(\d+(?:\.\d+)?)\s*$/

// The code-health extension's "Health" chip text: "8.4 → 8.1" or "new files 8.0". Anything else is not scored.
export function parseHealthText(text: string): Health | null {
  const arrow = ARROW.exec(text)
  if (arrow) return { base: Number(arrow[1]), head: Number(arrow[2]) }
  const fresh = FRESH.exec(text)
  return fresh ? { base: null, head: Number(fresh[1]) } : null
}

const tenth = (value: number): number => Math.round(value * 10) / 10

export interface HealthBadge {
  text: string
  // Only a drop is loud; flat or better stays muted.
  loud: boolean
}

export function healthBadge(health: Health): HealthBadge {
  const head = tenth(health.head)
  if (health.base === null) return { text: `new ${head.toFixed(1)}`, loud: head < 7 }
  const base = tenth(health.base)
  const drop = head < base
  return { text: `${base.toFixed(1)} → ${head.toFixed(1)}${drop ? " ⚠" : ""}`, loud: drop }
}

// A branch's health from the code-health panel; null when the extension is off, has no item for it or did not score it.
export function healthOfBranch(view: PanelsView | null, branch: string | null): Health | null {
  if (view === null || branch === null) return null
  for (const panel of view.panels) {
    if (panel.extension !== "code-health" || !panel.view.ok) continue
    const item = panel.view.items.find((entry) => entry.title === branch)
    const chip = item?.chips.find((entry) => entry.label === "Health")
    return chip === undefined ? null : parseHealthText(chip.text)
  }
  return null
}

const MAX_LABEL = 20
const MAX_TEXT = 40
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

const TONE: Record<ResultState, PanelChip["tone"]> = { pass: "ok", warn: "warn", fail: "bad", running: "info", skipped: "muted" }

// The decision card's evidence chips: Health, then each slot that has a result.
export function gateChips(health: Health | null, results: readonly SlotResult[]): PanelChip[] {
  const chips: PanelChip[] = []
  if (health !== null) {
    const badge = healthBadge(health)
    chips.push({ label: "Health", text: badge.text, tone: badge.loud ? "warn" : "ok" })
  }
  for (const result of results) {
    if (result.slot === "health" || result.state === "skipped") continue
    chips.push({ label: clip(SLOT_LABEL[result.slot].split(" ")[0] ?? result.slot, MAX_LABEL), text: clip(result.summary, MAX_TEXT), tone: TONE[result.state] })
  }
  return chips.slice(0, 6)
}

export interface DiagramFile {
  name: string
  status: ChangeStatus
}

export interface DiagramGroup {
  name: string
  files: DiagramFile[]
  // Files left out of the drawing.
  more: number
}

const MAX_GROUPS = 6
const MAX_FILES = 4

// Drawn from the diff alone: changed files grouped by their top folder, new ones marked.
export function diagramOf(files: readonly { path: string; status: ChangeStatus }[]): DiagramGroup[] {
  const groups = new Map<string, { path: string; status: ChangeStatus }[]>()
  for (const file of files) {
    const parts = file.path.split("/")
    const key = parts.length > 1 ? (parts[0] ?? "") : "(root)"
    groups.set(key, [...(groups.get(key) ?? []), file])
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, MAX_GROUPS)
    .map(([name, list]) => ({ name, files: list.slice(0, MAX_FILES).map((file) => ({ name: file.path.split("/").pop() ?? file.path, status: file.status })), more: Math.max(0, list.length - MAX_FILES) }))
}

export interface SlotLine {
  slot: GateSlot
  label: string
  state: ResultState | "none"
  summary: string
  // "Code review · your pre-pr skill"; "" when nothing ran.
  source: string
}

// One line per slot: the result when there is one, else why there is none.
export function slotLines(plans: readonly SlotPlan[], results: readonly SlotResult[]): SlotLine[] {
  return plans.flatMap((plan) => {
    const label = SLOT_LABEL[plan.slot]
    const mine = results.filter((entry) => entry.slot === plan.slot)
    if (mine.length > 0) return mine.map((result): SlotLine => ({ slot: plan.slot, label, state: result.state, summary: result.summary, source: sourceLabel(result.source) }))
    if (plan.skipped !== null) return [{ slot: plan.slot, label, state: "skipped" as const, summary: plan.skipped, source: "" }]
    const first = plan.read[0] ?? plan.ask[0]
    const hook = plan.company.find((source) => source.kind === "hook")
    if (first === undefined && hook !== undefined) return [{ slot: plan.slot, label, state: "none" as const, summary: "Runs in your repo; not read.", source: sourceLabel(hook) }]
    return [{ slot: plan.slot, label, state: "none" as const, summary: first === undefined ? "Not checked." : `Waiting for ${sourceLabel(first)}.`, source: first === undefined ? "" : sourceLabel(first) }]
  })
}

export type OpenPrState = "ready" | "override" | "wait"

export interface PrCardView {
  size: SizeReading
  lines: SlotLine[]
  verdict: Verdict
  tokens: string
  health: Health | null
  diagram: DiagramGroup[]
  assumptions: string[]
  // Open PR is offered as is, only with the owner's override, or not yet (checks still running).
  openPr: OpenPrState
}

export function buildPrCard(input: { size: SizeReading; plans: readonly SlotPlan[]; results: readonly SlotResult[]; health: Health | null; files: readonly { path: string; status: ChangeStatus }[]; assumptions: readonly string[] }): PrCardView {
  const verdict = gateVerdict(input.results)
  return {
    size: input.size,
    lines: slotLines(input.plans, input.results),
    verdict,
    tokens: tokensText(estimateTokens(input.plans)),
    health: input.health,
    diagram: diagramOf(input.files),
    assumptions: [...input.assumptions],
    openPr: verdict.blocked.length > 0 ? "override" : verdict.running > 0 || verdict.interrupted > 0 ? "wait" : "ready",
  }
}

export interface CardBrief {
  agent: string
  verdict: Verdict | null
  health: Health | null
}

export interface LeadSummary {
  text: string
  // One line per agent: "invoice-retry 8.4 → 8.1 ⚠".
  detail: string
  // A health drop or a blocked PR.
  loud: boolean
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

export function leadSummary(cards: readonly CardBrief[]): LeadSummary | null {
  if (cards.length === 0) return null
  const ready = cards.filter((card) => card.verdict?.ready === true).length
  const drops = cards.filter((card) => card.health !== null && healthBadge(card.health).loud).length
  const blocked = cards.filter((card) => (card.verdict?.blocked.length ?? 0) > 0).length
  const open = cards.length - ready - blocked
  const parts = [`${plural(ready, "PR", "PRs")} ready`]
  if (blocked > 0) parts.push(`${blocked} blocked`)
  const head = drops > 0 ? `${parts.join(", ")}, ${plural(drops, "has a health drop", "have a health drop")}` : parts.join(", ")
  const detail = cards
    .map((card) => {
      const note = card.health === null ? "not scored" : healthBadge(card.health).text
      return card.verdict !== null && card.verdict.running === 0 && card.verdict.interrupted === 0 ? `${card.agent} ${note}` : `${card.agent} ${note} (still in the gate)`
    })
    .join(" · ")
  return { text: open > 0 && ready + blocked === 0 ? `${plural(open, "PR", "PRs")} still in the gate` : head, detail, loud: drops > 0 || blocked > 0 }
}

// What GET /api/agents/:paneId/gate sends the page.
export interface GateViewData {
  sha: string
  branch: string | null
  card: PrCardView
  // Slots an agent would still be asked for.
  pending: GateSlot[]
}

export function isGateViewData(value: unknown): value is GateViewData {
  if (!isRecord(value) || typeof value.sha !== "string" || !Array.isArray(value.pending) || !isRecord(value.card)) return false
  const card = value.card
  return Array.isArray(card.lines) && Array.isArray(card.diagram) && Array.isArray(card.assumptions) && isRecord(card.verdict) && isRecord(card.size) && typeof card.tokens === "string" && typeof card.openPr === "string"
}


// The one line the lead gets when a gate finishes: "Checks for fix-dates: 4 passed, 1 warning (slop), 0 blocking."
export function gateDoneLine(branch: string | null, results: readonly SlotResult[]): string {
  const blocked = gateVerdict(results).blocked
  const passed = results.filter((result) => result.state === "pass").length
  const warned = [...new Set(results.filter((result) => (result.state === "warn" || result.state === "fail") && !blocked.includes(result.slot)).map((result) => result.slot))]
  const warnText = `${plural(warned.length, "warning", "warnings")}${warned.length > 0 ? ` (${warned.join(", ")})` : ""}`
  const blockText = `${blocked.length} blocking${blocked.length > 0 ? ` (${blocked.join(", ")})` : ""}`
  return `Checks for ${branch ?? "this branch"}: ${passed} passed, ${warnText}, ${blockText}.`
}
