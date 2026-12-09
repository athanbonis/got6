import { describe, expect, test } from "vitest"
import { neighbourTab } from "../../web/src/shellTabs.js"
import {
  moveSelection,
  nextUnreadStop,
  shortcutFor,
  stepStop,
  type FocusKind,
  type KeyInput,
  type ShortcutContext,
  type Stop,
} from "../../web/src/shortcuts.js"

function key(name: string, mods: Partial<Omit<KeyInput, "key">> = {}): KeyInput {
  return { key: name, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }
}

function context(extra: Partial<ShortcutContext> = {}): ShortcutContext {
  return { focus: "other", dialogOpen: false, hasSelection: false, ...extra }
}

const everyFocus: FocusKind[] = ["other", "control", "text"]

describe("shortcutFor", () => {
  test("plain j, k and r work with Caps Lock on", () => {
    expect(shortcutFor(key("J"), context())).toEqual({ type: "moveSelection", step: 1 })
    expect(shortcutFor(key("K"), context())).toEqual({ type: "moveSelection", step: -1 })
    expect(shortcutFor(key("R"), context({ hasSelection: true }))).toEqual({ type: "reply" })
    expect(shortcutFor(key("J", { shiftKey: true }), context())).toBeNull()
    expect(shortcutFor(key("?", { shiftKey: true }), context())).toEqual({ type: "toggleHelp" })
    expect(shortcutFor(key("ArrowDown"), context())).toEqual({ type: "moveSelection", step: 1 })
  })

  test("Ctrl+K and Cmd+K focus the search field, even while typing", () => {
    for (const focus of everyFocus) {
      expect(shortcutFor(key("k", { ctrlKey: true }), context({ focus }))).toEqual({ type: "focusSearch" })
      expect(shortcutFor(key("k", { metaKey: true }), context({ focus }))).toEqual({ type: "focusSearch" })
    }
    expect(shortcutFor(key("K", { ctrlKey: true }), context())).toEqual({ type: "focusSearch" })
    expect(shortcutFor(key("k", { ctrlKey: true }), context({ dialogOpen: true }))).toEqual({ type: "focusSearch" })
  })

  test("Alt+1/2 go to Lead and Spaces in tab order, Alt+A opens Activity, by the keys' position, even while typing", () => {
    for (const focus of everyFocus) {
      expect(shortcutFor(key("1", { altKey: true, code: "Digit1" }), context({ focus }))).toEqual({ type: "goTab", tab: "lead" })
      expect(shortcutFor(key("2", { altKey: true, code: "Digit2" }), context({ focus }))).toEqual({ type: "goTab", tab: "spaces" })
      expect(shortcutFor(key("3", { altKey: true, code: "Digit3" }), context({ focus }))).toBeNull()
      expect(shortcutFor(key("a", { altKey: true, code: "KeyA" }), context({ focus }))).toEqual({ type: "openActivity" })
    }
  })

  test("Alt+digit never takes keys that type something", () => {
    // Windows Alt codes come from the number pad.
    expect(shortcutFor(key("2", { altKey: true, code: "Numpad2" }), context({ focus: "text" }))).toBeNull()
    expect(shortcutFor(key("2", { altKey: true, code: "Numpad2" }), context())).toBeNull()
    // A key without its position is not enough.
    expect(shortcutFor(key("2", { altKey: true }), context())).toBeNull()
    // Option+2 types "@" on some Mac layouts; Option+A types "å".
    expect(shortcutFor(key("@", { altKey: true, code: "Digit2" }), context({ focus: "text" }))).toBeNull()
    expect(shortcutFor(key("@", { altKey: true, code: "Digit2" }), context())).toEqual({ type: "goTab", tab: "spaces" })
    expect(shortcutFor(key("å", { altKey: true, code: "KeyA" }), context({ focus: "text" }))).toBeNull()
    // AltGr arrives as Ctrl+Alt on Windows, or as AltGraph.
    expect(shortcutFor(key("²", { altKey: true, ctrlKey: true, code: "Digit2" }), context())).toBeNull()
    expect(shortcutFor(key("2", { altKey: true, altGraph: true, code: "Digit2" }), context())).toBeNull()
    expect(shortcutFor(key("2", { altKey: true, metaKey: true, code: "Digit2" }), context())).toBeNull()
    expect(shortcutFor(key("2", { altKey: true, shiftKey: true, code: "Digit2" }), context())).toBeNull()
    expect(shortcutFor(key("4", { altKey: true, code: "Digit4" }), context())).toBeNull()
  })

  test("tab and space moves wait while a dialog, menu or the search panel is open", () => {
    const open = context({ dialogOpen: true })
    expect(shortcutFor(key("2", { altKey: true, code: "Digit2" }), open)).toBeNull()
    expect(shortcutFor(key("ArrowDown", { altKey: true }), open)).toBeNull()
    expect(shortcutFor(key("a", { altKey: true, code: "KeyA" }), open)).toBeNull()
  })

  test("Ctrl+Shift+K and Ctrl+Alt+K are left to the browser", () => {
    expect(shortcutFor(key("K", { ctrlKey: true, shiftKey: true }), context())).toBeNull()
    expect(shortcutFor(key("k", { ctrlKey: true, altKey: true }), context())).toBeNull()
  })

  test("Alt+ArrowUp/Down step through spaces, even while typing", () => {
    for (const focus of everyFocus) {
      expect(shortcutFor(key("ArrowUp", { altKey: true }), context({ focus }))).toEqual({ type: "stepSpace", step: -1 })
      expect(shortcutFor(key("ArrowDown", { altKey: true }), context({ focus }))).toEqual({ type: "stepSpace", step: 1 })
    }
  })

  test("Alt+Shift+ArrowUp/Down step through unread spaces, even while typing", () => {
    for (const focus of everyFocus) {
      const mods = { altKey: true, shiftKey: true }
      expect(shortcutFor(key("ArrowUp", mods), context({ focus }))).toEqual({ type: "stepUnreadSpace", step: -1 })
      expect(shortcutFor(key("ArrowDown", mods), context({ focus }))).toEqual({ type: "stepUnreadSpace", step: 1 })
    }
  })

  test("Alt+ArrowLeft/Right step the tab, even while typing, but not Option+arrows in a Mac text field", () => {
    for (const focus of everyFocus) {
      expect(shortcutFor(key("ArrowRight", { altKey: true }), context({ focus }))).toEqual({ type: "stepTab", step: 1 })
      expect(shortcutFor(key("ArrowLeft", { altKey: true }), context({ focus }))).toEqual({ type: "stepTab", step: -1 })
    }
    expect(shortcutFor(key("ArrowRight", { altKey: true }), context({ focus: "text", mac: true }))).toBeNull()
    expect(shortcutFor(key("ArrowRight", { altKey: true, shiftKey: true }), context())).toBeNull()
    expect(shortcutFor(key("ArrowRight", { altKey: true }), context({ dialogOpen: true }))).toBeNull()
  })

  test("Ctrl+Alt+Arrow is not ours", () => {
    expect(shortcutFor(key("ArrowUp", { altKey: true, ctrlKey: true }), context())).toBeNull()
  })

  test("ArrowUp/Down and k/j move the message selection when not typing", () => {
    for (const focus of ["other", "control"] satisfies FocusKind[]) {
      expect(shortcutFor(key("ArrowUp"), context({ focus }))).toEqual({ type: "moveSelection", step: -1 })
      expect(shortcutFor(key("k"), context({ focus }))).toEqual({ type: "moveSelection", step: -1 })
      expect(shortcutFor(key("ArrowDown"), context({ focus }))).toEqual({ type: "moveSelection", step: 1 })
      expect(shortcutFor(key("j"), context({ focus }))).toEqual({ type: "moveSelection", step: 1 })
    }
  })

  test("Enter activates the selected message when focus is not on a field or control", () => {
    expect(shortcutFor(key("Enter"), context({ hasSelection: true }))).toEqual({ type: "activate" })
    expect(shortcutFor(key("Enter"), context({ hasSelection: false }))).toBeNull()
    expect(shortcutFor(key("Enter"), context({ hasSelection: true, focus: "control" }))).toBeNull()
  })

  test("r replies to the selected message when not typing", () => {
    expect(shortcutFor(key("r"), context({ hasSelection: true }))).toEqual({ type: "reply" })
    expect(shortcutFor(key("r"), context({ hasSelection: true, focus: "control" }))).toEqual({ type: "reply" })
    expect(shortcutFor(key("r"), context({ hasSelection: false }))).toBeNull()
  })

  test("Esc always maps to escape", () => {
    for (const focus of everyFocus) {
      expect(shortcutFor(key("Escape"), context({ focus }))).toEqual({ type: "escape" })
      expect(shortcutFor(key("Escape"), context({ focus, dialogOpen: true }))).toEqual({ type: "escape" })
    }
  })

  test("? toggles help when not typing, also while help is open", () => {
    expect(shortcutFor(key("?", { shiftKey: true }), context())).toEqual({ type: "toggleHelp" })
    expect(shortcutFor(key("?", { shiftKey: true }), context({ focus: "control", dialogOpen: true }))).toEqual({ type: "toggleHelp" })
    expect(shortcutFor(key("?", { shiftKey: true, ctrlKey: true }), context())).toBeNull()
  })

  test("typing in a text field leaves plain keys alone", () => {
    const typing = context({ focus: "text", hasSelection: true })
    for (const name of ["ArrowUp", "ArrowDown", "j", "k", "Enter", "r", "?"]) {
      expect(shortcutFor(key(name, { shiftKey: name === "?" }), typing)).toBeNull()
    }
  })

  test("an open dialog leaves only Ctrl+K, Esc and ? active", () => {
    const open = context({ dialogOpen: true, hasSelection: true })
    expect(shortcutFor(key("ArrowDown"), open)).toBeNull()
    expect(shortcutFor(key("j"), open)).toBeNull()
    expect(shortcutFor(key("Enter"), open)).toBeNull()
    expect(shortcutFor(key("r"), open)).toBeNull()
    expect(shortcutFor(key("ArrowDown", { altKey: true }), open)).toBeNull()
  })

  test("modified plain keys and unlisted keys are not ours", () => {
    expect(shortcutFor(key("j", { ctrlKey: true }), context())).toBeNull()
    expect(shortcutFor(key("r", { metaKey: true }), context({ hasSelection: true }))).toBeNull()
    expect(shortcutFor(key("ArrowDown", { shiftKey: true }), context())).toBeNull()
    expect(shortcutFor(key("a"), context())).toBeNull()
    expect(shortcutFor(key("Home", { altKey: true }), context())).toBeNull()
  })
})

