import { DIGEST_HEADER, DIGEST_STATUSES } from "./digest.js"
import { markerEmojis } from "./markerText.js"
import { QUIET_MARKER } from "./quietReply.js"

// What Got6 tells an agent when its run starts: base rules for every agent, and the opt-in workflow pack (the
// owner's sub-agent model policy and screenshot rule). The lead gets none. One line each, no quotes, no newlines.

export const STEPS_TOOL = "report_steps"
export const ATTACH_TOOL = "attach_repo"
// Got6's PR tools (src/server/agentTools/prTools.ts): wait_for blocks and polls for the agent; pr_brief and ci_status read one line.
export const WAIT_TOOL = "wait_for"

// An agent's mark on a reply that only says its work is still running: alone on the last line. Such a reply does not
// wake the lead by itself (src/shared/wakeDecision.ts); Got6 never guesses it from the wording.
export const RUNNING_MARKER = "(running)"

export function isRunningReply(text: string): boolean {
  const last = text.trimEnd().split("\n").at(-1) ?? ""
  return markerEmojis(last, RUNNING_MARKER) !== null
}

export interface GuidanceInput {
  lead: boolean
  // The space's workflow pack is on.
  pack: boolean
  // Got6's MCP tools this run has.
  tools: readonly string[]
  // Where the kit templates are on disk; without it the kit rule is left out.
  kitDir?: string
}

export interface Guidance {
  base: string
  pack: string
  // Both, in the order an agent reads them; "" for the lead.
  text: string
}

const statuses = (): string => {
  const list = [...DIGEST_STATUSES]
  return `${list.slice(0, -1).join(", ")} or ${list.at(-1) ?? ""}`
}

// Anything with a URL is written as a markdown link. Told to the lead and to every agent.
export const LINK_RULE =
  "Write a PR or issue as #177 and a commit by its hash, and Got6 links them; give anything else with a URL as the full URL. "

// Told to the lead only; the page turns a written agent name into a link.
export const MENTION_RULE = "Write agent names as @name. "

// Free HTML artifacts: the templates on disk, the shared stylesheet, the kit limits, board mode, the check.
// One line, no quotes. dir is the templates folder; Got6's server fills it in, this file knows no paths.
export function kitRule(dir: string): string {
  return `Use HTML only for mockups, diagrams or pages whose layout is the point. Start from a kit template in ${dir}, keep its /kit/kit.css link and delete unused blocks; no other CSS or scripts. Colour only by kit classes, no hex or style attributes. Ask first in .callout.needs; lede under 25 words, at most 6 sections, 4 stats, 7 table rows; wide tables in .table-wrap. A mockup board gets meta got6-board=mockup and data-frame-width on each frame. Check at 390 and 1280 px. Got6 checks HTML artifacts and holds back a link that has errors. `
}

// A file or folder is written as its full path on its own, so the owner's phone can open it.
export const PATH_RULE = "Write a file as its full absolute path on its own, with no wildcard (not final/*.png), and a folder as its path ending in /. "

const MODEL_POLICY =
  "Sub-agents cost tokens. Start at most 3 at once, and prefer one focused sub-agent that is told to report only a short result. " +
  "On each Agent call pass model haiku for simple helper work (reading, searching, checking, fetching) and model sonnet otherwise. " +
  "Use model opus only for a hard sub-task, and say why in the call's description. "

const SCREENSHOTS = "If you change the UI (web/ or site/), add before and after screenshots: images in the change, files in .superpowers/design/reports/<branch or PR>/, or a screenshot-page link in the PR; without them the PR card is blocked. "

export function agentGuidance(input: GuidanceInput): Guidance {
  if (input.lead) return { base: "", pack: "", text: "" }
  const steps = input.tools.includes(STEPS_TOOL) ? `For any task with 3+ steps, report them with the ${STEPS_TOOL} tool (send the step list once, then call it again only when a step is done). Report only real steps, each naming the concrete thing it changes, never a generic one such as Implement changes. ` : ""
  const milestone =
    `When you work for the lead, message it only at a milestone: ${statuses()}. Keep progress and raw reports in your own chat, and write no report files. ` +
    `End each milestone message with a block of five lines: ${DIGEST_HEADER} then status (${statuses()}), PR (link or none), tests (result), changed (files) and open question (text or none), each as key: value. ` +
    LINK_RULE +
    PATH_RULE +
    (input.kitDir === undefined ? "" : kitRule(input.kitDir))
  const quietTurns =
    `If a reply only says your work is still running (a CI run, a long test), put ${RUNNING_MARKER} alone on its last line; never with a question, a failure, a request or a digest. ` +
    `After a Got6 handover, if nothing is open and nothing is new, reply with just ${QUIET_MARKER}. `
  const attach = input.tools.includes(ATTACH_TOOL) ? `To add another GitHub repo to your space, use the ${ATTACH_TOOL} tool; the owner confirms it on a card. ` : ""
  const waiting = input.tools.includes(WAIT_TOOL) ? `To wait for CI or a merge, call ${WAIT_TOOL} (Got6 polls and returns one line; on a timeout call it again); never sleep or loop on gh. Read a PR or its checks with pr_brief or ci_status, not gh pr view or gh pr checks. ` : ""
  const keepGoing =
    "A review, test run or check is a step, not the end. After it, continue to the next step of your plan. " +
    "Only end your turn when the batch is done, or when you need the owner or the lead. " +
    "Mid-batch, never make a helper's report your final reply: fold it into a short progress note and keep going."
  const base = `${steps}${milestone}${quietTurns}${attach}${waiting}${keepGoing}`
  if (!input.pack) return { base, pack: "", text: base }
  // Today's order: the model policy first, the screenshot rule after the digest line.
  const text = `${MODEL_POLICY}${steps}${milestone}${quietTurns}${SCREENSHOTS}${attach}${waiting}${keepGoing}`
  return { base, pack: `${MODEL_POLICY}${SCREENSHOTS}`.trim(), text }
}
