import { describe, expect, test } from "vitest"
import type { PathKind } from "../../src/server/shell/openPath.js"
import { findEditor, vsCodeCandidates } from "../../src/server/shell/vsCode.js"

const none: PathKind = async () => null

function only(found: string, kind: "file" | "directory"): PathKind {
  return async (target) => (target === found ? kind : null)
}

describe("vsCodeCandidates", () => {
  test("Windows: Code.exe in the user then the machine install, never code.cmd", () => {
    const candidates = vsCodeCandidates("win32", { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local", ProgramFiles: "C:\\Program Files" }, "C:\\Users\\u")
    expect(candidates.map((c) => c.editor)).toEqual([
      { command: "C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe", args: [] },
      { command: "C:\\Program Files\\Microsoft VS Code\\Code.exe", args: [] },
    ])
    expect(candidates.every((c) => !/\.cmd$/i.test(c.editor.command))).toBe(true)
  })

  test("Windows: ignores missing or non-drive locations", () => {
    expect(vsCodeCandidates("win32", { LOCALAPPDATA: "relative", ProgramFiles: "\\\\server\\share" }, "C:\\Users\\u")).toEqual([])
    expect(vsCodeCandidates("win32", {}, "C:\\Users\\u")).toEqual([])
  })

  test("macOS: open -a with the app name, probed in both Applications folders", () => {
    const candidates = vsCodeCandidates("darwin", {}, "/Users/u")
    expect(candidates.map((c) => c.probe)).toEqual(["/Applications/Visual Studio Code.app", "/Users/u/Applications/Visual Studio Code.app"])
    expect(candidates[0].editor).toEqual({ command: "open", args: ["-a", "Visual Studio Code"] })
  })

  test("Linux: code from absolute PATH entries only", () => {
    const candidates = vsCodeCandidates("linux", { PATH: "bin:/usr/local/bin::/usr/bin" }, "/home/u")
    expect(candidates.map((c) => c.editor)).toEqual([
      { command: "/usr/local/bin/code", args: [] },
      { command: "/usr/bin/code", args: [] },
    ])
  })
})

describe("findEditor", () => {
  const candidates = vsCodeCandidates("linux", { PATH: "/a:/b" }, "/home/u")

  test("takes the first candidate that exists as the right kind", async () => {
    expect(await findEditor(candidates, only("/b/code", "file"))).toEqual({ command: "/b/code", args: [] })
    expect(await findEditor(candidates, only("/a/code", "directory"))).toBeNull()
  })

  test("is null when nothing is found", async () => {
    expect(await findEditor(candidates, none)).toBeNull()
  })
})
