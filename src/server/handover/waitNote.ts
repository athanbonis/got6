import { MAX_NOTEBOOK_LENGTH } from "../../shared/notebook.js"
import { ciLine, prBriefLine, quoteOf, type PrFacts, type PrNote } from "../../shared/prWatch.js"
import { saysStillRunning, shownReplyText } from "../../shared/replyMarkers.js"
import type { Message, StepItem } from "../../shared/types.js"
import { fitNotebook } from "./notebookFit.js"

// The handover note Got6 builds by code for an agent that is only waiting, so no model turn is spent writing a notebook.
// An agent mid-work keeps the notebook it writes itself: this note has no reasoning in it. Pure. Agent-neutral.

// What the agent waits for, from Got6's own state: "running" (its last reply says a CI run or job still runs), "owner"
// (a card, an Allow / Deny or a question it asked is open).
// "switch": the owner moved it to another place to run (engine, provider or login); the note carries its state over.
export type WaitReason = "running" | "owner" | "switch"

export interface WaitInput {
  // The pane's messages, oldest first.
  messages: readonly Message[]
  paneId: string
  // A card, permission request or open question waits on someone for this agent.
  asks: boolean
  // A message waits to go to it (queued, held, an answer on its way): it has work coming, so it is not just waiting.
  incoming: boolean
}

// null when it is not clearly waiting: then the agent writes its own notebook. Clear means its turn ended with a full
// reply, nothing was sent to it since, and that reply says it still runs or something it asked is open.
export function waitReason(input: WaitInput): WaitReason | null {
  if (input.incoming) return null
  const last = input.messages.findLast((message) => message.paneId === input.paneId)
  if (last?.kind !== "reply" || last.interim === true) return null
  if (saysStillRunning(last)) return "running"
  return input.asks ? "owner" : null
}

export const WAIT_REASON_TEXT: Record<WaitReason, string> = {
  running: "a CI run or job it started (its last reply says it still runs)",
  owner: "the owner or the lead (a card, an Allow / Deny or a question it asked is open)",
  switch: "nothing: the owner switched where you run, so carry on where the old session left off",
}

export interface GitFacts {
  branch: string | null
  head: string | null
  // `git status --short` lines.
  uncommitted: string[]
  // Commits not on its upstream; null when it has none.
  unpushed: number | null
}

export interface PrFactsSeen {
  url: string
  facts: PrFacts | null
}

export interface WaitNoteInput {
  reason: WaitReason
  steps: readonly StepItem[] | null
  git: GitFacts | null
  prs: readonly PrFactsSeen[]
  // A comment or review Got6's agents posted (from their own tool calls).
  posted: (ref: string) => boolean
  // The newest message from the lead or the owner, and the old session's last reply.
  lastAsk: string | null
  lastReply: string | null
}

const MAX_QUOTED = 1500
const MAX_LIST = 20

