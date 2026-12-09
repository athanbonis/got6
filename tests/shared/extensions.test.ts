import { describe, expect, test } from "vitest"
import { httpsLink } from "../../src/shared/panelText.js"
import { isActionAnswer, isActionInput, isPanelsView, isSetupResult, parseManifest, parsePanelAnswer, parseSetupAnswer } from "../../src/shared/extensions.js"

const manifest = {
  api: 1,
  name: "sample",
  version: "0.1.0",
  description: "A sample",
  needs: { programs: ["tool"] },
  commands: { items: ["node", "bin/items.mjs"], status: ["tool", "status"], local: ["./bin/tool"], prepare: ["node", "bin/prepare.mjs"] },
  contributes: {
    panels: [{ id: "items", title: "My items", command: "items", refreshSeconds: 10 }],
    actions: [{ id: "fix", label: "Fix", command: "prepare", timeoutSeconds: 999 }],
    settings: [{ id: "root", label: "Folder it clones into", type: "folder" }],
    jobs: [{ id: "x" }],
  },
}

describe("parseManifest", () => {
  test("reads a good one, with the 60 s refresh floor, actions, settings and later contribution points listed as unused", () => {
    const parsed = parseManifest(manifest)
    expect(parsed).toEqual({
      ok: true,
      value: {
        name: "sample",
        version: "0.1.0",
        description: "A sample",
        programs: ["tool"],
        commands: manifest.commands,
        panels: [{ id: "items", title: "My items", command: "items", refreshSeconds: 60, timeoutSeconds: 30 }],
        actions: [{ id: "fix", label: "Fix", command: "prepare", timeoutSeconds: 180 }],
        settings: [{ id: "root", label: "Folder it clones into", type: "folder" }],
        setup: null,
        unused: ["jobs"],
      },
    })
  })

  test("setup: names a declared command; label defaults to Set up; timeout up to 10 minutes", () => {
    const parsed = parseManifest({ ...manifest, contributes: { setup: { command: "prepare", timeoutSeconds: 9999 } } })
    expect(parsed.ok && parsed.value.setup).toEqual({ label: "Set up", command: "prepare", timeoutSeconds: 600 })
    const labelled = parseManifest({ ...manifest, contributes: { setup: { command: "prepare", label: "Connect" } } })
    expect(labelled.ok && labelled.value.setup).toEqual({ label: "Connect", command: "prepare", timeoutSeconds: 30 })
    expect(parseManifest({ ...manifest, contributes: { setup: { command: "nope" } } }).ok).toBe(false)
    expect(parseManifest({ ...manifest, contributes: { setup: { command: "prepare", label: "" } } }).ok).toBe(false)
  })

  test("caps a panel's timeout at 3 minutes", () => {
    const parsed = parseManifest({ ...manifest, contributes: { panels: [{ id: "items", title: "Items", command: "items", timeoutSeconds: 999 }] } })
    expect(parsed.ok && parsed.value.panels[0]?.timeoutSeconds).toBe(180)
  })

  const withActions = (actions: unknown) => ({ ...manifest, contributes: { actions } })
  const withSettings = (settings: unknown) => ({ ...manifest, contributes: { settings } })

  test.each([
    ["no api version", { ...manifest, api: undefined }],
    ["a later api version", { ...manifest, api: 2 }],
    ["a bad name", { ...manifest, name: "Sample Pack" }],
    ["a shell line", { ...manifest, commands: { items: "node bin/items.mjs" } }],
    ["an empty command", { ...manifest, commands: { items: [] } }],
    ["a .cmd program", { ...manifest, commands: { items: ["tool.cmd", "status"] } }],
    ["a .bat file", { ...manifest, commands: { items: ["bin/run.bat"] } }],
    ["an absolute file", { ...manifest, commands: { items: ["/usr/bin/env", "node"] } }],
    ["a Windows absolute file", { ...manifest, commands: { items: ["C:\\tools\\tool.exe"] } }],
    ["a file outside the folder", { ...manifest, commands: { items: ["../other/items"] } }],
    ["a program not listed in needs", { ...manifest, commands: { items: ["gh", "pr", "list"] } }],
    ["a panel naming no command", { ...manifest, contributes: { panels: [{ id: "items", title: "Items", command: "nope" }] } }],
    ["a panel naming an inherited name", { ...manifest, contributes: { panels: [{ id: "items", title: "Items", command: "constructor" }] } }],
    ["a panel naming toString", { ...manifest, contributes: { panels: [{ id: "items", title: "Items", command: "toString" }] } }],
    ["two panels with one id", { ...manifest, contributes: { panels: [{ id: "items", title: "A", command: "items" }, { id: "items", title: "B", command: "items" }] } }],
    ["an action naming no command", withActions([{ id: "fix", label: "Fix", command: "nope" }])],
    ["an action without a label", withActions([{ id: "fix", command: "prepare" }])],
    ["two actions with one id", withActions([{ id: "fix", label: "A", command: "prepare" }, { id: "fix", label: "B", command: "prepare" }])],
    ["a setting of an unknown type", withSettings([{ id: "token", label: "Token", type: "secret" }])],
    ["a setting without a label", withSettings([{ id: "root", type: "folder" }])],
  ])("refuses %s", (_label, value) => {
    expect(parseManifest(value).ok).toBe(false)
  })
})

