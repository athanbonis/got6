import { cantYetLine, heldLeadLine, summarizePicks, type AgentChoice } from "../../src/shared/agentChoices.js"
import type { InstallTool } from "../../src/shared/install.js"
import { sameWay, type LeadEngine, type LeadWay } from "./setupAgentsData.js"
import { FIELD_PROBLEM, FOOT, LOGIN_UNKNOWN, STATUS } from "./setupAgentsText.js"
import type { MarkId } from "./toolMarks.js"

// Setup's "Which agents do you use?" as plain data: ticks, what a row says, whether the owner can go on, and the lead.
// Every agent is an equal; what one can do comes from the server's facts.

// Where a choice's mark or installer goes by another name than the choice.
const MARKS: Readonly<Record<string, MarkId>> = { antigravity: "agy", claude: "claude", codex: "codex", grok: "grok" }
const PROVIDER_MARKS: Readonly<Record<string, MarkId>> = { openrouter: "openrouter", "anthropic-compatible": "custom", local: "custom" }
const TOOLS: Readonly<Record<string, InstallTool>> = { antigravity: "agy", claude: "claude", codex: "codex" }

export const markOf = (choice: Pick<AgentChoice, "id" | "provider">): MarkId | null => (choice.provider === null ? (MARKS[choice.id] ?? null) : (PROVIDER_MARKS[choice.provider.type] ?? null))

// The program a choice runs on: its own, or for a provider the agent kind that runs it. Null while that is not known.
export function programOf(choice: AgentChoice, engine: LeadEngine | null): string | null {
  return choice.kind === "agent" ? choice.id : (engine?.rows.find((row) => row.provider === choice.id)?.kind ?? null)
}

// What Setup can install for it; null when it only shows a command or a link.
export function toolOf(choice: AgentChoice, engine: LeadEngine | null): InstallTool | null {
  const program = programOf(choice, engine)
  return program === null ? null : (TOOLS[program] ?? null)
}

// The choices to look at again after something happened to one program.
export const idsOn = (tool: InstallTool, choices: readonly AgentChoice[], engine: LeadEngine | null): string[] => choices.filter((choice) => toolOf(choice, engine) === tool).map((choice) => choice.id)

// What is ticked before the owner touches anything: the saved picks, else every agent known to work and be signed in.
// Never an API provider (it costs per use), and never on a guess about a sign-in.
export function startTicks(choices: readonly AgentChoice[], saved: readonly string[]): string[] {
  const ticked = saved.length > 0 ? choices.filter((choice) => saved.includes(choice.id)) : choices.filter((choice) => choice.kind === "agent" && choice.state === "ready" && choice.login === true)
  return ticked.map((choice) => choice.id)
}

// The picks now, in the list's order. A tick the owner changed always wins.
export const picksNow = (choices: readonly AgentChoice[], start: readonly string[], changed: ReadonlyMap<string, boolean>): string[] => choices.filter((choice) => changed.get(choice.id) ?? start.includes(choice.id)).map((choice) => choice.id)

export interface RowStatus {
  text: string
  ok: boolean
}

// program: the name of the program a provider runs through.
export function statusOf(choice: AgentChoice, program: string | null): RowStatus {
  const no = (text: string): RowStatus => ({ text, ok: false })
  if (choice.state === "ready") return { text: choice.kind === "agent" && choice.login === null ? STATUS.installed : STATUS.ready, ok: true }
  if (choice.state === "missing") return no(choice.kind === "provider" && program !== null ? STATUS.needsProgram(program) : STATUS.missing)
  if (choice.state === "sign-in") return no(STATUS.signIn)
  if (choice.state === "no-answer") return no(STATUS.noAnswer)
  if (choice.state === "failed") return no(STATUS.failed)
  if (choice.provider === null || (choice.provider.keyEnv === "" && !choice.provider.keySet && choice.provider.type !== "local")) return no(STATUS.needsKey)
  if (choice.provider.needsModel) return no(STATUS.needsModel)
  return no(choice.provider.keyPresent || choice.provider.keySet || choice.provider.keyEnv === "" ? STATUS.needsAddress : STATUS.keyNotSet)
}

// The plain lines under a picked agent: a sign-in that can't be told, and what it can't do yet, also as the lead.
export function agentLines(choice: AgentChoice): string[] {
  const cant = cantYetLine(choice.limits)
  const login = choice.kind === "agent" && choice.state === "ready" && choice.login === null ? [[LOGIN_UNKNOWN, choice.fix].filter((part) => part !== null).join(" ")] : []
  return [...login, ...[cant, heldLeadLine(choice.limits)].filter((line) => line !== null)]
}

