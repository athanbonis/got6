import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { artifactFrom, artifactTitle, checkArtifact, planSteps, type PlanArtifact } from "../../src/shared/artifactSchema.js"

const REPORT = {
  type: "report",
  title: "Usage chart is ready to merge",
  summary: "Works on desktop and phone; one unrelated flaky test.",
  tags: [{ t: "Tests pass", tone: "ok" }],
  callouts: [{ tone: "needs", title: "Needs you", text: "Merge PR #179." }],
  stats: [{ label: "Tests", value: "412", delta: "+9", good: true }, { label: "Files", value: "3" }],
  sections: [{ title: "What changed", bullets: ["Chart shows 7 days."] }],
  table: { caption: "Checks", columns: ["Check", "Result"], numeric: [1], rows: [["Typecheck", { pill: "Pass", tone: "ok" }]] },
}
const COMPARE = { type: "compare", title: "Empty tab", options: [{ name: "A", pros: ["Simple"] }, { name: "B", pick: true, tone: "ok", tag: "Best", cons: ["A button"] }] }
const DECISION = { type: "decision", question: "Merge PR #179 now?", recommend: "yes", options: [{ id: "yes", label: "Merge now", why: "Flaky test." }, { id: "no", label: "Not yet" }] }
const PLAN = { type: "plan", title: "Visual checks", waiting: "OK to run Chromium?", steps: [{ title: "Rules", status: "done" }, { title: "Runner", detail: "Two widths.", status: "doing" }] }

const errorsOf = (value: unknown): string[] => {
  const checked = checkArtifact(value)
  return checked.ok ? [] : checked.errors
}

describe("good artifacts", () => {
  it.each([REPORT, COMPARE, DECISION, PLAN])("takes a %#th sample", (sample) => {
    expect(checkArtifact(sample).ok).toBe(true)
  })
  it("reads titles for a chip", () => {
    expect(artifactTitle(DECISION as never)).toBe("Merge PR #179 now?")
    expect(artifactTitle(PLAN as never)).toBe("Visual checks")
  })
  it("artifactFrom is null for anything that does not fit, and never throws", () => {
    expect(artifactFrom(PLAN)).not.toBeNull()
    expect(artifactFrom({ type: "plan" })).toBeNull()
    expect(artifactFrom("x")).toBeNull()
    expect(artifactFrom(null)).toBeNull()
  })
})

describe("each error class names its path", () => {
  it("required: a missing key", () => {
    expect(errorsOf({ ...REPORT, stats: [REPORT.stats[0], { label: "Files" }] })).toEqual(["stats[1].value: required"])
    expect(errorsOf({ type: "report", sections: REPORT.sections })).toEqual(["title: required"])
  })
  it("wrong type of value", () => {
    expect(errorsOf({ ...REPORT, title: 5 })).toEqual(["title: must be text, got a number"])
    expect(errorsOf({ ...REPORT, stats: "many" })).toEqual(["stats: must be a list, got a string"])
    expect(errorsOf({ ...REPORT, stats: [{ label: "a", value: "1", good: "yes" }] })).toEqual(["stats[0].good: must be true or false, got a string"])
    expect(errorsOf("report")).toEqual(["(artifact): must be an object, got a string"])
    expect(errorsOf([])).toEqual(["(artifact): must be an object, got a list"])
  })
  it("enum: tones and statuses", () => {
    expect(errorsOf({ ...REPORT, tags: [{ t: "x", tone: "red" }] })).toEqual(['tags[0].tone: must be one of ok, warn, needs, idle (got "red")'])
    expect(errorsOf({ ...PLAN, steps: [{ title: "a", status: "great" }] })[0]).toMatch(/^steps\[0\]\.status: must be one of done, doing, blocked, todo/)
  })
  it("the type itself", () => {
    expect(errorsOf({ type: "pr-review" })).toEqual(["type: must be one of report, compare, decision, plan"])
    expect(errorsOf({})).toEqual(["type: must be one of report, compare, decision, plan"])
  })
  it("unknown keys are errors, also nested", () => {
    expect(errorsOf({ ...PLAN, html: "<b>x</b>" })).toEqual(["html: unknown key (allowed: title, summary, waiting, steps, groups)"])
    expect(errorsOf({ ...DECISION, options: [{ id: "a", label: "A", color: "red" }, DECISION.options[1]] })[0]).toBe("options[0].color: unknown key (allowed: id, label, why)")
  })
  it("empty text", () => {
    expect(errorsOf({ ...REPORT, summary: "  " })).toEqual(["summary: must not be empty"])
  })
  it("a null for an optional key counts as left out", () => {
    expect(checkArtifact({ ...REPORT, summary: null }).ok).toBe(true)
  })
})