const activityStop: Stop = { view: "activity" }
const a: Stop = { view: "space", id: "a" }
const b: Stop = { view: "space", id: "b" }
const c: Stop = { view: "space", id: "c" }
const stops = [activityStop, a, b, c]

describe("stepStop", () => {
  test("moves in sidebar order and wraps", () => {
    expect(stepStop(stops, activityStop, 1)).toEqual(a)
    expect(stepStop(stops, c, 1)).toEqual(activityStop)
    expect(stepStop(stops, activityStop, -1)).toEqual(c)
    expect(stepStop(stops, b, -1)).toEqual(a)
  })

  test("from an unknown place, starts at the first or last stop", () => {
    expect(stepStop(stops, { view: "space", id: "zz" }, 1)).toEqual(activityStop)
    expect(stepStop(stops, { view: "space", id: "zz" }, -1)).toEqual(c)
    expect(stepStop([], activityStop, 1)).toBeNull()
  })
})

describe("nextUnreadStop", () => {
  const unread = (ids: string[]) => (stop: Stop) => stop.view === "space" && ids.includes(stop.id)

  test("finds the next space with unread messages in either direction, wrapping", () => {
    expect(nextUnreadStop(stops, activityStop, 1, unread(["b", "c"]))).toEqual(b)
    expect(nextUnreadStop(stops, activityStop, -1, unread(["a", "b"]))).toEqual(b)
    expect(nextUnreadStop(stops, c, 1, unread(["a"]))).toEqual(a)
    expect(nextUnreadStop(stops, a, -1, unread(["c"]))).toEqual(c)
  })

  test("does nothing when no other space has unread messages", () => {
    expect(nextUnreadStop(stops, a, 1, unread([]))).toBeNull()
    expect(nextUnreadStop(stops, a, 1, unread(["a"]))).toBeNull()
  })

  test("from an unknown place, searches from the start or end", () => {
    expect(nextUnreadStop(stops, { view: "space", id: "zz" }, 1, unread(["a", "c"]))).toEqual(a)
    expect(nextUnreadStop(stops, { view: "space", id: "zz" }, -1, unread(["a", "c"]))).toEqual(c)
  })
})