describe("parsePanelAnswer", () => {
  test("keeps the fixed item shape: plain capped text, https links, known tones", () => {
    const view = parsePanelAnswer({
      api: 1,
      items: [
        { title: "api#412\nFix login", link: "https://github.com/org/api/pull/412", chips: [{ text: "CI failing", tone: "bad" }, { text: "odd", tone: "pink" }, { text: "" }], html: "<b>x</b>" },
        { title: "plain http", link: "http://example.com", chips: "nope" },
        { title: "javascript", link: "javascript:alert(1)" },
        { title: "   " },
        "not an item",
      ],
    })
    const plain = { lines: [], group: null, actions: [] }
    expect(view).toEqual({
      ok: true,
      note: null,
      groups: [],
      items: [
        { title: "api#412 Fix login", link: "https://github.com/org/api/pull/412", chips: [{ text: "CI failing", tone: "bad" }, { text: "odd", tone: "muted" }], ...plain },
        { title: "plain http", link: null, chips: [], ...plain },
        { title: "javascript", link: null, chips: [], ...plain },
      ],
    })
  })

  test("groups, lines, a note, and only declared actions with a small object input", () => {
    const declared = [{ id: "fix", label: "Fix" }]
    const view = parsePanelAnswer(
      {
        api: 1,
        note: "A few\nminutes old.",
        groups: [{ id: "mine", title: "Mine", empty: "None open." }, { id: "mine", title: "Again" }, { id: "Bad Id", title: "x" }, { id: "other", title: "" }],
        items: [
          {
            title: "a",
            group: "mine",
            lines: ["CI failing\n(lint)", 7, "", "two", "three", "four"],
            actions: [
              { action: "fix", input: { pr: "api#1" } },
              { action: "fix", label: "Fix now", input: { pr: "api#2" } },
              { action: "delete", input: {} },
              { action: "fix", input: "api#1" },
              { action: "fix", input: { big: "x".repeat(3000) } },
            ],
          },
          { title: "b", group: "nope" },
        ],
      },
      declared,
    )
    expect(view).toEqual({
      ok: true,
      note: "A few minutes old.",
      groups: [{ id: "mine", title: "Mine", empty: "None open." }],
      items: [
        {
          title: "a",
          link: null,
          chips: [],
          lines: ["CI failing (lint)", "two", "three"],
          group: "mine",
          actions: [
            { action: "fix", label: "Fix", input: { pr: "api#1" } },
            { action: "fix", label: "Fix now", input: { pr: "api#2" } },
          ],
        },
        { title: "b", link: null, chips: [], lines: [], group: null, actions: [] },
      ],
    })
    // Without declared actions, none are kept.
    expect(parsePanelAnswer({ api: 1, items: [{ title: "a", actions: [{ action: "fix" }] }] })).toMatchObject({ items: [{ actions: [] }] })
  })

  test("at most 50 items, titles capped", () => {
    const view = parsePanelAnswer({ api: 1, items: Array.from({ length: 80 }, (_, index) => ({ title: `${index} ${"x".repeat(300)}` })) })
    expect(view.ok && view.items.length).toBe(50)
    expect(view.ok && view.items[0]?.title.length).toBe(200)
  })

  test("the error contract, one short line", () => {
    expect(parsePanelAnswer({ error: "sign_in", message: "Run tool login.\nThen retry." })).toEqual({ ok: false, error: "sign_in", message: "Run tool login. Then retry." })
    expect(parsePanelAnswer({ error: "setup" })).toEqual({ ok: false, error: "setup", message: "Setup needed." })
    expect(parsePanelAnswer({ error: "boom", message: "x" })).toEqual({ ok: false, error: "failed", message: "x" })
  })

  test("refuses unknown versions and other shapes", () => {
    expect(parsePanelAnswer({ items: [] }).ok).toBe(false)
    expect(parsePanelAnswer({ api: 2, items: [] }).ok).toBe(false)
    expect(parsePanelAnswer({ api: 1 }).ok).toBe(false)
    expect(parsePanelAnswer([1, 2]).ok).toBe(false)
  })
})

