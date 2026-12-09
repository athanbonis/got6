import { expect, test } from "vitest"
import { reportFolders, screenshotLink, visualResult } from "../../src/shared/visualGate.js"
import { gateVerdict } from "../../src/shared/qualityGate.js"

const file = (path: string, status: "added" | "modified" | "deleted" = "modified") => ({ path, status })

test("no web or site change: no visual check", () => {
  expect(visualResult([file("src/a.ts"), file("docs/x.png", "added")])).toBeNull()
})

test("only web tests or pure helpers: no visual check", () => {
  expect(visualResult([file("web/src/gateRows.ts"), file("web/src/a.test.tsx")])).toBeNull()
})

test("a UI change in web/ or site/ without a screenshot fails", () => {
  expect(visualResult([file("web/src/Pane.tsx")])).toMatchObject({ state: "fail" })
  expect(visualResult([file("site/index.html"), file("site/style.css")])).toMatchObject({ state: "fail" })
})

test("an added screenshot passes; a deleted one does not count", () => {
  expect(visualResult([file("web/src/Pane.tsx"), file("shots/after.png", "added")])).toMatchObject({ state: "pass" })
  expect(visualResult([file("web/src/Pane.tsx"), file("shots/before.PNG", "deleted")])).toMatchObject({ state: "fail" })
})

test("a failed visual check blocks the PR card", () => {
  const result = visualResult([file("web/src/Pane.tsx")])
  if (result === null) throw new Error("no result")
  const verdict = gateVerdict([{ ...result, slot: "visual", source: { kind: "got6" } }])
  expect(verdict.blocked).toEqual(["visual"])
  expect(verdict.ready).toBe(false)
})

const ui = [file("web/src/Pane.tsx")]
const none = { reportShots: 0, prLink: false }

test("screenshots in the local design reports pass, and name their source", () => {
  const result = visualResult(ui, { reportShots: 3, prLink: false })
  expect(result).toMatchObject({ state: "pass" })
  expect(result?.summary).toContain("3 in .superpowers/design/reports")
})

test("a screenshot link in the PR body passes", () => {
  const result = visualResult(ui, { reportShots: 0, prLink: true })
  expect(result).toMatchObject({ state: "pass" })
  expect(result?.summary).toContain("PR link")
})

test("committed images, reports and a link together are all named", () => {
  const result = visualResult([...ui, file("shots/a.png", "added")], { reportShots: 2, prLink: true })
  expect(result?.summary).toBe("1 in the change, 2 in .superpowers/design/reports, PR link.")
})

test("no source at all fails, naming the three ways to pass", () => {
  const result = visualResult(ui, none)
  expect(result?.state).toBe("fail")
  expect(result?.summary).toContain(".superpowers/design/reports/")
  expect(result?.summary).toContain("PR")
})

test("evidence does not matter without a UI change", () => {
  expect(visualResult([file("src/a.ts")], { reportShots: 2, prLink: true })).toBeNull()
})

test("report folders: the branch as written and flattened, and the PR number", () => {
  expect(reportFolders("feat/visual-gate", 12)).toEqual(["feat/visual-gate", "feat-visual-gate", "12", "pr-12"])
  expect(reportFolders("main", null)).toEqual(["main"])
  expect(reportFolders(null, 7)).toEqual(["7", "pr-7"])
  expect(reportFolders("../x", null)).toEqual([])
})

test("a screenshot link: a URL about screenshots, a design report or an image", () => {
  expect(screenshotLink("Screenshots: https://example.com/screenshots/index.html")).toBe(true)
  expect(screenshotLink("see https://x.dev/a/design/reports/b/index.html")).toBe(true)
  expect(screenshotLink("![after](https://x.dev/after.png)")).toBe(true)
  expect(screenshotLink("see https://example.com/docs and screenshots are in the thread")).toBe(false)
  expect(screenshotLink("")).toBe(false)
})