export interface ProviderFields {
  keyEnv: string
  baseUrl: string
}

// The boxes a provider has, in the order they show. Only an address of its own has an address box; a key pasted in Settings, or a
// local server, needs no variable name.
export function fieldNames(provider: Pick<NonNullable<AgentChoice["provider"]>, "type" | "keySet"> | null): (keyof ProviderFields)[] {
  const address = provider?.type === "anthropic-compatible" || provider?.type === "local"
  const key = provider?.keySet !== true && provider?.type !== "local"
  return [...(address ? (["baseUrl"] as const) : []), ...(key ? (["keyEnv"] as const) : [])]
}

// A key pasted where its variable's name belongs. Caught here, so it is never sent or kept.
function looksLikeKey(name: string): boolean {
  return !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) || (name.length >= 20 && /\d/.test(name) && (!name.includes("_") || /[a-z]/.test(name)))
}

// What is wrong with a box the owner typed in, checked before anything is sent. clear: it may hold a key, so it must go.
export function fieldProblem(field: keyof ProviderFields, value: string): { text: string; clear: boolean } | null {
  const typed = value.trim()
  if (typed === "") return { text: FIELD_PROBLEM.empty, clear: false }
  if (field === "keyEnv") return looksLikeKey(typed) ? { text: FIELD_PROBLEM.key, clear: true } : null
  if (/[?#@]/.test(typed)) return { text: FIELD_PROBLEM.address, clear: true }
  // No scheme: a forgotten https:// stays in the box, anything that is no address at all goes.
  return /^https?:\/\//i.test(typed) ? null : { text: FIELD_PROBLEM.scheme, clear: !/^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)+)(:\d+)?(\/\S*)?$/i.test(typed) }
}

// Only the boxes that differ from what is saved, so the rest of the provider's settings stay.
export function changedFields(saved: ProviderFields, typed: Partial<ProviderFields>): Partial<ProviderFields> {
  const changed: Partial<ProviderFields> = {}
  if (typed.keyEnv !== undefined && typed.keyEnv.trim() !== saved.keyEnv) changed.keyEnv = typed.keyEnv.trim()
  if (typed.baseUrl !== undefined && typed.baseUrl.trim() !== saved.baseUrl) changed.baseUrl = typed.baseUrl.trim()
  return changed
}

// The boxes to save with the main button, or the box that stops it. An emptied box is left as it was saved.
export function pendingFields(saved: ProviderFields, typed: Partial<ProviderFields>): { changed: Partial<ProviderFields> } | { field: keyof ProviderFields } {
  const changed = changedFields(saved, typed)
  if (changed.keyEnv === "") delete changed.keyEnv
  if (changed.baseUrl === "") delete changed.baseUrl
  if (changed.keyEnv !== undefined && fieldProblem("keyEnv", changed.keyEnv) !== null) return { field: "keyEnv" }
  if (changed.baseUrl !== undefined && fieldProblem("baseUrl", changed.baseUrl) !== null) return { field: "baseUrl" }
  return { changed }
}

export interface LeadOption extends LeadWay {
  label: string
}

export interface LeadPlan {
  options: LeadOption[]
  selected: LeadOption | null
  // The main button has to save it.
  save: boolean
  // It is the owner's saved choice. broken: that one can't start now.
  saved: boolean
  broken: boolean
}

const NO_LEAD: LeadPlan = { options: [], selected: null, save: false, saved: false, broken: false }

interface LeadInput {
  choices: readonly AgentChoice[]
  picks: readonly string[]
  engine: LeadEngine | null
  // What the owner pressed here.
  chosen: LeadWay | null
}

function nameOf(way: LeadWay, choices: readonly AgentChoice[], engine: LeadEngine): string {
  const id = way.provider ?? way.kind
  return choices.find((choice) => choice.id === id)?.label ?? engine.rows.find((row) => sameWay(row, way))?.label ?? id
}

// Who can run the lead, from the picks that work, and what it will run on: the owner's press, then their saved choice,
// then what automatic would run, then a pick on its own login. An API provider only when nothing else can.
export function leadPlan({ choices, picks, engine, chosen }: LeadInput): LeadPlan {
  if (engine === null) return NO_LEAD
  const options = choices.flatMap((choice): LeadOption[] => {
    if (!picks.includes(choice.id) || choice.state !== "ready" || choice.facts.canLead !== true) return []
    if (choice.kind === "agent") return [{ kind: choice.id, provider: null, label: choice.label }]
    const kind = programOf(choice, engine)
    return kind === null ? [] : [{ kind, provider: choice.id, label: choice.label }]
  })
  const find = (way: LeadWay | null): LeadOption | undefined => (way === null ? undefined : options.find((option) => sameWay(option, way)))
  const { choice } = engine
  const works = find(choice) !== undefined
  // A saved choice always shows, picked or not: it is never changed silently.
  if (choice !== null && !works) options.push({ ...choice, label: nameOf(choice, choices, engine) })
  const pressed = find(chosen)
  const own = options.filter((option) => option.provider === null)
  const selected = pressed ?? find(choice) ?? own.find((option) => sameWay(option, engine.effective)) ?? own[0] ?? options[0] ?? null
  if (selected === null) return NO_LEAD
  const saved = choice !== null && sameWay(selected, choice)
  const broken = saved && !works && engine.rows.find((row) => sameWay(row, choice))?.ready !== true
  return { options, selected, save: !saved && (pressed !== undefined || !sameWay(selected, engine.effective)), saved, broken }
}

export type Foot =
  | { kind: "none" }
  | { kind: "say"; text: string; warn: boolean }
  // Two or more ways to run the lead: a switch. text: one more line, when there is something to say.
  | { kind: "switch"; text: string | null }

export interface AgentsView {
  // One picked agent works, so the main button may act.
  ready: boolean
  foot: Foot
  lead: LeadPlan
}

export interface AgentsInput extends Omit<LeadInput, "choices"> {
  // null: not read yet.
  choices: readonly AgentChoice[] | null
  // The engine's answer is in, also when it could not be read.
  engineRead: boolean
  checking: ReadonlySet<string>
  // The main button's own words.
  button: string
  // Only the PC may change what runs the lead.
  onHost: boolean
}

const say = (text: string, warn = false): Foot => ({ kind: "say", text, warn })

function leadFoot(lead: LeadPlan, button: string, onHost: boolean): Foot {
  const { selected } = lead
  if (selected === null) return { kind: "none" }
  const broken = lead.broken ? FOOT.leadBroken(selected.label) : null
  if (onHost && lead.options.length > 1) return { kind: "switch", text: broken }
  if (broken !== null) return say(broken, true)
  if (lead.save) return say(onHost ? FOOT.leadSaves(selected.label, button) : FOOT.leadOnPc(selected.label))
  return say(lead.saved ? FOOT.leadSaved(selected.label) : FOOT.leadRuns(selected.label))
}

// What the footer says and whether the owner can go on.
export function agentsView(input: AgentsInput): AgentsView {
  const { choices, picks, engine } = input
  const stop = (foot: Foot): AgentsView => ({ ready: false, foot, lead: NO_LEAD })
  if (choices === null) return stop({ kind: "none" })
  if (picks.length === 0) return stop(say(FOOT.pick))
  const sum = summarizePicks(picks, new Map(choices.map((choice) => [choice.id, choice])))
  if (!sum.anyWorks) return stop(say(picks.some((id) => input.checking.has(id)) ? FOOT.checking : sum.unknown.length > 0 ? FOOT.noAnswer : FOOT.noneWorks))
  if (engine === null) return { ready: true, foot: input.engineRead ? say(FOOT.leadUnread, true) : { kind: "none" }, lead: NO_LEAD }
  const plan = leadPlan({ choices, picks, engine, chosen: input.chosen })
  const lead = input.onHost ? plan : { ...plan, save: false }
  if (plan.selected === null) return { ready: true, foot: sum.noLead ? say(FOOT.noLead, true) : say(FOOT.leadUnknown), lead }
  return { ready: true, foot: leadFoot(plan, input.button, input.onHost), lead }
}

// For the quiet note after "Skip setup": whether an agent the owner uses works. Null when that can't be told.
export function someAgentWorks(choices: readonly AgentChoice[], picks: readonly string[]): boolean | null {
  const mine = choices.filter((choice) => (picks.length > 0 ? picks.includes(choice.id) : choice.kind === "agent"))
  if (mine.some((choice) => choice.state === "ready")) return true
  return mine.length === 0 || mine.some((choice) => choice.state === "no-answer") ? null : false
}