test("httpsLink takes https without a user or password only", () => {
  expect(httpsLink("https://github.com/a/b")).toBe("https://github.com/a/b")
  expect(httpsLink("https://user:pw@github.com/")).toBeNull()
  expect(httpsLink("file:///etc/passwd")).toBeNull()
  expect(httpsLink("not a url")).toBeNull()
  expect(httpsLink(42)).toBeNull()
})

test("isPanelsView checks the page's answer", () => {
  const item = { title: "a", link: null, chips: [], lines: [], group: null, actions: [{ action: "fix", label: "Fix", input: {} }] }
  expect(isPanelsView({ enabled: true, panels: [{ extension: "sample", id: "items", title: "Items", view: { ok: true, note: null, groups: [], items: [item] }, setup: null }] })).toBe(true)
  expect(isPanelsView({ enabled: true, panels: [{ extension: "sample", id: "items", title: "Items", view: { ok: true, note: null, groups: [], items: [item] }, setup: "Set up" }] })).toBe(true)
  expect(isPanelsView({ enabled: true, panels: [{ extension: "sample", id: "items", title: "Items", view: { ok: true, note: null, groups: [], items: [item] }, setup: 1 }] })).toBe(false)
  expect(isPanelsView({ enabled: true, panels: [{ extension: "sample", id: "items", title: "Items", view: { ok: true, items: [item] } }] })).toBe(false)
  expect(isPanelsView({ enabled: true, panels: [{ extension: "sample", id: "items", title: "Items", view: { ok: false, error: "nope", message: "" } }] })).toBe(false)
  expect(isPanelsView({ enabled: false })).toBe(false)
})

test("action inputs and answers", () => {
  expect(isActionInput({ pr: "api#1" })).toBe(true)
  expect(isActionInput({ big: "x".repeat(3000) })).toBe(false)
  expect(isActionInput(["a"])).toBe(false)
  expect(isActionInput(null)).toBe(false)
  expect(isActionAnswer({ ok: true, grant: "g", folder: "/x", space: "s", prompt: "p", notes: [], kind: null })).toBe(true)
  expect(isActionAnswer({ ok: true, grant: "g", folder: "/x", space: "s", prompt: "/x:y", notes: [], kind: "claude" })).toBe(true)
  expect(isActionAnswer({ ok: false, error: "outside_roots", message: "m" })).toBe(true)
  expect(isActionAnswer({ ok: false, error: "nope", message: "m" })).toBe(false)
  expect(isActionAnswer({ ok: true, grant: "g", folder: "/x", space: "s", prompt: "p" })).toBe(false)
})

test("setup answers: error, confirm with steps, or done with settings", () => {
  expect(parseSetupAnswer({ error: "sign_in", message: "Sign in." })).toEqual({ ok: false, error: "sign_in", message: "Sign in." })
  expect(parseSetupAnswer({ api: 2 }).ok).toBe(false)
  expect(parseSetupAnswer({ api: 1, confirm: { id: "install", title: "Install", steps: ["a\nb", 3, "c"] } })).toEqual({ ok: true, state: "confirm", id: "install", title: "Install", steps: ["a b", "c"] })
  expect(parseSetupAnswer({ api: 1, confirm: { id: "Bad Id", title: "Install", steps: ["a"] } }).ok).toBe(false)
  expect(parseSetupAnswer({ api: 1, confirm: { id: "x", title: "Install", steps: Array(11).fill("a") } }).ok).toBe(false)
  expect(parseSetupAnswer({ api: 1, settings: { root: "/r" }, message: "Done." })).toEqual({ ok: true, state: "done", message: "Done.", settings: { root: "/r" } })
  expect(parseSetupAnswer({ api: 1 })).toEqual({ ok: true, state: "done", message: "Set up.", settings: {} })
  expect(parseSetupAnswer({ api: 1, settings: { root: 1 } }).ok).toBe(false)
  expect(isSetupResult({ ok: true, state: "done", message: "m", settings: { a: "b" } })).toBe(true)
  expect(isSetupResult({ ok: true, state: "confirm", id: "x", title: "t", steps: ["s"] })).toBe(true)
  expect(isSetupResult({ ok: false, error: "bad_settings", message: "m" })).toBe(true)
  expect(isSetupResult({ ok: true, state: "done", message: "m", settings: { a: 1 } })).toBe(false)
})
