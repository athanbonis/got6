import { describe, expect, it } from "vitest"
import { checkAccountLabel, isAccountId, pickAccount, resolveAccountId, signInLine, signInShell } from "../../src/shared/accounts.js"

const NOW = 1000
const full = (id: string | null) => ({ id, windows: [{ percent: 100, resetsAt: NOW + 5 }, null] })
const reset = (id: string | null) => ({ id, windows: [{ percent: 100, resetsAt: NOW - 5 }, null] })

describe("labels and ids", () => {
  it("cleans a label and refuses empty, default, long and used ones", () => {
    expect(checkAccountLabel("  Work  ", [])).toBe("Work")
    expect(checkAccountLabel("", [])).toBeNull()
    expect(checkAccountLabel("Default", [])).toBeNull()
    expect(checkAccountLabel("work", ["Work"])).toBeNull()
    expect(checkAccountLabel("x".repeat(41), [])).toBeNull()
    expect(checkAccountLabel(5, [])).toBeNull()
  })
  it("accepts only plain ids, so an id is never a path", () => {
    expect(isAccountId("a1b2c3d4")).toBe(true)
    for (const bad of ["..", "../x", "a/b", "ABC123", "", "a b c d e f"]) expect(isAccountId(bad)).toBe(false)
  })
})

describe("resolveAccountId", () => {
  const all = () => true
  it("agent, then space, then default", () => {
    expect(resolveAccountId({ agent: "aaaaaa", space: "bbbbbb" }, all)).toBe("aaaaaa")
    expect(resolveAccountId({ agent: null, space: "bbbbbb" }, all)).toBe("bbbbbb")
    expect(resolveAccountId({ agent: null, space: null }, all)).toBeNull()
  })
  it("the lead stays on the default unless set itself", () => {
    expect(resolveAccountId({ agent: null, space: "bbbbbb", lead: true }, all)).toBeNull()
    expect(resolveAccountId({ agent: "aaaaaa", space: null, lead: true }, all)).toBe("aaaaaa")
  })
  it("a space can choose the usual login over the default", () => {
    expect(resolveAccountId({ agent: null, space: "usual", global: "cccccc" }, all)).toBeNull()
    expect(resolveAccountId({ agent: "aaaaaa", space: "usual", global: "cccccc" }, all)).toBe("aaaaaa")
    expect(resolveAccountId({ agent: null, space: null, global: "cccccc" }, all)).toBe("cccccc")
    expect(resolveAccountId({ agent: null, space: "usual", global: "cccccc", lead: true }, all)).toBe("cccccc")
  })
  it("skips a choice that is no longer usable", () => {
    expect(resolveAccountId({ agent: "aaaaaa", space: "bbbbbb" }, (id) => id === "bbbbbb")).toBe("bbbbbb")
    expect(resolveAccountId({ agent: "aaaaaa", space: "bbbbbb" }, () => false)).toBeNull()
  })
})

describe("pickAccount", () => {
  const order = [null, "aaaaaa", "bbbbbb"]
  it("keeps the chosen one when it is not full, or its reading is unknown", () => {
    expect(pickAccount("aaaaaa", order, [], NOW)).toEqual({ id: "aaaaaa", moved: false })
    expect(pickAccount(null, order, [{ id: null, windows: [{ percent: 99, resetsAt: NOW + 5 }, null] }], NOW)).toEqual({ id: null, moved: false })
  })
  it("moves to the next usable account in list order", () => {
    expect(pickAccount(null, order, [full(null), full("aaaaaa")], NOW)).toEqual({ id: "bbbbbb", moved: true })
    expect(pickAccount("aaaaaa", order, [full("aaaaaa")], NOW)).toEqual({ id: null, moved: true })
  })
  it("goes back after the reset", () => {
    expect(pickAccount(null, order, [reset(null)], NOW)).toEqual({ id: null, moved: false })
  })
  it("all full: the chosen one", () => {
    expect(pickAccount("aaaaaa", order, [full(null), full("aaaaaa"), full("bbbbbb")], NOW)).toEqual({ id: "aaaaaa", moved: false })
  })
})

describe("signInLine", () => {
  const run = { command: "claude", env: { CLAUDE_CONFIG_DIR: "C:\\Users\\me\\.got6\\accounts\\claude\\abc123" } }
  it("PowerShell on Windows, sh-style elsewhere", () => {
    expect(signInShell("win32")).toBe("powershell")
    expect(signInShell("darwin")).toBe("posix")
    expect(signInShell("linux")).toBe("posix")
    expect(signInLine(run, "powershell")).toBe('$env:CLAUDE_CONFIG_DIR="C:\\Users\\me\\.got6\\accounts\\claude\\abc123"; claude')
    expect(signInLine({ command: "claude", env: { CLAUDE_CONFIG_DIR: "/home/me/.got6/accounts/claude/abc123" } }, "posix")).toBe('CLAUDE_CONFIG_DIR="/home/me/.got6/accounts/claude/abc123" claude')
  })
  it("a value with characters special in double quotes is single-quoted, so nothing in it runs", () => {
    expect(signInLine({ command: "claude", env: { X: "C:\\a$b`c'd" } }, "powershell")).toBe("$env:X='C:\\a$b`c''d'; claude")
    expect(signInLine({ command: "claude", env: { X: "/a/$(rm -rf ~)/it's" } }, "posix")).toBe("X='/a/$(rm -rf ~)/it'\\''s' claude")
  })
  it("names that are not plain variable names are left out", () => {
    expect(signInLine({ command: "claude", env: { "A;B": "x", OK: "y" } }, "posix")).toBe('OK="y" claude')
  })
})
