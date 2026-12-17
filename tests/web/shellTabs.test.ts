import { describe, expect, test } from "vitest"
import { ringDash, SHELL_TABS, shellList, tabName, tabOf } from "../../web/src/shellTabs.js"

describe("tabOf", () => {
  test("each route lights one tab; the start page is Lead", () => {
    expect(tabOf({ view: "none" })).toBe("lead")
    expect(tabOf({ view: "space", id: "w1" })).toBe("spaces")
    expect(tabOf({ view: "lead" })).toBe("lead")
    expect(tabOf({ view: "spaces" })).toBe("spaces")
    // Activity is pinned in the spaces list, so it lights Spaces.
    expect(tabOf({ view: "activity" })).toBe("spaces")
    expect(tabOf({ view: "activity", item: { spaceId: "w1", messageId: "m1" } })).toBe("spaces")
  })

  test("tabs are Lead, then Spaces", () => {
    expect(SHELL_TABS.map((entry) => entry.label)).toEqual(["Lead", "Spaces"])
  })
})

describe("shellList", () => {
  test("Lead takes the full width", () => {
    expect(shellList({ tab: "lead", mode: "wide", collapsed: false })).toBeNull()
  })

  test("Spaces shows the spaces list unless it is collapsed in a wide window", () => {
    expect(shellList({ tab: "spaces", mode: "wide", collapsed: false })).toBe("spaces")
    expect(shellList({ tab: "spaces", mode: "wide", collapsed: true })).toBeNull()
    // Narrow windows fold the list anyway, so collapsing does not hide it there.
    expect(shellList({ tab: "spaces", mode: "narrow", collapsed: true })).toBe("spaces")
    expect(shellList({ tab: "spaces", mode: "compact", collapsed: true })).toBe("spaces")
  })
})

describe("ringDash", () => {
  test("the drawn arc is the used share of the circle", () => {
    const { dash, gap } = ringDash(0.25, 8)
    expect(dash + gap).toBeCloseTo(2 * Math.PI * 8)
    expect(dash).toBeCloseTo(Math.PI * 4)
  })

  test("out of range or unknown values are clamped", () => {
    expect(ringDash(-1, 8).dash).toBe(0)
    expect(ringDash(2, 8).dash).toBeCloseTo(2 * Math.PI * 8)
    expect(ringDash(Number.NaN, 8).dash).toBe(0)
  })
})

describe("tabName", () => {
  test("the icons-only bottom bar always has a spoken name; the top bar's words name it unless a dot adds to it", () => {
    expect(tabName("Lead", null, "bottom")).toBe("Lead")
    expect(tabName("Lead", null, "top")).toBeUndefined()
    expect(tabName("Lead", { label: "2 cards waiting" }, "bottom")).toBe("Lead, 2 cards waiting")
    expect(tabName("Lead", { label: "2 cards waiting" }, "top")).toBe("Lead, 2 cards waiting")
  })
})
