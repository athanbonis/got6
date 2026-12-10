import { expect, test } from "vitest"
import { guidanceKindName, guidanceSourceText, parseGuidanceView, WORKFLOW_PACK_NOTE } from "../../web/src/workflowPackApi.js"

test("the view is read only when every field has the right shape", () => {
  const body = { pack: true, source: "detected", perEngine: [{ kind: "claude", text: "Do x.", delivered: true }, { kind: "kimi", text: "Do x.", delivered: false }] }
  expect(parseGuidanceView(body)).toEqual(body)
  expect(parseGuidanceView({ ...body, source: "guess" })).toBeNull()
  expect(parseGuidanceView({ ...body, pack: "yes" })).toBeNull()
  expect(parseGuidanceView({ ...body, perEngine: [{ kind: "claude", text: 1, delivered: true }] })).toBeNull()
  expect(parseGuidanceView(null)).toBeNull()
})

test("names and notes are short and say when the switch applies", () => {
  expect(guidanceKindName("codex")).toBe("Codex")
  expect(guidanceKindName("other")).toBe("other")
  expect(guidanceSourceText("set")).toBeNull()
  expect(guidanceSourceText("detected")).toContain(".superpowers")
  expect(guidanceSourceText("default")).toBe("Off by default.")
  expect(WORKFLOW_PACK_NOTE).toContain("next starts or resumes")
})