function capped(text: string, max = MAX_QUOTED): string {
  const trimmed = text.trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

function quoted(text: string): string {
  return capped(text)
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")
}

// The newest prompt from the lead or the owner in the pane, Got6's own notes left out.
export function lastAskOf(messages: readonly Message[], paneId: string): string | null {
  const prompt = messages.findLast((message) => message.paneId === paneId && message.kind === "prompt" && message.system !== true && message.command !== true && message.watchdog !== true && message.source !== "got6")
  return prompt?.kind === "prompt" ? (prompt.ownerText ?? prompt.text) : null
}

export function lastReplyOf(messages: readonly Message[], paneId: string): string | null {
  const reply = messages.findLast((message) => message.paneId === paneId && message.kind === "reply" && message.interim !== true)
  return reply?.kind === "reply" ? shownReplyText(reply.text) : null
}

// An inline comment is answered by a thread reply Got6 posted; any other comment by a later comment Got6 posted that is
// not an inline reply. Got6's own posts are listed apart.
export function commentLines(facts: PrFacts, posted: (ref: string) => boolean): string[] {
  const ours = facts.notes.filter((note) => note.ref !== undefined && posted(note.ref))
  const theirs = facts.notes.filter((note) => !(note.ref !== undefined && posted(note.ref)))
  const answered = (note: PrNote): PrNote | undefined =>
    note.ref?.startsWith("discussion_r") === true ? ours.find((mine) => mine.replyTo === note.ref) : ours.find((mine) => mine.replyTo === undefined && !mine.ref?.startsWith("discussion_r") && mine.at > note.at)
  const lines = theirs
    .sort((a, b) => a.at - b.at)
    .map((note) => {
      const reply = answered(note)
      const where = note.ref === undefined ? "" : ` (${note.ref})`
      return `- ${note.who || "someone"}${where}: "${quoteOf(note.text)}" — ${reply === undefined ? "no reply from you yet" : `already replied (${reply.ref}); do not reply again`}`
    })
  for (const mine of ours) lines.push(`- you posted ${mine.ref}${mine.replyTo === undefined ? "" : ` in reply to ${mine.replyTo}`}: "${quoteOf(mine.text)}"`)
  return lines.slice(-MAX_LIST)
}

function prLines(pr: PrFactsSeen, posted: (ref: string) => boolean): string[] {
  if (pr.facts === null) return [`- ${pr.url}: could not be read; check it with pr_brief.`]
  const { facts } = pr
  const failing = facts.checks.filter((check) => check.result === "fail").map((check) => check.name)
  const comments = commentLines(facts, posted)
  return [
    `- ${pr.url}: ${prBriefLine(facts)}`,
    `  ${ciLine(facts)}${failing.length > 0 ? `; failing: ${failing.slice(0, MAX_LIST).join(", ")}` : ""}`,
    ...(comments.length === 0 ? ["  comments: none"] : ["  comments:", ...comments.map((line) => `  ${line}`)]),
  ]
}

function gitLines(git: GitFacts | null): string[] {
  if (git === null) return ["- Git: not read (no checkout)."]
  const files = git.uncommitted.slice(0, MAX_LIST)
  const more = git.uncommitted.length - files.length
  return [
    `- Branch: ${git.branch ?? "unknown"}, head ${git.head ?? "unknown"}${git.unpushed === null ? "" : `, ${git.unpushed} unpushed commit${git.unpushed === 1 ? "" : "s"}`}`,
    files.length === 0 ? "- Uncommitted: none" : `- Uncommitted:\n${files.map((line) => `  ${line}`).join("\n")}${more > 0 ? `\n  …and ${more} more` : ""}`,
  ]
}

const MARK: Record<StepItem["state"], string> = { done: "[x]", now: "[>]", open: "[ ]" }

// The note, under the notebook's own headings so it reads as one.
export function buildWaitNote(input: WaitNoteInput): string {
  const steps = input.steps === null || input.steps.length === 0 ? ["- No step list."] : input.steps.slice(0, 30).map((step) => `- ${MARK[step.state]} ${step.text}`)
  const sections = [
    `## Goal\nGot6 wrote this note from your plan, git and PR state ${input.reason === "switch" ? "when the owner switched where you run" : "while you were waiting"}; it has none of your reasoning.${input.lastAsk === null ? "" : `\nThe last message from the lead or the owner:\n${quoted(input.lastAsk)}`}`,
    `## Current state\nWaiting for ${WAIT_REASON_TEXT[input.reason]}.${input.lastReply === null ? "" : `\nYour last reply before the handover:\n${quoted(input.lastReply)}`}\nPlan ([x] done, [>] in progress):\n${steps.join("\n")}\n${gitLines(input.git).join("\n")}`,
    `## Links (PRs)\n${input.prs.length === 0 ? "- No PR found for this branch." : input.prs.flatMap((pr) => prLines(pr, input.posted)).join("\n")}\nA comment marked "already replied" has your reply: never post it again.`,
  ]
  return fitNotebook(sections.join("\n\n"), MAX_NOTEBOOK_LENGTH).text
}

export function builtNoteText(name: string, reason: WaitReason, autoReason: string | null): string {
  if (reason === "switch") return `${autoReason === null ? "" : `${autoReason} `}Got6 writes ${name}'s notebook from its plan, git and PR state for the switch.`
  const why = reason === "running" ? "waiting on a run it started" : "waiting on an answer"
  return `${autoReason === null ? "" : `${autoReason} `}${name} is ${why}, so Got6 writes its notebook from its plan, git and PR state instead of asking it.`
}

export function buildFailedNoteText(name: string): string {
  return `Got6 could not build ${name}'s notebook, so it asked ${name} to update it.`
}
