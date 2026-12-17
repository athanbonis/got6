import { DIGEST_HEADER, DIGEST_STATUSES } from "./digest.js"
import { QUIET_MARKER } from "./quietReply.js"

// What Got6 tells an agent when its run starts: base rules for every agent, and the opt-in workflow pack (the
// owner's sub-agent model policy and screenshot rule). The lead gets none. One line each, no quotes, no newlines.

export const STEPS_TOOL = "report_steps"
export const ATTACH_TOOL = "attach_repo"

// An agent's mark on a reply that only says its work is still running: alone on the last line. Such a reply does not
// wake the lead by itself (src/shared/wakeDecision.ts); Got6 never guesses it from the wording.
export const RUNNING_MARKER = "(running)"

export function isRunningReply(text: string): boolean {
  const last = text.trimEnd().split("\n").at(-1) ?? ""
  return last.trim().toLowerCase() === RUNNING_MARKER
}

export interface GuidanceInput {
  lead: boolean
  // The space's workflow pack is on.
  pack: boolean
  // Got6's MCP tools this run has.
  tools: readonly string[]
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
  "Write every PR, issue, commit, run or anything else that has a URL as a markdown link, like [#177](https://github.com/owner/repo/pull/177), never a bare number. "

// For an HTML report, comparison or plan: the shared kit, the limits, and the check. One line, no quotes.
export const KIT_RULE =
  "For an HTML report, comparison or plan, start from a Got6 template (/kit/templates/report.html, compare.html or plan.html), link /kit/kit.css and write no CSS of your own. Colour only through the kit's classes, never hex colours or style attributes. Put the decision or ask first in a .callout.needs; keep the lede under 25 words, with at most 6 sections, 4 stats, 7 table rows and 5 steps per group. Open the page at 390 and at 1280 px wide before you share it. Got6 checks HTML artifacts before the owner sees them and holds back a link that has errors. "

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
    KIT_RULE
  const quietTurns =
    `If a reply only says your work is still running (a CI run, a long test), put ${RUNNING_MARKER} alone on its last line; never with a question, a failure, a request or a digest. ` +
    `After a Got6 handover, if nothing is open and nothing is new, reply with just ${QUIET_MARKER}. `
  const attach = input.tools.includes(ATTACH_TOOL) ? `To add another GitHub repo to your space, use the ${ATTACH_TOOL} tool; the owner confirms it on a card. ` : ""
  const keepGoing =
    "A review, test run or check is a step, not the end. After it, continue to the next step of your plan. " +
    "Only end your turn when the batch is done, or when you need the owner or the lead. " +
    "Mid-batch, never make a helper's report your final reply: fold it into a short progress note and keep going."
  const base = `${steps}${milestone}${quietTurns}${attach}${keepGoing}`
  if (!input.pack) return { base, pack: "", text: base }
  // Today's order: the model policy first, the screenshot rule after the digest line.
  const text = `${MODEL_POLICY}${steps}${milestone}${quietTurns}${SCREENSHOTS}${attach}${keepGoing}`
  return { base, pack: `${MODEL_POLICY}${SCREENSHOTS}`.trim(), text }
}
