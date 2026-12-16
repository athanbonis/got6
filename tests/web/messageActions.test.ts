import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { replyActions, sheetActions, type ReplyState } from "../../web/src/messageActions.js"

const state = (more: Partial<ReplyState> = {}): ReplyState => ({ latest: true, usable: true, reactions: [], fromLead: true, speaking: false, details: true, activity: true, ...more })
const ids = (list: readonly { id: string }[]): string[] => list.map((item) => item.id)
const read = (file: string): string => readFileSync(path.resolve("web/src", file), "utf8")

test("the touch sheet has every action of the hover toolbar: reactions on top, the rest one per line", () => {
  const { reactions, rows } = sheetActions("reply", state())
  expect(ids(reactions)).toEqual(["goAhead", "gotIt"])
  expect(ids(rows)).toEqual(["reply", "speak", "details", "steps", "screen", "copy", "markUnread"])
  for (const action of replyActions(state())) expect([...reactions, ...rows]).toContainEqual(action)
})

test("an own message and a blocked notice offer only what a right click does", () => {
  expect(ids(sheetActions("prompt", state()).rows)).toEqual(["copy", "markUnread"])
  expect(ids(sheetActions("blocked", state()).rows)).toEqual(["markUnread"])
  expect(sheetActions("prompt", state()).reactions).toEqual([])
})

test("a reaction already given is off, and Reply is off when the agent is gone", () => {
  expect(replyActions(state({ reactions: ["✅"] })).find((action) => action.id === "gotIt")?.disabled).toBe(true)
  expect(replyActions(state({ usable: false })).find((action) => action.id === "reply")?.disabled).toBe(true)
  expect(ids(replyActions(state({ latest: false })))).not.toContain("goAhead")
})

test("without a hover pointer there is a button and a sheet, never the toolbar", () => {
  expect(read("mediaMatch.ts")).toContain('"(hover: none), (pointer: coarse)"')
  expect(read("MessageItem.tsx")).toContain("const more = noHover && (")
  expect(read("bottomSheet.css")).toMatch(/@media \(hover: none\), \(pointer: coarse\) \{\s*\.msg \.msg-actions/)
})
