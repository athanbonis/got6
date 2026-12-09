import { expect, test } from "vitest"
import { leadMessageText, withoutReplyTemplate } from "../../src/shared/replyTemplate.js"
import { REPLY_INSTRUCTION } from "../../src/shared/types.js"

test("a trailing template goes, the owner's text stays", () => {
  expect(withoutReplyTemplate(`Fix the flaky tests in billing.\n\n${REPLY_INSTRUCTION}`)).toBe("Fix the flaky tests in billing.")
  expect(withoutReplyTemplate(`Ship it.\n${REPLY_INSTRUCTION}\n\nWork like a lead with a small team.`)).toBe("Ship it.")
})

test("only Got6's whole template goes; a sentence that merely starts the same way stays", () => {
  const spaced = REPLY_INSTRUCTION.replace(/ /g, "  \n ")
  expect(withoutReplyTemplate(`Ship it.\n${spaced}`)).toBe("Ship it.")
  expect(withoutReplyTemplate("Ship it. Reply the way you would to your tech lead on Slack.")).toBe("Ship it. Reply the way you would to your tech lead on Slack.")
  const own = "Ship it.\nReply the way you would to your tech lead on Slack: keep it short, and list the PRs."
  expect(withoutReplyTemplate(own)).toBe(own)
})

test("anything else is never stripped", () => {
  const texts = [
    "Plain message.",
    "Reply the way you would to your tech lead on Slack",
    `${REPLY_INSTRUCTION}`,
    "Ask them to reply the way you would to your tech lead on Slack, please.",
    "Reply the way you would to your manager.",
    "Reply the way you would to your tech lead on Slackware boxes.",
  ]
  for (const text of texts) expect(withoutReplyTemplate(text), text).toBe(text)
})

test("pastes inside the template go with it; one running into it keeps everything", () => {
  const text = `See log\n\n${REPLY_INSTRUCTION}`
  expect(leadMessageText(text, [{ start: 0, end: 3 }, { start: 9, end: 20 }])).toEqual({ text: "See log", pastes: [{ start: 0, end: 3 }] })
  expect(leadMessageText(text, [{ start: 4, end: 20 }])).toEqual({ text, pastes: [{ start: 4, end: 20 }] })
  expect(leadMessageText("hi", [])).toEqual({ text: "hi", pastes: [] })
})