describe("the kit's limits", () => {
  const words = (n: number): string => Array.from({ length: n }, () => "word").join(" ")
  it("summary and bullets are limited in words", () => {
    expect(errorsOf({ ...REPORT, summary: words(26) })).toEqual(["summary: at most 25 words (has 26)"])
    expect(checkArtifact({ ...REPORT, summary: words(25) }).ok).toBe(true)
    expect(errorsOf({ ...REPORT, sections: [{ title: "t", bullets: [words(16)] }] })).toEqual(["sections[0].bullets[0]: at most 15 words (has 16)"])
  })
  it("title is limited", () => {
    expect(errorsOf({ ...PLAN, title: words(13) })).toEqual(["title: at most 12 words (has 13)"])
  })
  it("at most 6 sections, 4 stats, 7 table rows", () => {
    const section = { title: "s", text: "t" }
    expect(errorsOf({ ...REPORT, sections: Array(7).fill(section) })).toEqual(["sections: at most 6 items (has 7)"])
    expect(errorsOf({ ...REPORT, stats: Array(5).fill({ label: "a", value: "1" }) })).toEqual(["stats: at most 4 items (has 5)"])
    const rows = Array(8).fill(["a", "b"])
    expect(errorsOf({ ...REPORT, table: { columns: ["x", "y"], rows } })).toEqual(["table.rows: at most 7 items (has 8)"])
  })
  it("table rows match the columns", () => {
    expect(errorsOf({ ...REPORT, table: { columns: ["x", "y"], rows: [["a"]] } })).toEqual(["table.rows[0]: needs 2 cells to match columns (has 1)"])
  })
  it("at most 5 steps per plan group, and steps or groups, not both", () => {
    const steps = Array.from({ length: 6 }, (_, i) => ({ title: `s${i}`, status: "todo" }))
    expect(errorsOf({ type: "plan", title: "p", steps })).toEqual(["steps: at most 5 items (has 6)"])
    expect(errorsOf({ type: "plan", title: "p", groups: [{ title: "g", steps }] })).toEqual(["groups[0].steps: at most 5 items (has 6)"])
    expect(errorsOf({ type: "plan", title: "p", steps: steps.slice(0, 2), groups: [{ steps: steps.slice(0, 1) }] })).toEqual(["steps: send either steps or groups, one of them"])
    expect(errorsOf({ type: "plan", title: "p" })).toEqual(["steps: send either steps or groups, one of them"])
  })
  it("plan groups flatten in order, the title on the first step", () => {
    const plan = { type: "plan", title: "p", groups: [{ title: "Build", steps: [{ title: "a", status: "done" }, { title: "b", status: "todo" }] }, { steps: [{ title: "c", status: "todo" }] }] }
    expect(checkArtifact(plan).ok).toBe(true)
    expect(planSteps(plan as PlanArtifact).map((entry) => [entry.group, entry.step.title])).toEqual([["Build", "a"], [undefined, "b"], [undefined, "c"]])
  })
  it("two to four options", () => {
    expect(errorsOf({ ...COMPARE, options: [{ name: "A" }] })).toEqual(["options: needs at least 2 items (has 1)"])
    expect(errorsOf({ ...DECISION, recommend: undefined, options: Array(5).fill(0).map((_, i) => ({ id: `i${i}`, label: `L${i}` })) })).toEqual(["options: at most 4 items (has 5)"])
  })
  it("a report needs some content", () => {
    expect(errorsOf({ type: "report", title: "Empty" })).toEqual(["(report): add at least one of stats, sections, table, callouts"])
  })
  it("one pick in a comparison; unique ids and a real recommend in a decision", () => {
    expect(errorsOf({ ...COMPARE, options: [{ name: "A", pick: true }, { name: "B", pick: true }] })).toEqual(["options: only one option may have pick: true"])
    expect(errorsOf({ ...DECISION, options: [{ id: "a", label: "A" }, { id: "a", label: "B" }], recommend: undefined })).toEqual(['options[1].id: duplicate id "a"'])
    expect(errorsOf({ ...DECISION, recommend: "maybe" })).toEqual(["recommend: must match an option id (yes, no)"])
  })
  it("never more than 12 errors", () => {
    const bad = { type: "report", title: 1, summary: 1, stats: Array(4).fill({}), sections: Array(6).fill({}), junk1: 1, junk2: 1, junk3: 1 }
    expect(errorsOf(bad)).toHaveLength(12)
  })
})

describe("the research's sloppy and broken inputs", () => {
  const dir = "/home/abonis/Got6/spaces/lead-desk/visuals-research/prototypes/data"
  it("a weaker model's essay-length strings are refused with word counts, not drawn", () => {
    const sloppy = { type: "report", title: "Refactor everything in the search index module to use the new tokenizer and also rename a lot of internal helpers for consistency", summary: Array(60).fill("keeps going").join(" "), sections: [{ title: "x", bullets: [Array(50).fill("long").join(" ")] }] }
    const errors = errorsOf(sloppy)
    expect(errors[0]).toMatch(/^title: at most 12 words/)
    expect(errors).toContain("summary: at most 25 words (has 120)")
    expect(errors.some((error) => error.startsWith("sections[0].bullets[0]: at most 15 words"))).toBe(true)
  })
  it("the old pr-review shape is refused: its type is not one of ours", () => {
    expect(errorsOf({ type: "pr-review", title: "Broken example", verdict: { state: "great" }, files: [{ add: "many" }] })).toEqual(["type: must be one of report, compare, decision, plan"])
  })
  it("the same payload with a good type shows each wrong field", () => {
    expect(errorsOf({ type: "report", title: "Broken example", verdict: { state: "great" }, files: [{ add: "many" }] })).toEqual([
      "verdict: unknown key (allowed: title, summary, tags, callouts, stats, sections, table)",
      "files: unknown key (allowed: title, summary, tags, callouts, stats, sections, table)",
      "(report): add at least one of stats, sections, table, callouts",
    ])
  })
  it.runIf(existsFile(`${dir}/plan.json`))("the research's plan.json is the old shape and is refused clearly", () => {
    const old: unknown = JSON.parse(readFileSync(`${dir}/plan.json`, "utf8"))
    expect(checkArtifact(old).ok).toBe(false)
  })
})

function existsFile(file: string): boolean {
  try {
    readFileSync(file)
    return true
  } catch {
    return false
  }
}
