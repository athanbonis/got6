import { ALL_CHECK_IDS, isOptionalCheck, type SetupCheck, type SetupCheckId } from "../../src/shared/firstRun.js"
import type { CheckState } from "./firstRun.js"
import { TOOL_MARKS } from "./toolMarks.js"

// Setup's tools section as plain data: one line when all is well, a card only for a needed tool that needs the owner,
// and the optional tools folded away.

export type ToolStates = Readonly<Record<SetupCheckId, CheckState>>

export interface ToolCard {
  id: SetupCheckId
  tag: string
  text: string
  // The text without how to install it, for when Install is on the card.
  lead: string
  // The tool's check says it is not installed (so Setup may offer to install it).
  missing: boolean
  command: string | null
  link: string | null
}

export interface OptionalTool {
  id: SetupCheckId
  text: string
  missing: boolean
  command: string | null
  link: string | null
  // Offers "Check again": not for a missing tool, which is fine to leave.
  again: boolean
}

// A row in the choice block: one agent to start with. Only shown when all three are missing.
export interface ChoiceRow {
  id: SetupCheckId
  line: string
  missing: boolean
  command: string | null
  link: string | null
}

export interface ToolsView {
  mark: "ok" | "needs" | "checking"
  // The mark in words.
  say: string
  // Needed tools with no card, ready or still being checked.
  names: { id: SetupCheckId; busy: boolean }[]
  cards: ToolCard[]
  // No agent is ready or chosen: one block with the three, one is enough. Null otherwise.
  choice: ChoiceRow[] | null
  // Agents just installed and waiting for sign-in: shown in the main view, never folded away.
  signIn: SetupCheckId[]
  optional: OptionalTool[]
  // Who is signed in; null when nothing is known (also on a paired device).
  signedIn: string | null
}

export const AGENT_IDS: readonly SetupCheckId[] = ["claude", "codex", "agy"]
export const NEEDED_IDS: readonly SetupCheckId[] = ALL_CHECK_IDS.filter((id) => !isOptionalCheck(id))
// Git and the GitHub CLI: needed, each with its own card when it needs the owner.
const PLAIN_NEEDED = NEEDED_IDS.filter((id) => !AGENT_IDS.includes(id))
const OTHER_OPTIONAL: readonly SetupCheckId[] = ALL_CHECK_IDS.filter((id) => isOptionalCheck(id) && !AGENT_IDS.includes(id))

export const ALL_PENDING: ToolStates = { claude: "pending", gh: "pending", git: "pending", agy: "pending", codex: "pending", herdr: "pending", tmux: "pending", orca: "pending" }

const TAGS: Record<Exclude<SetupCheck["state"], "ready">, string> = { "sign-in": "Needs sign-in", missing: "Not installed", "no-answer": "Couldn't check", failed: "Can't run" }

// What does not work without it.
const WITHOUT: Partial<Record<SetupCheckId, string>> = {
  claude: "Without it, Claude agents and the lead can't run.",
  gh: "Without it, pull requests don't show and private repos may not clone.",
  git: "Without it, Got6 can't clone repos or make spaces.",
}

const NO_ANSWER = "It did not answer in time, so its sign-in is unknown. See what it says in a terminal, then check again."

function cardText(check: SetupCheck): string {
  if (check.state === "no-answer") return check.command === null ? check.text : NO_ANSWER
  // It is there but can't run: only the check itself knows why.
  if (check.state === "failed") return [check.text, check.fix].filter((part) => part !== null).join(" ")
  const how = check.command !== null ? "Run this in a terminal, then check again." : check.link !== null ? "Install it from its own page, then check again." : check.fix
  return [WITHOUT[check.id] ?? check.text, how].filter((part) => part !== null && part !== undefined).join(" ")
}

function card(id: SetupCheckId, state: CheckState): ToolCard | null {
  if (state === "pending") return null
  if (state === "failed") return { id, tag: "Couldn't check", text: "Got6 did not answer. Check again.", lead: "Got6 did not answer. Check again.", missing: false, command: null, link: null }
  if (state.ok || state.state === "ready") return null
  return { id, tag: TAGS[state.state], text: cardText(state), lead: WITHOUT[id] ?? state.text, missing: state.state === "missing", command: state.command, link: state.command === null ? state.link : null }
}

// What each optional tool adds. Its row already has the name and sits under "optional tools".
const ADDS: Partial<Record<SetupCheckId, string>> = {
  // Only Claude Code can run the lead (see leadKind in adapters.ts).
  claude: "Without it, the lead can't run.",
  agy: "It adds Antigravity agents (beta).",
  codex: "It adds Codex agents (beta).",
  herdr: "Setup can bring in its projects.",
  tmux: "Setup can bring in its projects.",
  orca: "Setup can bring in its projects.",
}

