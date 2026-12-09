import { expect, test } from "vitest"
import { actionText, commandLine, offersSetup, panelLink, panelSections, extensionErrorText, extensionStateText, programText, programsReady, setupText, withConfirmed } from "../../web/src/extensions.js"

test("a command reads as one line, odd arguments quoted", () => {
  expect(commandLine(["node", "bin/prs.mjs", "--json"])).toBe("node bin/prs.mjs --json")
  expect(commandLine(["tool", "say", "two words", "", 'a"b'])).toBe('tool say "two words" "" "a\\"b"')
})

test("needed programs", () => {
  expect(programText({ name: "tool", state: "found" })).toBe("tool: found")
  expect(programText({ name: "gh", state: "missing" })).toBe("gh: not on PATH")
  expect(programText({ name: "x", state: "refused" })).toMatch(/will not run/)
  expect(programsReady([{ name: "tool", state: "found" }])).toBe(true)
  expect(programsReady([{ name: "tool", state: "found" }, { name: "gh", state: "missing" }])).toBe(false)
})

test("panel links are checked again on the page: https only", () => {
  expect(panelLink("https://github.com/o/r/pull/1")).toBe("https://github.com/o/r/pull/1")
  expect(panelLink("javascript:alert(1)")).toBeNull()
  expect(panelLink("http://example.com")).toBeNull()
  expect(panelLink(null)).toBeNull()
})

test("states and errors", () => {
  expect(extensionStateText("ready")).toBeNull()
  expect(extensionStateText("changed")).toMatch(/Check it again/)
  expect(extensionErrorText({ error: "bad_manifest", message: "version is missing." })).toBe("version is missing.")
  expect(extensionErrorText({ error: "extensions_off" })).toMatch(/is off/)
  expect(extensionErrorText({ error: "whatever" })).toBe("Something went wrong. Try again.")
})

test("panel sections: loose items first, then every group, empty ones too", () => {
  const item = (title: string, group: string | null) => ({ title, link: null, chips: [], lines: [], group, actions: [] })
  const groups = [{ id: "mine", title: "Mine", empty: "None." }, { id: "review", title: "Review", empty: "" }]
  expect(panelSections(groups, [item("a", "mine"), item("b", null)])).toEqual([
    { group: null, items: [item("b", null)] },
    { group: groups[0], items: [item("a", "mine")] },
    { group: groups[1], items: [] },
  ])
  expect(panelSections([], [])).toEqual([{ group: null, items: [] }])
  expect(actionText({ command: "prepare", timeoutSeconds: 180 })).toMatch(/^runs prepare \(up to 180 s\)/)
})

test("setup is offered on a panel that needs setup or sign-in, and confirmed ids are kept once", () => {
  expect(offersSetup({ ok: false, error: "setup", message: "m" }, "Set up")).toBe(true)
  expect(offersSetup({ ok: false, error: "sign_in", message: "m" }, "Set up")).toBe(true)
  expect(offersSetup({ ok: false, error: "failed", message: "m" }, "Set up")).toBe(false)
  expect(offersSetup({ ok: false, error: "setup", message: "m" }, null)).toBe(false)
  expect(offersSetup({ ok: true, note: null, groups: [], items: [] }, "Set up")).toBe(false)
  expect(withConfirmed([], "install")).toEqual(["install"])
  expect(withConfirmed(["install"], "install")).toEqual(["install"])
  expect(setupText({ command: "setup", timeoutSeconds: 600 })).toMatch(/^runs setup \(up to 600 s\) only when you click/)
})
