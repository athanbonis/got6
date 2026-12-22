// Research first: a capped step that looks at how others solved a task and writes short notes before the builder starts.
// Pure rules shared by the server (lead/leadResearch.ts) and the page. Agent-neutral: models are ids a kind names.

import { estimateUsd, priceOfAlias, type Price } from "./prices.js"

// model: a model id the research agent's kind names; null runs it on the builder's own model.
export interface ResearchBudget {
  usd: number
  minutes: number
  model: string | null
}

// What a preset does about research: off; the lead offers it for new features; on for new features.
export type ResearchMode = "off" | "suggest" | "on"
export interface ResearchSetting {
  mode: ResearchMode
  budget: ResearchBudget
}

// The model is filled from the kind's own research default (engine adapters, researchModels).
export const DEFAULT_BUDGET: ResearchBudget = { usd: 1, minutes: 10, model: null }
export const USD_CHOICES = [0.5, 1, 2, 5] as const
export const MINUTE_CHOICES = [5, 10, 20] as const
// What "$1 more" adds.
export const MORE_USD = 1
const MAX_USD = 50
const MAX_MINUTES = 120

// Built-in presets: Thrifty never offers it (spend less), Standard offers it for new features, Deep runs it for them.
// An own preset is off unless it says otherwise. own: what the owner set for this preset. The owner can always turn it
// on per task.
export function presetResearch(presetId: string, own: ResearchSetting | undefined, budget: ResearchBudget): ResearchSetting {
  if (own !== undefined) return researchModes(presetId).includes(own.mode) ? own : { ...own, mode: "off" }
  if (presetId === "standard") return { mode: "suggest", budget }
  if (presetId === "deep") return { mode: "on", budget: { usd: 2, minutes: 20, model: budget.model } }
  return { mode: "off", budget }
}

// What a preset's row can be set to: Thrifty never suggests.
export function researchModes(presetId: string): readonly ResearchMode[] {
  return presetId === "thrifty" ? ["off", "on"] : ["off", "suggest", "on"]
}

export type ResearchDecision = { kind: "run"; budget: ResearchBudget; by: "owner" | "preset" } | { kind: "ask"; budget: ResearchBudget } | { kind: "none" }

// armed: the owner's switch for the next task. newFeature: the lead says the task adds a feature (not a fix or a chore).
export function decideResearch(input: { armed: ResearchBudget | null; setting: ResearchSetting; newFeature: boolean }): ResearchDecision {
  if (input.armed !== null) return { kind: "run", budget: input.armed, by: "owner" }
  if (!input.newFeature) return { kind: "none" }
  if (input.setting.mode === "on") return { kind: "run", budget: input.setting.budget, by: "preset" }
  if (input.setting.mode === "suggest") return { kind: "ask", budget: input.setting.budget }
  return { kind: "none" }
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)

export function parseBudget(raw: unknown): ResearchBudget | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null
  const found = raw as Record<string, unknown>
  const model = found.model === null || found.model === undefined ? null : typeof found.model === "string" && /^[\w.:/[\]@-]{1,80}$/.test(found.model) ? found.model : undefined
  if (!isNumber(found.usd) || found.usd <= 0 || found.usd > MAX_USD) return null
  if (!isNumber(found.minutes) || found.minutes < 1 || found.minutes > MAX_MINUTES || !Number.isInteger(found.minutes)) return null
  if (model === undefined) return null
  return { usd: Math.round(found.usd * 100) / 100, minutes: found.minutes, model }
}

export function parseSetting(raw: unknown): ResearchSetting | undefined {
  if (typeof raw !== "object" || raw === null) return undefined
  const found = raw as Record<string, unknown>
  const budget = parseBudget(found.budget)
  return (found.mode === "off" || found.mode === "suggest" || found.mode === "on") && budget !== null ? { mode: found.mode, budget } : undefined
}

// Fresh tokens (input plus output) a dollar buys on this model: most of a research turn is reading, so input weighs 4 to 1.
export function tokensPerUsd(price: Price | null): number | null {
  if (price === null) return null
  return 1_000_000 / ((price.input * 4 + price.output) / 5)
}

