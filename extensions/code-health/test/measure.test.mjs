import assert from "node:assert/strict"
import { test } from "node:test"
import { languageOf } from "../lib/languages.mjs"
import { classifyHeader, duplicatedLines, measureSource } from "../lib/measure.mjs"
import { stripSource } from "../lib/strip.mjs"

test("languageOf: the five families, generated and vendored files left out", () => {
  assert.equal(languageOf("src/a.tsx"), "js")
  assert.equal(languageOf("src/A.cs"), "cs")
  assert.equal(languageOf("pkg/a.py"), "py")
  assert.equal(languageOf("cmd/main.go"), "go")
  assert.equal(languageOf("src/Main.java"), "java")
  assert.equal(languageOf("README.md"), null)
  assert.equal(languageOf("types/x.d.ts"), null)
  assert.equal(languageOf("node_modules/x/index.js"), null)
  assert.equal(languageOf("web/app.min.js"), null)
})

test("stripSource: comments and string contents go, line breaks stay", () => {
  const js = 'const a = "{ // not a comment }" // gone\n/* x\n{ */ const b = `t{\n}`\n'
  const out = stripSource(js, "js")
  assert.equal(out.split("\n").length, js.split("\n").length)
  assert.ok(!out.includes("gone") && !out.includes("not a comment"))
  assert.equal((out.match(/[{}]/g) ?? []).length, 0)
  assert.equal(stripSource('x = "a#b"  # note\ny = """\n{\n"""\n', "py"), 'x = ""  \ny = """\n\n"""\n')
  assert.equal(stripSource('var p = @"C:\\dir\\" + "a\\"b";', "cs"), 'var p = @"" + "";')
  assert.equal(stripSource('import x from "./a.js" // c', "js", { keepStrings: true }), 'import x from "./a.js" ')
})

test("classifyHeader: functions, control blocks and the rest", () => {
  assert.deepEqual(classifyHeader("export async function load(a, b: Map<string, number>)"), { kind: "function", name: "load", params: 2 })
  assert.deepEqual(classifyHeader("public Foo(int a, int b) : base(a)"), { kind: "function", name: "Foo", params: 2 })
  assert.deepEqual(classifyHeader("private static async Task<int> Run(string x)"), { kind: "function", name: "Run", params: 1 })
  assert.deepEqual(classifyHeader("const go = async (a, b, c) =>"), { kind: "function", name: "go", params: 3 })
  assert.deepEqual(classifyHeader("items.map((x) =>"), { kind: "function", name: "(anonymous)", params: 1 })
  assert.deepEqual(classifyHeader("func (s *Server) Handle(w http.ResponseWriter, r *http.Request) error"), { kind: "function", name: "Handle", params: 2 })
  assert.deepEqual(classifyHeader("public void run() throws IOException"), { kind: "function", name: "run", params: 0 })
  assert.deepEqual(classifyHeader("render(): string"), { kind: "function", name: "render", params: 0 })
  assert.equal(classifyHeader("if (a && b)").kind, "control")
  assert.equal(classifyHeader("else if (x)").kind, "control")
  assert.equal(classifyHeader("catch (e)").kind, "control")
  assert.equal(classifyHeader("export class Store extends Base").kind, "other")
  assert.equal(classifyHeader("const x =").kind, "other")
  assert.equal(classifyHeader("foo(").kind, "other")
  assert.equal(classifyHeader("@Component(").kind, "other")
})

const ts = `export function small(a) {
  return a + 1
}

export function nested(a, b, c, d, e, f) {
  for (const x of a) {
    if (x) {
      while (b) {
        try {
          if (c) {
            d()
          }
        } catch (e) {
          f()
        }
      }
    }
  }
}
`

test("measureSource: brace languages give each function's length, nesting and parameters", () => {
  const m = measureSource(ts, "js")
  assert.deepEqual(m.functions.map(({ name, length, depth, params }) => ({ name, length, depth, params })), [
    { name: "small", length: 3, depth: 0, params: 1 },
    { name: "nested", length: 15, depth: 5, params: 6 },
  ])
  assert.equal(m.codeLines, 18)
})

test("measureSource: C# methods inside a class and namespace", () => {
  const cs = `namespace App.Core
{
    public class Calc
    {
        public int Add(int a, int b)
        {
            if (a > 0)
            {
                return a + b;
            }
            return b;
        }
    }
}
`
  const [add] = measureSource(cs, "cs").functions
  assert.deepEqual({ name: add.name, start: add.start, length: add.length, depth: add.depth, params: add.params }, { name: "Add", start: 5, length: 8, depth: 1, params: 2 })
})

test("measureSource: Python functions by indentation, with nesting and parameters", () => {
  const py = `import os

class Store:
    def save(self, key, value,
             ttl=None):
        if key:
            for item in value:
                with open(item) as f:
                    f.write("x")
        return None

def top():
    pass
`
  const fns = measureSource(py, "py").functions
  assert.deepEqual(fns.map(({ name, start, end, depth, params }) => ({ name, start, end, depth, params })), [
    { name: "save", start: 4, end: 10, depth: 3, params: 3 },
    { name: "top", start: 12, end: 13, depth: 0, params: 0 },
  ])
})

test("duplicatedLines: a block of six repeated lines counts both copies; seven same lines in a row do not", () => {
  const block = ["total += a.price", "total -= a.discount", "log(total)", "check(total)", "save(total)", "send(total)"]
  const lines = [...block, "other()", ...block]
  assert.deepEqual(duplicatedLines(lines), { significant: 13, duplicated: 12 })
  assert.equal(duplicatedLines(Array(7).fill("x.push(1)")).duplicated, 0)
  assert.equal(duplicatedLines(["}", "}", "import a", ...block]).duplicated, 0)
})