function optionalText(check: SetupCheck): string {
  // With nothing to install it with, the check's own words say why.
  if (check.state === "missing" && (check.command !== null || check.link !== null)) return `Not installed. ${ADDS[check.id] ?? ""}`.trim()
  // "Your projects" already says in full what to do in Orca.
  if (check.id === "orca" && check.state === "no-answer") return "Installed, but Got6 can't read it yet."
  return [check.text.replace(/ Optional\.$/, ""), check.fix].filter((part) => part !== null).join(" ")
}

function optionalTool(id: SetupCheckId, state: CheckState): OptionalTool {
  if (state === "pending") return { id, text: "Checking…", missing: false, command: null, link: null, again: false }
  if (state === "failed") return { id, text: "Got6 did not answer.", missing: false, command: null, link: null, again: true }
  return { id, text: optionalText(state), missing: state.state === "missing", command: state.command, link: state.command === null ? state.link : null, again: state.state === "failed" || state.state === "no-answer" || state.state === "sign-in" }
}

// The tool's own check says an account is signed in (Claude Code and GitHub say so; Codex and agy do not).
export const knownSignedIn = (state: CheckState): boolean => typeof state === "object" && state.account !== null

function signedIn(states: ToolStates): string | null {
  const parts = NEEDED_IDS.flatMap((id) => {
    const state = states[id]
    return typeof state === "object" && state.account !== null ? [`${TOOL_MARKS[id].name} as ${state.account.name}`] : []
  })
  return parts.length === 0 ? null : `Signed in: ${parts.join(", ")}.`
}

const isReady = (state: CheckState): boolean => typeof state === "object" && state.state === "ready"
const isMissing = (state: CheckState): boolean => typeof state === "object" && state.state === "missing"
// There, but not ready: needs sign-in, can't run, did not answer (also "Got6 did not answer").
const isThereNotReady = (state: CheckState): boolean => state !== "pending" && !isReady(state) && !isMissing(state)

// One short line per agent in the choice block.
const AGENT_LINE: Partial<Record<SetupCheckId, string>> = {
  claude: "Runs agents and the lead.",
  codex: "Runs Codex agents (beta).",
  agy: "Runs Antigravity agents (beta).",
}

function choiceRow(id: SetupCheckId, state: CheckState): ChoiceRow {
  const missing = typeof state === "object" && state.state === "missing"
  const command = typeof state === "object" ? state.command : null
  const link = typeof state === "object" && state.command === null ? state.link : null
  return { id, line: AGENT_LINE[id] ?? "", missing, command, link }
}

// justInstalled: agents whose install just finished and whose sign-in is not known yet.
export function toolsView(states: ToolStates, justInstalled: readonly SetupCheckId[] = []): ToolsView {
  const signIn = AGENT_IDS.filter((id) => justInstalled.includes(id))
  const ready = AGENT_IDS.filter((id) => isReady(states[id]))
  const settled = AGENT_IDS.every((id) => states[id] !== "pending")
  const chosen = ready.length > 0 || signIn.length > 0
  // The block only when none of the three is there: three missing, nothing more to say. Not while still checking.
  const choice = !chosen && settled && AGENT_IDS.every((id) => isMissing(states[id])) ? AGENT_IDS.map((id) => choiceRow(id, states[id])) : null
  // An agent that is there but not ready gets its own card. Claude always (the lead needs it); the others only while no agent is ready.
  const agentCards = AGENT_IDS.filter((id) => !signIn.includes(id) && isThereNotReady(states[id]) && (id === "claude" || (settled && !chosen)))
  const cards = ALL_CHECK_IDS.filter((id) => PLAIN_NEEDED.includes(id) || agentCards.includes(id)).flatMap((id) => card(id, states[id]) ?? [])
  const agentNames = AGENT_IDS.filter((id) => ready.includes(id) || (!chosen && states[id] === "pending")).map((id) => ({ id, busy: states[id] === "pending" }))
  const plainNames = PLAIN_NEEDED.filter((id) => !cards.some((shown) => shown.id === id)).map((id) => ({ id, busy: states[id] === "pending" }))
  const names = [...agentNames, ...plainNames]
  const need = cards.length + (choice !== null ? 1 : 0) + signIn.length
  const mark = need > 0 ? "needs" : names.some((name) => name.busy) ? "checking" : "ok"
  const say = mark === "ok" ? "All ready" : mark === "checking" ? "Checking" : need === 1 ? "1 needs you" : `${need} need you`
  // The other agents wait under the optional tools once the choice is made or they have no card. While being checked with none ready, they stay out.
  const folded = AGENT_IDS.filter((id) => !ready.includes(id) && !signIn.includes(id) && !agentCards.includes(id) && choice === null && (chosen || settled))
  const optional = ALL_CHECK_IDS.filter((id) => folded.includes(id) || OTHER_OPTIONAL.includes(id)).map((id) => optionalTool(id, states[id]))
  return { mark, say, names, cards, choice, signIn, optional, signedIn: signedIn(states) }
}