// "300k", "1.2M"
export function tokenText(tokens: number): string {
  if (tokens >= 1_000_000) return `${(Math.round(tokens / 100_000) / 10).toString()}M`
  if (tokens >= 10_000) return `${Math.round(tokens / 10_000) * 10}k`
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`
  return String(Math.round(tokens))
}

const usdText = (usd: number): string => `$${usd.toFixed(2)}`

// The cap as the owner reads it: dollars on an API key, tokens of the plan on a login (a dollar's worth, at list price).
export function capText(usd: number, model: string | null, login: boolean): string {
  const rate = login ? tokensPerUsd(priceOfAlias(model)) : null
  return rate === null ? usdText(usd) : `${tokenText(usd * rate)} tokens`
}

// "≤ $1.00 · 10 min · Sonnet 5.6"
export function budgetText(budget: ResearchBudget, modelLabel: string, login: boolean): string {
  return `≤ ${capText(budget.usd, budget.model, login)} · ${budget.minutes} min · ${modelLabel}`
}

// "$0.42 of $1.00", "126k of 300k tokens"
export function spendText(spent: { usd: number; tokens: number }, capUsd: number, model: string | null, login: boolean): string {
  const rate = login ? tokensPerUsd(priceOfAlias(model)) : null
  if (rate === null) return `${usdText(spent.usd)} of ${usdText(capUsd)}`
  return `${tokenText(spent.tokens)} of ${tokenText(capUsd * rate)} tokens`
}

// The run's spend: what finished turns reported, plus an estimate for the turn running now.
export interface Spend {
  usd: number
  tokens: number
}

export const NO_SPEND: Spend = { usd: 0, tokens: 0 }

// One model call seen while a turn runs: the context grew from before to now. The context already there is read from
// cache; the growth is written to it and was mostly output a step before. An estimate; the turn's end replaces it.
export function liveStep(spent: Spend, before: number, now: number, price: Price | null): Spend {
  const grown = Math.max(0, now - before)
  const tokens = spent.tokens + grown
  if (price === null) return { usd: spent.usd, tokens }
  const usd = estimateUsd(price, { input: 0, output: Math.round(grown / 2), cacheRead: before, cacheWrite: Math.round(grown / 2) }, "5m")
  return { usd: spent.usd + usd, tokens }
}

// A turn ended: what it reported replaces the estimate of that turn. costUsd null: dollars from the price, else the estimate.
export function settleTurn(settled: Spend, estimate: Spend, reported: { costUsd: number | null; tokens: number | null }, price: Price | null): Spend {
  const tokens = reported.tokens ?? estimate.tokens
  const usd = reported.costUsd ?? (price === null || reported.tokens === null ? estimate.usd : Math.max(estimate.usd, (reported.tokens * price.input) / 1_000_000))
  return { usd: settled.usd + usd, tokens: settled.tokens + tokens }
}

// Over its cap: dollars on an API key; on a login the same dollars as tokens, when the model has a price.
export function capReached(spent: Spend, capUsd: number, model: string | null, login: boolean, startedAt: number, minutes: number, now: number): "cap" | "time" | null {
  const rate = login ? tokensPerUsd(priceOfAlias(model)) : null
  if (rate !== null ? spent.tokens >= capUsd * rate : spent.usd >= capUsd) return "cap"
  if (now - startedAt >= minutes * 60_000) return "time"
  return null
}

// "saved carts" → "saved-carts"; the notes file is research/<slug>.md in the research agent's folder.
export function topicSlug(topic: string): string {
  return (
    topic
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/, "") || "notes"
  )
}

export const notesFile = (topic: string): string => `research/${topicSlug(topic)}.md`

// A topic from the task when the lead gave none: its first few words.
export function topicOf(task: string): string {
  const words = task.replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).filter((word) => word.length > 0)
  return words.slice(0, 4).join(" ").toLowerCase() || "task"
}

export function researchPrompt(task: string, topic: string, budget: ResearchBudget, capLine: string): string {
  return [
    `Research first, before anyone builds. Topic: ${topic}.`,
    `The task another agent will build:\n${task}`,
    `Look at how other teams and well-known open projects solved this (web search, docs, public code). Don't write any code or change anything but the notes file.`,
    `Write short notes to ${notesFile(topic)} (create the folder): what others do, what to copy, what to avoid, and the sources as links. Update the file after each source you read, so it is useful even if you are stopped.`,
    `You have about ${capLine} and ${budget.minutes} minutes. At the cap Got6 stops you and the builder starts from what the file holds then. End with one line saying the notes are written.`,
  ].join("\n\n")
}

