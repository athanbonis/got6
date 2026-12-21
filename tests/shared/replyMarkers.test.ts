import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { saysStillRunning, shownMessageText, shownReplyText } from "../../src/shared/replyMarkers.js"

const reply = (text: string): Message => ({ kind: "reply", id: "r", paneId: "w1:p1", workspaceId: "w1", agentName: "Ada", agentType: "claude", at: "2026-12-18T10:00:00Z", text, transcriptPath: "" })

test("a marker on its own last line is left out of the shown text", () => {
  expect(shownReplyText("CI is going.\n\n(running)")).toBe("CI is going.")
  expect(shownReplyText("(quiet)")).toBe("")
  expect(shownReplyText("Nothing new.\n(QUIET)\n")).toBe("Nothing new.")
})

test("reaction emojis on the marker's line go with it", () => {
  expect(shownReplyText("✅ (quiet)")).toBe("")
  expect(shownReplyText("CI is going.\n(running) 👀")).toBe("CI is going.")
  expect(shownReplyText("The lead replied ✅ (quiet)")).toBe("The lead replied ✅ (quiet)")
})

test("a marker right after the last sentence goes too, and so do two in a row", () => {
  expect(shownReplyText("Tests started. (running)")).toBe("Tests started.")
  expect(shownReplyText("Done.\n(running)\n(quiet)")).toBe("Done.")
})

test("a marker inside the agent's own words stays", () => {
  expect(shownReplyText("The job is (running)")).toBe("The job is (running)")
  expect(shownReplyText("(running) means busy.")).toBe("(running) means busy.")
})

test("the shown text of a message: blocked has none, a prompt is untouched", () => {
  expect(shownMessageText({ ...reply("x"), kind: "blocked" } as Message)).toBe("")
  expect(shownMessageText({ ...reply("x"), kind: "prompt", text: "say (running)", queued: false } as Message)).toBe("say (running)")
  expect(shownMessageText(reply("Ok.\n(running)"))).toBe("Ok.")
})

test("only a reply whose last line is (running) says the work still runs", () => {
  expect(saysStillRunning(reply("CI.\n(running)"))).toBe(true)
  expect(saysStillRunning(reply("CI. (running)"))).toBe(false)
  expect(saysStillRunning(reply("(quiet)"))).toBe(false)
  expect(saysStillRunning(undefined)).toBe(false)
})
