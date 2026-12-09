import assert from "node:assert/strict"
import { test } from "node:test"
import { branchItem, fileChangesLine, healthChip, panelAnswer } from "../lib/panel.mjs"
import { assessRisk, findHotspots } from "../lib/risk.mjs"
import { CHIP_TONES, checkPanel } from "./shapes.mjs"

const file = (path, base, head, status = "M") => ({ path, status, lang: "cs", base, head, headReasons: [] })
const calm = { files: [file("src/A.cs", 8, 8.2)], unscored: 0, hotspots: [], cycles: { found: [], checked: ["cs"], skipped: [] }, coverage: { state: "none" }, changedLines: 40, incomplete: [] }

test("assessRisk: low and merge-ready when nothing is wrong", () => {
  assert.deepEqual(assessRisk(calm), { tier: "low", reasons: ["No warning signs in these checks."], mergeReady: "yes" })
  assert.equal(assessRisk({ ...calm, incomplete: ["churn not read"] }).mergeReady, "not sure")
})

test("assessRisk: drops, poor files, big changes and thin coverage raise the tier", () => {
  assert.deepEqual(assessRisk({ ...calm, files: [file("src/A.cs", 8.1, 7.4)] }), { tier: "elevated", reasons: ["A.cs health 8.1 → 7.4"], mergeReady: "not sure" })
  assert.equal(assessRisk({ ...calm, files: [file("src/A.cs", 8.1, 6.2)] }).tier, "high")
  assert.equal(assessRisk({ ...calm, files: [file("src/A.cs", 4.2, 4.3)] }).reasons[0], "A.cs at health 4.3")
  assert.equal(assessRisk({ ...calm, changedLines: 1500 }).reasons[0], "large change (1500 lines)")
  assert.equal(assessRisk({ ...calm, coverage: { state: "measured", percent: 30 } }).tier, "high")
  assert.equal(assessRisk({ ...calm, coverage: { state: "measured", percent: 60 } }).tier, "elevated")
})

test("assessRisk: a new cycle is high risk and not merge-ready", () => {
  const risk = assessRisk({ ...calm, cycles: { found: [["src/a.ts", "src/b.ts", "src/a.ts"]], checked: ["js"], skipped: [] } })
  assert.deepEqual(risk, { tier: "high", reasons: ["new cycle a.ts → b.ts → a.ts"], mergeReady: "no" })
})

test("findHotspots: busy (top tenth, at least 5 commits) and under 7", () => {
  const churn = new Map([["src/A.cs", 12], ["src/B.cs", 12], ["src/C.cs", 3], ...Array.from({ length: 20 }, (_, k) => [`x${k}.cs`, 1])])
  const files = [file("src/A.cs", 6, 5.5), file("src/B.cs", 9, 9), file("src/C.cs", 3, 3)]
  assert.deepEqual(findHotspots(files, churn), [{ path: "src/A.cs", churn: 12, head: 5.5 }])
  assert.equal(assessRisk({ ...calm, hotspots: [{ path: "src/A.cs", churn: 12, head: 3.5 }] }).tier, "high")
})

test("fileChangesLine: worst first, new and removed files, kept within 200 characters", () => {
  assert.equal(fileChangesLine([file("a/Foo.cs", 8.1, 8.3), file("a/Bar.cs", 8.1, 7.4), file("n.ts", null, 9, "A"), file("d.py", 5, null, "D")]), "Bar.cs 8.1 → 7.4 · n.ts new 9.0 · d.py removed · Foo.cs 8.1 → 8.3")
  const many = Array.from({ length: 40 }, (_, k) => file(`src/LongFileName${k}.cs`, 8, 7))
  const line = fileChangesLine(many)
  assert.ok(line.length <= 200)
  assert.match(line, /\+\d+ more$/)
})

test("healthChip: mean before and after, toned by the change", () => {
  assert.deepEqual(healthChip([file("a", 8, 7.4), file("b", 6, 6)]), { label: "Health", text: "7.0 → 6.7", tone: "warn" })
  assert.deepEqual(healthChip([file("a", 8, 6.5)]), { label: "Health", text: "8.0 → 6.5", tone: "bad" })
  assert.deepEqual(healthChip([file("n", null, 9, "A")]), { label: "Health", text: "new files 9.0", tone: "ok" })
})

test("panelAnswer: Got6's panel shape, within its caps", () => {
  const risky = { ...calm, files: [file("src/A.cs", 8.1, 6.2)], cycles: { found: [], checked: [], skipped: ["Go (its compiler refuses cycles)"] }, unscored: 2 }
  const results = [
    { repo: "app", branch: "feature/a", base: "origin/main", analysis: calm, risk: assessRisk(calm) },
    { repo: "app", branch: "fix/b", base: "origin/main", analysis: risky, risk: assessRisk(risky) },
    { repo: "other-repo-with-a-very-long-name", branch: "c", error: "No common history with main." },
  ]
  const answer = panelAnswer(results, { quiet: 2, left: 1 })
  checkPanel(answer)
  assert.equal(answer.note, "2 branches with no changes left out; 1 more not checked (cap)")
  const [low, high, broken] = answer.items
  assert.equal(low.group, "low")
  assert.deepEqual(low.chips.slice(0, 2), [{ label: "Risk", text: "low", tone: "ok" }, { label: "Merge-ready", text: "yes", tone: "ok" }])
  assert.deepEqual(low.chips.at(-1), { label: "Coverage", text: "not measured", tone: "muted" })
  assert.equal(high.group, "high")
  assert.equal(high.tone, "bad")
  assert.equal(high.lines[1], "Why high: A.cs health 8.1 → 6.2")
  assert.match(high.lines[2], /Cycles not checked for Go/)
  assert.deepEqual(high.chips[4], { label: "Cycles", text: "not checked", tone: "muted" })
  assert.equal(broken.group, "problems")
  assert.ok(broken.kind.length <= 20)
  for (const item of answer.items) for (const chip of item.chips) assert.ok(CHIP_TONES.includes(chip.tone))
})

test("branchItem: a detached head is named so", () => {
  assert.equal(branchItem({ repo: "app", branch: null, base: "main", analysis: calm, risk: assessRisk(calm) }).title, "(detached)")
})