// Notes sent inline are cut here; the builder can read the whole file at its path.
export const MAX_NOTES_INLINE = 12_000

// The builder's first message: its task, then the notes (or why there are none).
export function builderTask(task: string, notes: { path: string; text: string | null; partial: boolean } | null): string {
  if (notes === null || notes.text === null || notes.text.trim() === "") return `${task}\n\nA research step ran first but left no notes; go ahead without them.`
  const text = notes.text.length > MAX_NOTES_INLINE ? `${notes.text.slice(0, MAX_NOTES_INLINE)}\n…(cut; the whole file is at the path above)` : notes.text
  const head = notes.partial ? "Research notes, partial (the research step hit its cap)" : "Research notes"
  return `${task}\n\nRead these first. ${head}, from ${notes.path}:\n\n${text.trim()}`
}

// The first message of a research agent that takes over from one that is gone ("$1 more"): the notes go on.
export function resumeResearchPrompt(task: string, topic: string, budget: ResearchBudget, capLine: string, notes: string | null): string {
  const file = notesFile(topic)
  const before = notes === null || notes.trim() === "" ? `No notes were kept from the earlier research; write them to ${file} (create the folder).` : `An earlier research agent wrote the notes below. Read them, put them in ${file} in your folder (create it, or keep the file if it is already there) and extend it.\n\n${notes.trim()}`
  return [
    `Go on with the research for a task another agent is building. Topic: ${topic}.`,
    `The task:\n${task}`,
    before,
    `Look for more sources (web search, docs, public code). Don't write any code or change anything but the notes file. Update it after each source you read.`,
    `You have about ${capLine} and ${budget.minutes} minutes. The builder already started and is told when you end. End with one line saying the notes are written.`,
  ].join("\n\n")
}

export const notesUpdatedTask = (path: string): string => `The research notes were updated with more sources: ${path}. Read the new parts and adjust if they change your plan.`

// Run phases: asked (the lead's one-tap card), researching, done, capped (stopped at the cap or the time),
// building (the builder started), skipped (Build now), failed.
export type ResearchPhase = "asked" | "researching" | "building" | "skipped" | "failed"
export type ResearchEnd = "done" | "cap" | "time" | "stopped" | null

// What the page gets for one run.
export interface ResearchView {
  id: string
  topic: string
  space: string
  builder: string
  phase: ResearchPhase
  end: ResearchEnd
  budget: ResearchBudget
  modelLabel: string
  login: boolean
  spent: Spend
  // Epoch ms.
  at: number
  startedAt: number | null
  endedAt: number | null
  // The notes file's full path once known.
  notes: string | null
  // A "$1 more" is running.
  more: boolean
  error: string | null
}

export interface ResearchModelChoice {
  id: string | null
  label: string
}

export interface ResearchState {
  runs: ResearchView[]
  // The owner's switch for the next task; null when off.
  armed: ResearchBudget | null
  // The owner's default cap.
  budget: ResearchBudget
  models: ResearchModelChoice[]
  login: boolean
  // What each preset does about research, by preset id.
  presets: Record<string, ResearchSetting>
  // A Lead only device: no file paths, no preset settings, and the default cap stays as it is.
  limited?: boolean
}

// "On for new features · ≤ $2.00 · 20 min"
export function settingText(setting: ResearchSetting, modelLabel: string, login: boolean): string {
  if (setting.mode === "off") return "Off · you can turn it on per task"
  const what = setting.mode === "on" ? "On for new features" : "Lead suggests for new features"
  return `${what} · ≤ ${capText(setting.budget.usd, setting.budget.model, login)} · ${setting.budget.minutes} min · ${modelLabel}`
}
