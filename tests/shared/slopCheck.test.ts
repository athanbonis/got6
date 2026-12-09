import { expect, test } from "vitest"
import { slopFindings, slopResult } from "../../src/shared/slopCheck.js"

const diff = (...added: string[]): string => ["@@ -1,1 +1,9 @@", " keep", ...added.map((line) => `+${line}`)].join("\n")
const kinds = (path: string, text: string): string[] => slopFindings([{ path, text }]).map((finding) => finding.kind)

test("leftover debug prints in code are found, not in tests or docs", () => {
  expect(kinds("src/a.ts", diff("console.log(user)", "debugger"))).toEqual(["debug"])
  expect(slopFindings([{ path: "src/a.ts", text: diff("console.log(1)", "debugger") }])[0]?.count).toBe(2)
  expect(kinds("tests/a.test.ts", diff("console.log(user)"))).toEqual([])
  expect(kinds("README.md", diff("console.log(user)"))).toEqual([])
  expect(kinds("src/a.py", diff("print(x)"))).toEqual(["debug"])
})

test("a removed debug print is not slop", () => {
  expect(kinds("src/a.ts", ["@@ -1,2 +1,1 @@", "-console.log(1)", " keep"].join("\n"))).toEqual([])
})

test("a block of commented-out code is found, a prose comment is not", () => {
  expect(kinds("src/a.ts", diff("// const a = 1;", "// const b = 2;", "// run(a, b);"))).toEqual(["commented"])
  expect(kinds("src/a.ts", diff("// This explains why we wait", "// for the queue to drain, which", "// takes a moment"))).toEqual([])
})

test("TODO and FIXME added are found", () => {
  expect(kinds("src/a.ts", diff("// TODO: handle errors", "const a = 1"))).toEqual(["todo"])
  expect(kinds("src/a.ts", diff("# FIXME later"))).toEqual(["todo"])
})

test("placeholder text is found in code but not in docs", () => {
  expect(kinds("src/a.ts", diff('const key = "your-api-key"'))).toEqual(["placeholder"])
  expect(kinds("src/a.ts", diff("const t = 'Lorem ipsum dolor'"))).toEqual(["placeholder"])
  expect(kinds("README.md", diff("Set your-api-key in the env"))).toEqual([])
})

test("a comment that restates the next line is found", () => {
  expect(kinds("src/a.ts", diff("// Get the user", "const user = await getUser(id)"))).toEqual(["redundant"])
  expect(kinds("src/a.ts", diff("// Retry once: the API drops the first call after idle", "const user = await getUser(id)"))).toEqual([])
})

test("a whole file that was only reformatted is found", () => {
  const removed = Array.from({ length: 40 }, (_, index) => `-  const value${index} = ${index};`)
  const added = Array.from({ length: 40 }, (_, index) => `+    const value${index}   =  ${index};`)
  expect(kinds("src/a.ts", ["@@ -1,40 +1,40 @@", ...removed, ...added].join("\n"))).toEqual(["reformat"])
  const edited = Array.from({ length: 40 }, (_, index) => `+  const other${index} = ${index};`)
  expect(kinds("src/a.ts", ["@@ -1,40 +1,40 @@", ...removed, ...edited].join("\n"))).toEqual([])
})

test("the result passes when clean and only ever warns", () => {
  expect(slopResult([])).toEqual({ state: "pass", summary: "No slop found" })
  const result = slopResult(slopFindings([{ path: "src/a.ts", text: diff("console.log(1)", "console.log(2)", "// TODO x") }]))
  expect(result.state).toBe("warn")
  expect(result.summary).toBe("2 debug prints, 1 TODO")
})
