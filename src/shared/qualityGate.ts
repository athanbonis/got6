import { isRecord } from "./guards.js"

// Quality gate: five slots a PR passes through. Checks the repo already has fill a slot first; Got6 fills only empty ones.
// Agent-neutral and pure.

// visual is Got6's own check that a UI change has screenshots; it blocks. Like slop, the repo never fills it and an agent is never asked.
// slop is Got6's own warn-only check of the diff; the repo never fills it and an agent is never asked for it.
export const GATE_SLOTS = ["tests", "security", "health", "review", "fresh", "slop", "visual"] as const
export type GateSlot = (typeof GATE_SLOTS)[number]

export const SLOT_LABEL: Record<GateSlot, string> = { tests: "Tests", security: "Security", health: "Code health", review: "Code review", fresh: "Fresh eyes vs ticket", slop: "AI slop", visual: "Screenshots" }

// company: use what the repo has, Got6 only fills an empty slot. got6: ignore it. both: run both.
export type SlotSetting = "company" | "got6" | "both"
export const SLOT_SETTINGS: readonly SlotSetting[] = ["company", "got6", "both"]
export type SlotSettings = Record<GateSlot, SlotSetting>

export const DEFAULT_SLOT_SETTINGS: SlotSettings = { tests: "company", security: "company", health: "company", review: "company", fresh: "company", slop: "company", visual: "company" }

export const isSlotSetting = (value: unknown): value is SlotSetting => typeof value === "string" && SLOT_SETTINGS.some((entry) => entry === value)
export const isGateSlot = (value: unknown): value is GateSlot => typeof value === "string" && GATE_SLOTS.some((entry) => entry === value)

// Unknown or bad entries fall back to company first.
export function parseSlotSettings(value: unknown): SlotSettings {
  const next = { ...DEFAULT_SLOT_SETTINGS }
  if (!isRecord(value)) return next
  for (const slot of GATE_SLOTS) {
    const entry = value[slot]
    if (isSlotSetting(entry)) next[slot] = entry
  }
  return next
}

// Where a result comes from.
// A hook is the repo's own git hook: it runs on its own, so Got6 never runs it and never reads a result from it.
export type SlotSource = { kind: "ci"; name: string } | { kind: "skill"; name: string; command: string } | { kind: "hook"; name: string } | { kind: "got6" }

export function sourceLabel(source: SlotSource): string {
  if (source.kind === "ci") return `CI · ${source.name}`
  if (source.kind === "skill") return `your ${source.name} skill`
  if (source.kind === "hook") return `your ${source.name} hook`
  return "Got6"
}

export interface Found {
  slot: GateSlot
  source: SlotSource
}

export type PrSize = "small" | "big"
// Big when over about this many changed lines.
export const BIG_LINES = 200
const RISKY = /(^|[/\\._-])(auth|authn|authz|login|password|passwd|secret|secrets|token|tokens|session|payment|payments|billing|invoice|invoices|money|checkout|migration|migrations)([/\\._-]|$)/i

export interface SizedFile {
  path: string
  added: number | null
  removed: number | null
}

export interface SizeReading {
  size: PrSize
  files: number
  lines: number
  // Why it is big; null when small.
  why: string | null
}

// Big if over about 200 changed lines or it touches auth, money or migrations; otherwise small.
export function prSize(files: readonly SizedFile[]): SizeReading {
  const lines = files.reduce((sum, file) => sum + (file.added ?? 0) + (file.removed ?? 0), 0)
  const risky = files.find((file) => RISKY.test(file.path))
  if (lines > BIG_LINES) return { size: "big", files: files.length, lines, why: `${lines} changed lines` }
  if (risky) return { size: "big", files: files.length, lines, why: `touches ${risky.path}` }
  return { size: "small", files: files.length, lines, why: null }
}

// Slots a small PR gets only from the repo's own CI: these cost an agent's tokens.
const FULL_ONLY: readonly GateSlot[] = ["security", "review", "fresh"]

