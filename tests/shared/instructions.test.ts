import { expect, test } from "vitest"
import { instructionFor } from "../../src/server/engine/instructions.js"
import { DELEGATE_INSTRUCTION, REPLY_INSTRUCTION } from "../../src/shared/types.js"

test("the desk's lead gets no reply instruction, only the delegate one when set", () => {
  expect(instructionFor(false)).toBe(REPLY_INSTRUCTION)
  expect(instructionFor(true)).toBe(`${REPLY_INSTRUCTION}\n\n${DELEGATE_INSTRUCTION}`)
  expect(instructionFor(false, false)).toBeNull()
  expect(instructionFor(true, false)).toBe(DELEGATE_INSTRUCTION)
})

test("the reply instruction asks for the link to anything created or changed", () => {
  expect(REPLY_INSTRUCTION).toBe(
    [
      "Reply the way you would to your tech lead on Slack: a few short sentences in plain language.",
      "Say what is done (with the full link to anything you created or changed: a PR, a Slack draft or message, a ticket, a document), mention anything you assumed, and end with a question if you need something from me.",
      "No headings or labels. When you list several things, use a short bullet list (one line each); otherwise plain sentences. Eight short lines at most.",
      "Stop every dev server, demo or long-running process you start once the check is done; never leave one running when you finish.",
    ].join("\n"),
  )
})

test("the delegate instruction asks for a lead with a small team", () => {
  expect(DELEGATE_INSTRUCTION).toBe(
    "Work like a lead with a small team. If this needs more than a quick answer, hand it to a background sub-agent (three at most at once) and reply right away with what you started and what you expect back. When a sub-agent finishes, check its work yourself before you tell me, then tell me in a short message. Keep doing quick things yourself.",
  )
})
