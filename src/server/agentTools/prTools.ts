import { isRecord } from "../../shared/guards.js"
import { checkPrEvents, checkPrRef, ciLine, latestAt, prBriefLine, type PrFacts, type PrRef } from "../../shared/prWatch.js"
import type { GhRunner } from "../core/gh.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { CI_STATUS_TOOL, PR_BRIEF_TOOL, WAIT_FOR_MAX_MINUTES, WAIT_FOR_TOOL } from "../engine/toolNames.js"
import { parsePrFacts, prInlineArgs, prViewArgs } from "../prs/prFacts.js"
import type { SeenBook } from "../prs/prSeen.js"
import { waitForPr, waitTimer, type ReadPr, type WaitDeps } from "../prs/prWait.js"

// pr_brief, ci_status and wait_for: a pull request as one coded line, instead of raw gh JSON or a sleep loop. Read-only:
// they only run `gh pr view`. Agent-neutral.

export interface PrToolDeps {
  // Without gh the tools are not offered.
  gh: GhRunner
  now: () => number
  sleep?: WaitDeps["sleep"]
  // Who is asking, and what that caller already saw of each PR's comments and reviews.
  owner?: string
  seen?: SeenBook
}

const refuse = (text: string): { text: string; isError: boolean } => ({ text, isError: true })

export const realSleep: WaitDeps["sleep"] = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const done = (): void => {
      clearTimeout(timer)
      signal.removeEventListener("abort", done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener("abort", done)
  })

export const readPrWith = (gh: GhRunner): ReadPr => async (ref) => {
  const answer = await gh(prViewArgs(ref))
  if (answer.missing) return { facts: null, missing: true }
  if (answer.code !== 0) return { facts: null }
  const inline = ref.inline === true ? await gh(prInlineArgs(ref)).catch(() => null) : null
  return { facts: parsePrFacts(answer.stdout, inline !== null && inline.code === 0 ? inline.stdout : null) }
}

const REF_PROPERTIES = {
  pr: { type: "string", description: "PR URL, owner/name#number, or number + repo" },
  repo: { type: "string", description: "owner/name" },
}

function refOf(args: unknown): PrRef | null {
  const input = isRecord(args) ? args : {}
  return checkPrRef(input.pr, input.repo)
}

const NEEDS_PR = "pr: a PR URL, owner/name#number, or a number with repo (owner/name)."

// What pr_brief counts as unseen: after the caller's last look (all of it the first time); then the look is the new mark.
function since(deps: PrToolDeps, ref: PrRef, facts: PrFacts, track: boolean): number | null {
  if (!track || deps.seen === undefined || deps.owner === undefined) return null
  const was = deps.seen.get(deps.owner, ref.repo, ref.number) ?? 0
  deps.seen.set(deps.owner, ref.repo, ref.number, latestAt(facts))
  return was
}

// One look, one line.
function readTool(deps: PrToolDeps, name: string, description: string, line: (facts: PrFacts, since: number | null) => string, inline: boolean): McpTool {
  return {
    name,
    description,
    inputSchema: { type: "object", properties: REF_PROPERTIES, required: ["pr"] },
    call: async (args) => {
      const ref = refOf(args)
      if (ref === null) return refuse(NEEDS_PR)
      const seen = await readPrWith(deps.gh)({ ...ref, inline }).catch(() => ({ facts: null }) as Awaited<ReturnType<ReadPr>>)
      if (seen.missing === true) return refuse("error: gh is not installed")
      return seen.facts === null ? refuse(`error: gh could not read ${ref.repo}#${ref.number}`) : { text: line(seen.facts, since(deps, ref, seen.facts, inline)), isError: false }
    },
  }
}

export const prBriefTool = (deps: PrToolDeps): McpTool => readTool(deps, PR_BRIEF_TOOL, "One line about a PR: state, mergeable, review, checks passed/total (3 failing names), unseen comments and reviews. Use instead of gh pr view.", prBriefLine, true)

export const ciStatusTool = (deps: PrToolDeps): McpTool => readTool(deps, CI_STATUS_TOOL, "One line about a PR's checks: green, red (up to 3 failing names), pending or none, with passed/total. Use it instead of gh pr checks.", (facts) => ciLine(facts), false)

// Blocks until a wanted event, the time runs out, or the agent gives up on the call. Not offered to the lead.
export function waitForTool(deps: PrToolDeps): McpTool {
  return {
    name: WAIT_FOR_TOOL,
    description: `Waits for a pull request, then returns one line: "ci: green #212 (3/3 checks)", "ci: red ...", "pr: merged #212", "pr: conflicting #212", or "timeout: 9m, ci pending ...". Got6 polls gh for you: never sleep or loop yourself. until: merged, green, red, conflicting, comments, review (a word or a list; default green and red). Without pr it is a plain timer. minutes: 1 to ${WAIT_FOR_MAX_MINUTES} (default ${WAIT_FOR_MAX_MINUTES}); on timeout call it again.`,
    inputSchema: {
      type: "object",
      properties: {
        ...REF_PROPERTIES,
        until: { type: "array", items: { type: "string", enum: ["merged", "green", "red", "conflicting", "comments", "review"] }, description: "Events to wait for; the first one ends the wait." },
        minutes: { type: "integer", minimum: 1, maximum: WAIT_FOR_MAX_MINUTES },
      },
    },
    call: async (args, context) => {
      const input = isRecord(args) ? args : {}
      const minutes = input.minutes === undefined ? WAIT_FOR_MAX_MINUTES : input.minutes
      if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > WAIT_FOR_MAX_MINUTES) return refuse(`minutes: a whole number from 1 to ${WAIT_FOR_MAX_MINUTES}.`)
      const wait: WaitDeps = { read: readPrWith(deps.gh), now: deps.now, sleep: deps.sleep ?? realSleep, signal: context?.signal ?? new AbortController().signal }
      const hasPr = input.pr !== undefined && input.pr !== ""
      if (!hasPr) {
        const timer = await waitTimer(wait, minutes * 60_000)
        return { text: timer.line, isError: false }
      }
      const ref = refOf(args)
      if (ref === null) return refuse(NEEDS_PR)
      const events = checkPrEvents(input.until)
      if (events === null) return refuse("until: merged, green, red, conflicting, comments or review (one or a list).")
      const owner = deps.owner
      const marked = deps.seen !== undefined && owner !== undefined ? deps.seen.get(owner, ref.repo, ref.number) : undefined
      const done = await waitForPr({ ...wait, seen: (at) => (owner === undefined ? undefined : deps.seen?.set(owner, ref.repo, ref.number, at)) }, ref, events, minutes * 60_000, marked ?? deps.now())
      return { text: done.line, isError: done.line.startsWith("error:") }
    },
  }
}

export const prTools = (deps: PrToolDeps, options: { wait: boolean }): McpTool[] => [prBriefTool(deps), ciStatusTool(deps), ...(options.wait ? [waitForTool(deps)] : [])]