export interface SlotPlan {
  slot: GateSlot
  // Checks the repo has for it, in order.
  company: SlotSource[]
  // CI results are only read.
  read: SlotSource[]
  // Asked of the agent, behind the owner's action: the repo's skills and Got6's own check.
  ask: SlotSource[]
  // Got6 fills the slot itself (an agent check).
  got6: boolean
  // Why nothing is asked now (a small PR); CI is still read.
  skipped: string | null
}

export function planGate(input: { size: PrSize; found: readonly Found[]; settings: SlotSettings }): SlotPlan[] {
  return GATE_SLOTS.map((slot) => {
    const setting = input.settings[slot]
    const company = setting === "got6" ? [] : input.found.filter((entry) => entry.slot === slot).map((entry) => entry.source)
    const got6 = setting === "got6" || setting === "both" || company.length === 0
    const read = company.filter((source) => source.kind === "ci")
    // Code health by Got6 is the code-health extension, read for free; never an agent's tokens.
    const own: SlotSource[] = got6 && slot !== "health" && slot !== "slop" && slot !== "visual" ? [{ kind: "got6" }] : []
    const runnable: SlotSource[] = [...company.filter((source) => source.kind === "skill"), ...own]
    const light = input.size === "small" && FULL_ONLY.includes(slot)
    return { slot, company, read, ask: light ? [] : runnable, got6, skipped: light && runnable.length > 0 ? "Small PR: full gate only." : null }
  })
}

export const INTERRUPTED = "Interrupted. Run again."
export const isInterrupted = (result: { state: string; summary: string }): boolean => result.state === "skipped" && result.summary === INTERRUPTED

export type ResultState = "pass" | "warn" | "fail" | "running" | "skipped"
export const RESULT_STATES: readonly ResultState[] = ["pass", "warn", "fail", "running", "skipped"]

export interface SlotResult {
  slot: GateSlot
  state: ResultState
  // One short line: "212 pass, 4 new".
  summary: string
  source: SlotSource
  // Security only: a High or Critical finding.
  severe?: boolean
}

export interface Verdict {
  ready: boolean
  // Slots that block "Open PR" until the owner overrides.
  blocked: GateSlot[]
  warnings: number
  running: number
  // Checks cut off by a restart; they need to be run again.
  interrupted: number
  label: string
}

// Failed tests, High or Critical security findings and a UI change without screenshots block; everything else only warns.
export function gateVerdict(results: readonly SlotResult[]): Verdict {
  const blocked = results.filter((result) => (result.slot === "tests" && result.state === "fail") || (result.slot === "security" && result.severe === true) || (result.slot === "visual" && result.state === "fail")).map((result) => result.slot)
  const warnings = results.filter((result) => (result.state === "warn" || result.state === "fail") && !blocked.includes(result.slot)).length
  const running = results.filter((result) => result.state === "running").length
  const interrupted = results.filter(isInterrupted).length
  const names = blocked.map((slot) => SLOT_LABEL[slot].toLowerCase()).join(" and ")
  const label = blocked.length > 0 ? `Not ready: ${names} failed` : interrupted > 0 ? "Interrupted: run the checks again" : running > 0 ? "Still checking" : warnings > 0 ? `Ready, with ${warnings} warning${warnings === 1 ? "" : "s"}` : "Ready"
  return { ready: blocked.length === 0 && running === 0 && interrupted === 0, blocked, warnings, running, interrupted, label }
}

// Rough token cost of the checks an agent is asked for; shown as an estimate, never a cap.
const TOKENS: Record<GateSlot, number> = { tests: 4_000, security: 15_000, health: 0, review: 20_000, fresh: 10_000, slop: 0, visual: 0 }

export function estimateTokens(plans: readonly SlotPlan[]): number {
  return plans.reduce((sum, plan) => sum + TOKENS[plan.slot] * plan.ask.length, 0)
}

export function tokensText(tokens: number): string {
  if (tokens <= 0) return "No agent tokens"
  return `About ${Math.round(tokens / 1000)}k tokens`
}
