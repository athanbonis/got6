import assert from "node:assert/strict"
import { test } from "node:test"
import { components, newCycles } from "../lib/cycles.mjs"
import { buildGraph, csUsings, jsSpecifiers, pyImports, resolveJs, resolvePy } from "../lib/imports.mjs"

const graph = (edges) => {
  const g = new Map()
  for (const [from, to] of edges) {
    if (!g.has(from)) g.set(from, new Set())
    g.get(from).add(to)
  }
  return g
}

test("jsSpecifiers: runtime imports only, not type-only, comments or dynamic ones", () => {
  const text = `import { a } from "./a.js"
import type { T } from "./types.js"
export { b } from './b'
export type { U } from "./u.js"
import "./side.css"
const c = require("./c")
// import x from "./commented.js"
const lazy = await import("./lazy.js")
`
  assert.deepEqual(jsSpecifiers(text), ["./a.js", "./b", "./side.css", "./c"])
})

test("resolveJs: .js written for .ts, folders with index, packages ignored", () => {
  const files = new Set(["src/a.ts", "src/b/index.tsx", "src/c.js"])
  assert.equal(resolveJs("src/x.ts", "./a.js", files), "src/a.ts")
  assert.equal(resolveJs("src/x.ts", "./b", files), "src/b/index.tsx")
  assert.equal(resolveJs("src/deep/x.ts", "../c.js", files), "src/c.js")
  assert.equal(resolveJs("src/x.ts", "react", files), null)
})

test("pyImports and resolvePy: relative and absolute, column 0 only", () => {
  const text = "from . import b\nfrom .sub.c import thing\nimport pkg.d as d\ndef f():\n    from . import lazy\n"
  const entries = pyImports(text)
  assert.equal(entries.length, 3)
  const files = new Set(["pkg/a.py", "pkg/b.py", "pkg/sub/c.py", "pkg/d.py", "pkg/lazy.py"])
  assert.deepEqual(entries.flatMap((entry) => resolvePy("pkg/a.py", entry, files)), ["pkg/b.py", "pkg/sub/c.py", "pkg/d.py"])
})

test("csUsings: plain and global usings, aliases; not using static or using statements", () => {
  const text = "using System;\nglobal using App.Data;\nusing Db = App.Data.Sql;\nusing static App.Util;\nusing (var x = Open()) { }\n"
  assert.deepEqual(csUsings(text), ["System", "App.Data", "App.Data.Sql"])
})

test("components: one group per cycle", () => {
  const groups = components(graph([["a", "b"], ["b", "c"], ["c", "a"], ["c", "d"]]))
  assert.equal(groups.get("a"), groups.get("b"))
  assert.equal(groups.get("a"), groups.get("c"))
  assert.notEqual(groups.get("a"), groups.get("d"))
})

test("newCycles: a cycle the change closes is named through the new edge; an old one is not reported", () => {
  const base = graph([["a.ts", "b.ts"], ["b.ts", "c.ts"], ["x.ts", "y.ts"], ["y.ts", "x.ts"]])
  const head = graph([["a.ts", "b.ts"], ["b.ts", "c.ts"], ["c.ts", "a.ts"], ["x.ts", "y.ts"], ["y.ts", "x.ts"]])
  assert.deepEqual(newCycles(head, base, new Set(["c.ts", "x.ts"])), [["c.ts", "a.ts", "b.ts", "c.ts"]])
  assert.deepEqual(newCycles(head, head, new Set(["c.ts"])), [])
  // A cycle among files the change did not touch is not the change's.
  assert.deepEqual(newCycles(head, base, new Set(["x.ts"])), [])
})

test("buildGraph: C# namespaces, a new using closes a namespace cycle", () => {
  const base = new Map([
    ["Core/A.cs", "namespace App.Core;\nusing App.Data;\nclass A {}"],
    ["Data/B.cs", "namespace App.Data { class B {} }"],
  ])
  const head = new Map([...base, ["Data/B.cs", "using App.Core.Models;\nnamespace App.Data { class B {} }"]])
  const before = buildGraph("cs", base)
  const after = buildGraph("cs", head)
  const changed = new Set(after.nodesOf.get("Data/B.cs"))
  assert.deepEqual(newCycles(after.graph, before.graph, changed), [["App.Data", "App.Core", "App.Data"]])
})