describe("moveSelection", () => {
  const ids = ["1", "2", "3"]

  test("with nothing selected, down picks the first and up picks the last", () => {
    expect(moveSelection(ids, null, 1)).toBe("1")
    expect(moveSelection(ids, null, -1)).toBe("3")
    expect(moveSelection(ids, "gone", -1)).toBe("3")
  })

  test("moves one step and stops at the ends", () => {
    expect(moveSelection(ids, "2", 1)).toBe("3")
    expect(moveSelection(ids, "2", -1)).toBe("1")
    expect(moveSelection(ids, "3", 1)).toBe("3")
    expect(moveSelection(ids, "1", -1)).toBe("1")
  })

  test("an empty list selects nothing", () => {
    expect(moveSelection([], null, 1)).toBeNull()
  })
})

describe("message action keys", () => {
  test("t, + and e act on the selected message", () => {
    const selected = context({ hasSelection: true })
    expect(shortcutFor(key("t"), selected)).toEqual({ type: "replyToMessage" })
    expect(shortcutFor(key("T"), selected)).toEqual({ type: "replyToMessage" })
    expect(shortcutFor(key("e"), selected)).toEqual({ type: "react", emoji: "✅" })
    expect(shortcutFor(key("+", { shiftKey: true }), selected)).toEqual({ type: "react", emoji: "👍" })
    expect(shortcutFor(key("+"), context({ hasSelection: true, focus: "control" }))).toEqual({ type: "react", emoji: "👍" })
  })

  test("they need a selection and respect text fields, dialogs and modifiers", () => {
    for (const name of ["t", "e", "+"]) {
      const shiftKey = name === "+"
      expect(shortcutFor(key(name, { shiftKey }), context())).toBeNull()
      expect(shortcutFor(key(name, { shiftKey }), context({ hasSelection: true, focus: "text" }))).toBeNull()
      expect(shortcutFor(key(name, { shiftKey }), context({ hasSelection: true, dialogOpen: true }))).toBeNull()
      expect(shortcutFor(key(name, { shiftKey, ctrlKey: true }), context({ hasSelection: true }))).toBeNull()
      expect(shortcutFor(key(name, { shiftKey, altKey: true }), context({ hasSelection: true }))).toBeNull()
    }
    expect(shortcutFor(key("E", { shiftKey: true }), context({ hasSelection: true }))).toBeNull()
  })
})

describe("neighbourTab", () => {
  test("Lead and Spaces are neighbours; the ends have none", () => {
    expect(neighbourTab("lead", 1)).toBe("spaces")
    expect(neighbourTab("spaces", -1)).toBe("lead")
    expect(neighbourTab("lead", -1)).toBeNull()
    expect(neighbourTab("spaces", 1)).toBeNull()
  })
})
