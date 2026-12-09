import { describe, expect, test } from "vitest"
import type { Message, Space } from "../../src/shared/types.js"
import type { Route } from "../../web/src/route.js"
import { activityTarget, enterSection, homeRoute, layoutMode, listFor, railPress, sectionOf, trapTarget, type LayoutMode } from "../../web/src/layout.js"

const spaces: Space[] = [
  { id: "w1", label: "billing", homeFolder: null, homeLabel: null, topic: "", links: [] },
  { id: "w2", label: "search", homeFolder: null, homeLabel: null, topic: "", links: [] },
]

const messages: Message[] = [
  { id: "m1", kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "a", agentType: "example", at: "2026-01-01T10:00:00.000Z", text: "hi", transcriptPath: "" },
]

describe("layoutMode", () => {
  test("wide from 900 px, narrow from 560 px, compact below", () => {
    expect(layoutMode(1400)).toBe("wide")
    expect(layoutMode(900)).toBe("wide")
    expect(layoutMode(899)).toBe("narrow")
    expect(layoutMode(560)).toBe("narrow")
    expect(layoutMode(559)).toBe("compact")
    expect(layoutMode(0)).toBe("compact")
  })
})

describe("sectionOf and listFor", () => {
  test("Activity routes show the Activity list, everything else the spaces", () => {
    expect(sectionOf({ view: "activity" })).toBe("activity")
    expect(sectionOf({ view: "activity", item: { spaceId: "w1", messageId: "m1" } })).toBe("activity")
    expect(sectionOf({ view: "space", id: "w1" })).toBe("home")
    expect(listFor("home")).toBe("spaces")
    expect(listFor("activity")).toBe("activity")
  })
})

describe("railPress", () => {
  test("in a wide window another section navigates and the current one does nothing", () => {
    expect(railPress({ mode: "wide", section: "home", pressed: "activity", listOpen: false })).toEqual({ go: true, listOpen: false })
    expect(railPress({ mode: "wide", section: "home", pressed: "home", listOpen: false })).toEqual({ go: false, listOpen: false })
  })

  test("in a narrow window the current section toggles its list and another one opens with its list shown", () => {
    const modes: LayoutMode[] = ["narrow", "compact"]
    for (const mode of modes) {
      expect(railPress({ mode, section: "home", pressed: "home", listOpen: false })).toEqual({ go: false, listOpen: true })
      expect(railPress({ mode, section: "home", pressed: "home", listOpen: true })).toEqual({ go: false, listOpen: false })
      expect(railPress({ mode, section: "home", pressed: "activity", listOpen: false })).toEqual({ go: true, listOpen: true })
    }
  })
})

describe("homeRoute", () => {
  test("goes back to the last space while it exists, else the first one", () => {
    expect(homeRoute("w2", spaces)).toEqual({ view: "space", id: "w2" })
    expect(homeRoute("gone", spaces)).toEqual({ view: "space", id: "w1" })
    expect(homeRoute(null, spaces)).toEqual({ view: "space", id: "w1" })
    expect(homeRoute(null, [])).toEqual({ view: "none" })
  })
})

describe("enterSection", () => {
  test("entering Activity from the rail, a shortcut or a step never opens an item, so nothing is marked read", () => {
    expect(enterSection("activity", "w2", spaces)).toEqual({ view: "activity" })
    expect(enterSection("home", "w2", spaces)).toEqual({ view: "space", id: "w2" })
    expect(enterSection("home", null, [])).toEqual({ view: "none" })
  })
})

describe("activityTarget", () => {
  const item = (spaceId: string, messageId: string): Route => ({ view: "activity", item: { spaceId, messageId } })

  test("an opened item names its channel and message, and whether the message is loaded", () => {
    expect(activityTarget(item("w1", "m1"), messages, spaces)).toEqual({ spaceId: "w1", messageId: "m1", loaded: true })
    expect(activityTarget(item("w1", "old"), messages, spaces)).toEqual({ spaceId: "w1", messageId: "old", loaded: false })
  })

  test("an item that does not fit the state falls back to plain Activity", () => {
    expect(activityTarget(item("w2", "m1"), messages, spaces)).toBeNull()
    expect(activityTarget(item("", ""), messages, spaces)).toBeNull()
    expect(activityTarget(item("w1", ""), messages, spaces)).toBeNull()
    expect(activityTarget(item("w9", "old"), messages, spaces)).toBeNull()
  })

  test("nothing is opened without an item or outside Activity", () => {
    expect(activityTarget({ view: "activity" }, messages, spaces)).toBeNull()
    expect(activityTarget({ view: "space", id: "w1" }, messages, spaces)).toBeNull()
  })
})

describe("trapTarget", () => {
  test("Tab wraps from the last control to the first and Shift+Tab the other way", () => {
    expect(trapTarget(3, 2, false)).toBe(0)
    expect(trapTarget(3, 0, true)).toBe(2)
    expect(trapTarget(3, 1, false)).toBeNull()
    expect(trapTarget(3, 1, true)).toBeNull()
  })

  test("focus outside the list goes to its first or last control", () => {
    expect(trapTarget(3, -1, false)).toBe(0)
    expect(trapTarget(3, -1, true)).toBe(2)
    expect(trapTarget(0, -1, false)).toBeNull()
  })
})
