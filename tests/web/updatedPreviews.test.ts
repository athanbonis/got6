import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { updatedChips } from "../../web/src/updatedPreviews.js"

const base = { workspaceId: "w1", paneId: "w1:p1", agentName: "planner", agentType: "claude", at: "2026-12-21T10:00:00.000Z" }
const reply = (id: string, text: string, wrote?: string[]): Message => ({ ...base, id, kind: "reply", text, transcriptPath: "", ...(wrote === undefined ? {} : { wrote }) })
const prompt = (id: string, text: string): Message => ({ ...base, id, kind: "prompt", text, queued: false })
const textOf = (message: Message): string => (message.kind === "reply" || message.kind === "prompt" ? message.text : "")

const CHAT: Message[] = [
  reply("r1", "The plan is ready.\nFile: /home/sam/work/docs/plan.md\nMock: /home/sam/work/design/settings.html?view=states"),
  prompt("p1", "Make step 3 shorter."),
  // No path in the text: the turn's edit alone brings the chips back.
  reply("r2", "Done. Step 3 is two lines now.", ["/home/sam/work/docs/plan.md", "/home/sam/work/design/settings.html", "/home/sam/work/docs/new.md"]),
  // It names the file itself: its own chip is enough.
  reply("r3", "Also see /home/sam/work/docs/plan.md", ["/home/sam/work/docs/plan.md"]),
]

test("an edit with no path in the text shows the earlier chips again, marked updated", () => {
  const again = updatedChips(CHAT, textOf).get("r2")
  expect(again?.notes).toEqual(["/home/sam/work/docs/plan.md"])
  expect(again?.pages.map((link) => `${link.path}${link.query}`)).toEqual(["/home/sam/work/design/settings.html?view=states"])
})

test("a file no earlier chip showed gets none, and a reply naming the file gets no second chip", () => {
  const all = updatedChips(CHAT, textOf)
  expect(all.get("r2")?.notes).not.toContain("/home/sam/work/docs/new.md")
  expect(all.has("r3")).toBe(false)
  expect(updatedChips([prompt("p0", "Write a plan."), reply("r9", "Written.", ["/home/sam/work/docs/plan.md"])], textOf).size).toBe(0)
})

test("a chip shown only later does not count for an earlier reply", () => {
  const chat = [reply("a", "Edited it.", ["/home/sam/work/docs/plan.md"]), reply("b", "Plan: /home/sam/work/docs/plan.md")]
  expect(updatedChips(chat, textOf).size).toBe(0)
})

test("Windows paths match whatever their slashes and case", () => {
  const chat = [reply("a", "Plan: C:\\Work\\docs\\Plan.md"), reply("b", "Shorter now.", ["c:/work/docs/plan.md"])]
  expect(updatedChips(chat, textOf).get("b")?.notes).toEqual(["C:\\Work\\docs\\Plan.md"])
})

test("after a reload (the messages as the server sends them again) the result is the same", () => {
  const reloaded = JSON.parse(JSON.stringify(CHAT)) as Message[]
  expect(updatedChips(reloaded, textOf)).toEqual(updatedChips(CHAT, textOf))
})
