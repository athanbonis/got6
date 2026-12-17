import { expect, test } from "vitest"
import { agentGuidance, isRunningReply } from "../../src/shared/agentGuidance.js"
import { parseDigest } from "../../src/shared/digest.js"

const TOOLS = ["report_steps", "attach_repo"]

// The text every Claude agent is told with the workflow pack, word for word.
const BEFORE =
  "Sub-agents cost tokens. Start at most 3 at once, and prefer one focused sub-agent that is told to report only a short result. " +
  "On each Agent call pass model haiku for simple helper work (reading, searching, checking, fetching) and model sonnet otherwise. " +
  "Use model opus only for a hard sub-task, and say why in the call's description. " +
  "For any task with 3+ steps, report them with the report_steps tool (send the step list once, then call it again only when a step is done). Report only real steps, each naming the concrete thing it changes, never a generic one such as Implement changes. " +
  "When you work for the lead, message it only at a milestone: done, blocked, decision or failed. Keep progress and raw reports in your own chat, and write no report files. " +
  "End each milestone message with a block of five lines: Digest: then status (done, blocked, decision or failed), PR (link or none), tests (result), changed (files) and open question (text or none), each as key: value. " +
  "Write every PR, issue, commit, run or anything else that has a URL as a markdown link, like [#177](https://github.com/owner/repo/pull/177), never a bare number. " +
  "For an HTML report, comparison or plan, start from a Got6 template (/kit/templates/report.html, compare.html or plan.html), link /kit/kit.css and write no CSS of your own. Colour only through the kit's classes, never hex colours or style attributes. Put the decision or ask first in a .callout.needs; keep the lede under 25 words, with at most 6 sections, 4 stats, 7 table rows and 5 steps per group. Open the page at 390 and at 1280 px wide before you share it. Got6 checks HTML artifacts before the owner sees them and holds back a link that has errors. " +
  "If a reply only says your work is still running (a CI run, a long test), put (running) alone on its last line; never with a question, a failure, a request or a digest. " +
  "After a Got6 handover, if nothing is open and nothing is new, reply with just (quiet). " +
  "If you change the UI (web/ or site/), add before and after screenshots: images in the change, files in .superpowers/design/reports/<branch or PR>/, or a screenshot-page link in the PR; without them the PR card is blocked. " +
  "To add another GitHub repo to your space, use the attach_repo tool; the owner confirms it on a card. " +
  "A review, test run or check is a step, not the end. After it, continue to the next step of your plan. " +
  "Only end your turn when the batch is done, or when you need the owner or the lead. " +
  "Mid-batch, never make a helper's report your final reply: fold it into a short progress note and keep going."

test("pack on, with both tools, is exactly the text agents are told", () => {
  expect(agentGuidance({ lead: false, pack: true, tools: TOOLS }).text).toBe(BEFORE)
})

test("pack off names no .superpowers folder and no models", () => {
  const { text, base, pack } = agentGuidance({ lead: false, pack: false, tools: TOOLS })
  expect(text).toBe(base)
  expect(pack).toBe("")
  for (const word of [".superpowers", "haiku", "sonnet", "opus", "screenshot"]) expect(text).not.toContain(word)
  expect(text).toContain("report_steps")
  expect(text).toContain("attach_repo")
  expect(text).toContain("never make a helper's report your final reply")
  expect(text).not.toMatch(/["\n]/)
})

test("the pack part holds the model policy and the screenshot rule", () => {
  const { base, pack } = agentGuidance({ lead: false, pack: true, tools: TOOLS })
  expect(pack).toMatch(/at most 3.*haiku.*sonnet.*opus.*\.superpowers\/design\/reports\/<branch or PR>\//s)
  expect(base).not.toContain("haiku")
})

test("tool lines drop when the run has no such tool", () => {
  for (const pack of [false, true]) {
    const none = agentGuidance({ lead: false, pack, tools: [] }).text
    expect(none).not.toContain("report_steps")
    expect(none).not.toContain("attach_repo")
    expect(none).toContain("Digest:")
    const steps = agentGuidance({ lead: false, pack, tools: ["report_steps"] }).text
    expect(steps).toContain("report_steps")
    expect(steps).not.toContain("attach_repo")
  }
})

test("the lead is told nothing, pack or not", () => {
  for (const pack of [false, true]) expect(agentGuidance({ lead: true, pack, tools: TOOLS })).toEqual({ base: "", pack: "", text: "" })
})

test("the digest block it asks for is one parseDigest reads", () => {
  const { text } = agentGuidance({ lead: false, pack: false, tools: [] })
  const keys = /block of five lines: (\S+) then status \(([^)]*)\), (\S+) \(link or none\), (\S+) \(result\), (\S+) \(files\) and (.+?) \(text or none\)/.exec(text)
  expect(keys).not.toBeNull()
  const [, header, statuses, pr, tests, changed, open] = keys ?? []
  for (const status of (statuses ?? "").split(/, | or /)) {
    expect(parseDigest(`Done.\n${header}\nstatus: ${status}\n${pr}: none\n${tests}: pass\n${changed}: a.ts\n${open}: none`)).not.toBeNull()
  }
})

test("the running marker counts only alone on the last line", () => {
  expect(isRunningReply("Still going.\n\n(running)\n")).toBe(true)
  expect(isRunningReply("Still going. (Running)")).toBe(false)
  expect(isRunningReply("(running)\nThen it failed.")).toBe(false)
})

test("agents write links as markdown, and a digest with a markdown PR link still parses", () => {
  const { text } = agentGuidance({ lead: false, pack: false, tools: [] })
  expect(text).toContain("as a markdown link, like [#177](https://github.com/owner/repo/pull/177), never a bare number.")
  const digest = parseDigest("Done.\nDigest:\nstatus: done\nPR: [#177](https://github.com/owner/repo/pull/177)\ntests: pass\nchanged: a.ts\nopen question: none")
  expect(digest?.pr).toBe("[#177](https://github.com/owner/repo/pull/177)")
})

test("agents are told the kit rules, with or without the pack, and the lead's intro has them too", () => {
  for (const pack of [false, true]) {
    const { text } = agentGuidance({ lead: false, pack, tools: [] })
    expect(text).toContain("/kit/kit.css")
    expect(text).toContain("/kit/templates/report.html")
    expect(text).toContain("holds back a link that has errors")
    expect(text).not.toMatch(/["\n]/)
  }
})
