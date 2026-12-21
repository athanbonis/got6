import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { copyableText, replyActions, sheetActions, type ReplyState } from "../../web/src/messageActions.js"

const state = (more: Partial<ReplyState> = {}): ReplyState => ({ latest: true, usable: true, reactions: [], fromLead: true, speaking: false, details: true, activity: true, ...more })
const ids = (list: readonly { id: string }[]): string[] => list.map((item) => item.id)
const read = (file: string): string => readFileSync(path.resolve("web/src", file), "utf8")

test("the touch sheet has every action of the hover toolbar: reactions on top, the rest one per line", () => {
  const { reactions, rows } = sheetActions("reply", state(), false)
  expect(ids(reactions)).toEqual(["goAhead", "gotIt"])
  expect(ids(rows)).toEqual(["reply", "speak", "copy", "details", "steps", "screen", "selectText", "markUnread"])
  for (const action of replyActions(state(), false)) expect([...reactions, ...rows]).toContainEqual(action)
})

test("an own message and a blocked notice offer only what a right click does", () => {
  expect(ids(sheetActions("prompt", state(), false).rows)).toEqual(["copy", "selectText", "markUnread"])
  expect(ids(sheetActions("blocked", state(), false).rows)).toEqual(["markUnread"])
  expect(sheetActions("prompt", state(), false).reactions).toEqual([])
})

test("a reaction already given is off, and Reply is off when the agent is gone", () => {
  expect(replyActions(state({ reactions: ["✅"] }), false).find((action) => action.id === "gotIt")?.disabled).toBe(true)
  expect(replyActions(state({ usable: false }), false).find((action) => action.id === "reply")?.disabled).toBe(true)
  expect(ids(replyActions(state({ latest: false }), false))).not.toContain("goAhead")
})

test("without a hover pointer there is a button and a sheet, never the toolbar", () => {
  expect(read("mediaMatch.ts")).toContain('"(hover: none), (pointer: coarse)"')
  expect(read("MessageItem.tsx")).toContain("const more = noHover && (")
  expect(read("bottomSheet.css")).toMatch(/@media \(hover: none\), \(pointer: coarse\) \{\s*\.msg \.msg-actions/)
})

test("without icons under the reply, the hover toolbar has Copy next to Read aloud", () => {
  expect(ids(replyActions(state(), false))).toEqual(["goAhead", "gotIt", "reply", "speak", "copy", "details", "steps", "screen"])
  expect(ids(replyActions(state({ fromLead: false, details: false, activity: false, latest: false }), false))).toEqual(["gotIt", "reply", "copy"])
})

test("with the icons under the reply, the hover toolbar and the touch sheet leave out Read aloud and Copy; the sheet keeps Select text", () => {
  expect(ids(replyActions(state(), true))).toEqual(["goAhead", "gotIt", "reply", "details", "steps", "screen"])
  expect(ids(replyActions(state({ fromLead: false, details: false, activity: false, latest: false }), true))).toEqual(["gotIt", "reply"])
  expect(ids(sheetActions("reply", state(), true).rows)).toEqual(["reply", "details", "steps", "screen", "selectText", "markUnread"])
  // An own message has no icons under it: Copy stays.
  expect(ids(sheetActions("prompt", state(), true).rows)).toEqual(["copy", "selectText", "markUnread"])
  // The same condition draws the icons and trims both.
  const item = read("MessageItem.tsx")
  expect(item).toContain("iconsBelow: replyFooter")
  expect(item).toContain("iconsBelow={replyFooter}")
  expect(item).toContain("{replyFooter && (")
})

test("Copy gives a reply as it reads, without the formatting marks; the owner's own text as typed", () => {
  expect(copyableText("reply", "**Done**: merged `main`, see [PR](https://x.example/1)")).toBe("Done: merged main, see PR (x.example)")
  expect(copyableText("reply", "- one\n- two")).toBe("• one\n• two")
  expect(copyableText("prompt", "keep **this** as typed")).toBe("keep **this** as typed")
})

test("under a lead reply: speaker and copy icons, labelled, with a tooltip and a 44 px target on a phone", () => {
  const item = read("MessageItem.tsx")
  expect(item).toMatch(/<div className="ls-speak">\s*<SpeakButton [^>]*iconOnly \/>\s*<CopyButton /)
  const speak = read("SpeakButton.tsx")
  expect(speak).toContain('"aria-label": label')
  expect(speak).toContain("title=")
  const copy = read("CopyButton.tsx")
  expect(copy).toMatch(/aria-label=\{copied \? "Copied" : "Copy"\}/)
  expect(copy).toMatch(/title=\{copied \? "Copied" : "Copy"\}/)
  expect(read("leadShell/leadShell.css")).toMatch(/@media \(hover: none\), \(pointer: coarse\) \{\s*\.ls-speak \.act \{\s*min-width: 44px;\s*min-height: 44px;/)
})
