import { readFileSync } from "node:fs"
import { expect, test } from "vitest"
import { helperTitle } from "../../web/src/helperNodes.js"

const source = readFileSync("web/src/Satellites.tsx", "utf8")

test("helper nodes draw no text label; the task is only in the hover title", () => {
  expect(source).not.toContain("lg-sat-label")
  expect(source).not.toContain("node.label")
  expect(source).toContain("<title>{node.title}</title>")
  const task = "Rebuild public docs and examples for the release"
  expect(helperTitle({ task, type: "Explore" })).toContain(task)
})
