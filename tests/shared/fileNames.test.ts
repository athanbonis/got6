import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// macOS and Windows ignore case in file names, and an import of "./Name.js" finds Name.ts and Name.tsx alike. So
// SetupTools.tsx next to setupTools.ts is one module there, and the typecheck fails. CI is usually Linux only, so check here.
const SCRIPT = /(\.d)?\.([cm]?[jt]s|[jt]sx)$/

function clashes(paths: readonly string[]): string[][] {
  const groups = new Map<string, Set<string>>()
  const add = (key: string, name: string) => groups.set(key, (groups.get(key) ?? new Set()).add(name))
  for (const file of paths) {
    const parts = file.split("/")
    // Folders too: two spellings of one folder are one folder there.
    for (let n = 1; n < parts.length; n++) add(parts.slice(0, n).join("/").toLowerCase(), parts.slice(0, n).join("/"))
    add(file.toLowerCase(), file)
    if (SCRIPT.test(file)) add(`module:${file.replace(SCRIPT, "").toLowerCase()}`, file)
  }
  return [...groups.values()].filter((group) => group.size > 1).map((group) => [...group].sort())
}

describe("file names", () => {
  it("finds names that clash on macOS and Windows", () => {
    expect(clashes(["web/SetupTools.tsx", "web/setupTools.ts"])).toEqual([["web/SetupTools.tsx", "web/setupTools.ts"]])
    expect(clashes(["a/One.css", "a/one.css"])).toEqual([["a/One.css", "a/one.css"]])
    expect(clashes(["Docs/a.md", "docs/b.md"])).toEqual([["Docs", "docs"]])
    expect(clashes(["web/Panel.tsx", "web/panel.css", "web/panelView.ts"])).toEqual([])
  })

  it("has none in the repo", () => {
    const root = fileURLToPath(new URL("../..", import.meta.url))
    const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean)
    expect(files.length).toBeGreaterThan(100)
    expect(clashes(files)).toEqual([])
  })
})
