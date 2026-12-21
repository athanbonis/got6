import { expect, test } from "vitest"
import { createPreviewedFiles } from "../../src/server/messages/previewedFiles.js"
import type { Message } from "../../src/shared/types.js"

const base = { workspaceId: "w1", paneId: "p1", agentName: "planner", agentType: "claude", at: "2026-12-21T10:00:00.000Z" }
const reply = (id: string, text: string, more: Partial<Extract<Message, { kind: "reply" }>> = {}): Message => ({ ...base, id, kind: "reply", text, transcriptPath: "", ...more })
const prompt = (id: string, text: string): Message => ({ ...base, id, kind: "prompt", text, queued: false })

test("only files an earlier chip in the same chat showed come back, as that chip opens them", () => {
  const previewed = createPreviewedFiles()
  const chat = [prompt("p0", "Draft at /home/sam/work/docs/brief.md please"), reply("r1", "Mock: /home/sam/work/design/a.html?v=2#top"), { ...reply("o1", "/home/sam/work/docs/plan.md"), paneId: "p2" }]
  expect(previewed.updatedFor(chat, "p1", "Done.", ["/home/sam/work/docs/brief.md", "/home/sam/work/design/a.html", "/home/sam/work/docs/plan.md"])).toEqual(["/home/sam/work/docs/brief.md", "/home/sam/work/design/a.html?v=2#top"])
})

test("a chip shown later, or in a quiet reply, does not count; an earlier updated list does", () => {
  const previewed = createPreviewedFiles()
  const chat = [reply("q", "/home/sam/work/docs/plan.md", { quiet: true }), reply("u", "Edited.", { updated: ["/home/sam/work/docs/old.md"] })]
  expect(previewed.updatedFor(chat, "p1", "Again.", ["/home/sam/work/docs/plan.md", "/home/sam/work/docs/old.md"])).toEqual(["/home/sam/work/docs/old.md"])
  // Messages added after the first call are read too.
  expect(previewed.updatedFor([...chat, reply("r", "/home/sam/work/docs/plan.md")], "p1", "Again.", ["/home/sam/work/docs/plan.md"])).toEqual(["/home/sam/work/docs/plan.md"])
})

test("Windows paths match whatever their slashes and case; a reply naming the file gets none", () => {
  const previewed = createPreviewedFiles()
  const chat = [reply("a", "Plan: C:\\Work\\docs\\Plan.md")]
  expect(previewed.updatedFor(chat, "p1", "Shorter.", ["c:/work/docs/plan.md"])).toEqual(["C:\\Work\\docs\\Plan.md"])
  expect(previewed.updatedFor(chat, "p1", "See C:\\Work\\docs\\Plan.md", ["c:/work/docs/plan.md"])).toEqual([])
})
