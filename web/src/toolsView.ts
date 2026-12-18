import { CHECK_IDS, isOptionalCheck, type CheckId, type SetupCheck } from "../../src/shared/firstRun.js"
import type { CheckState } from "./firstRun.js"
import { TOOL_MARKS } from "./toolMarks.js"

// Setup's line for the tools Got6 uses (git, and the optional GitHub CLI) as plain data: one line when all is well, a card only for
// one that needs the owner. Optional cards never change the line. The agents are in setupAgents.ts.

// A tool with no answer yet is left out or "pending".
export type ToolStates = Readonly<Partial<Record<CheckId, CheckState>>>

export interface ToolCard {
  id: CheckId
  tag: string
  text: string
  command: string | null
  link: string | null
  // Got6 works without it; its card never counts toward "needs you".
  optional: boolean
}

export interface ToolsView {
  mark: "ok" | "needs" | "checking"
  // The mark in words.
  say: string
  // Tools with no card, ready or still being checked.
  names: { id: CheckId; busy: boolean }[]
  cards: ToolCard[]
  // Who is signed in; null when nothing is known (also on a paired device).
  signedIn: string | null
}

export const TOOL_IDS: readonly CheckId[] = ["gh", "git"]
export const NEEDED_IDS: readonly CheckId[] = CHECK_IDS.filter((id) => TOOL_IDS.includes(id) && !isOptionalCheck(id))

const TAGS: Record<Exclude<SetupCheck["state"], "ready">, string> = { "sign-in": "Needs sign-in", missing: "Not installed", "no-answer": "Couldn't check", failed: "Can't run" }

// What it adds, or what does not work without it.
const ABOUT: Partial<Record<CheckId, string>> = {
  gh: "Adds PR and CI status.",
  git: "Without it, Got6 can't clone repos or make spaces.",
}

const NO_ANSWER = "Its sign-in could not be checked just now (no answer in time, or GitHub busy). See what it says in a terminal, then check again."

function cardText(check: SetupCheck): string {
  if (check.state === "no-answer") return check.command === null ? check.text : NO_ANSWER
  // It is there but can't run: only the check itself knows why.
  if (check.state === "failed") return [check.text, check.fix].filter((part) => part !== null).join(" ")
  const how = check.command !== null ? "Run this in a terminal, then check again." : check.link !== null ? "Install it from its own page, then check again." : check.fix
  return [ABOUT[check.id] ?? check.text, how].filter((part) => part !== null).join(" ")
}

function card(id: CheckId, state: CheckState): ToolCard | null {
  if (state === "pending") return null
  const optional = isOptionalCheck(id)
  if (state === "failed") return { id, tag: "Couldn't check", text: "Got6 did not answer. Check again.", command: null, link: null, optional }
  if (state.state === "ready") return null
  const tag = optional && state.state === "missing" ? "Optional" : TAGS[state.state]
  return { id, tag, text: cardText(state), command: state.command, link: state.command === null ? state.link : null, optional }
}

export function toolsView(states: ToolStates): ToolsView {
  const stateOf = (id: CheckId): CheckState => states[id] ?? "pending"
  const cards = TOOL_IDS.flatMap((id) => card(id, stateOf(id)) ?? [])
  const names = TOOL_IDS.filter((id) => !cards.some((shown) => shown.id === id)).map((id) => ({ id, busy: stateOf(id) === "pending" }))
  const needs = cards.filter((shown) => !shown.optional).length
  const mark = needs > 0 ? "needs" : names.some((name) => name.busy) ? "checking" : "ok"
  const say = mark === "ok" ? "Ready" : mark === "checking" ? "Checking…" : needs === 1 ? "1 needs you" : `${needs} need you`
  const accounts = TOOL_IDS.flatMap((id) => {
    const state = stateOf(id)
    return typeof state === "object" && state.account !== null ? [`${TOOL_MARKS[id].name} as ${state.account.name}`] : []
  })
  return { mark, say, names, cards, signedIn: accounts.length === 0 ? null : `Signed in: ${accounts.join(", ")}.` }
}
