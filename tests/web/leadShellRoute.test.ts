import { expect, test } from "vitest"
import { backDot, bottomNavShown, leadReturnShown, spacesLanding, topNavShown } from "../../web/src/leadShell/leadShellRoute.js"
import type { LayoutMode } from "../../web/src/layout.js"
import type { Route } from "../../web/src/route.js"

const on = (mode: LayoutMode) => ({ pref: true, mode })
const off = (mode: LayoutMode) => ({ pref: false, mode })

test("top tabs: hidden on desktop with the switch on", () => {
  expect(topNavShown(on("wide"))).toBe(false)
  expect(topNavShown(on("narrow"))).toBe(false)
})

test("top tabs: kept with the switch off, and never shown on phones (their bar is at the bottom)", () => {
  expect(topNavShown(off("wide"))).toBe(true)
  expect(topNavShown(off("narrow"))).toBe(true)
  expect(topNavShown(off("compact"))).toBe(true)
  expect(topNavShown(on("compact"))).toBe(true)
})

test("spaces link or Back: lands on Lead when the tabs are gone", () => {
  expect(spacesLanding(on("wide"), { view: "spaces" })).toEqual({ view: "lead" })
  expect(spacesLanding(on("narrow"), { view: "spaces" })).toEqual({ view: "lead" })
})

test("spaces link or Back on a phone: lands on Lead too with the switch on", () => {
  expect(spacesLanding(on("compact"), { view: "spaces" })).toEqual({ view: "lead" })
})

test("spaces link: untouched with the switch off", () => {
  expect(spacesLanding(off("wide"), { view: "spaces" })).toBeNull()
  expect(spacesLanding(off("compact"), { view: "spaces" })).toBeNull()
})

test("bottom bar: only on phones with the switch off", () => {
  expect(bottomNavShown(off("compact"))).toBe(true)
  expect(bottomNavShown(on("compact"))).toBe(false)
  expect(bottomNavShown(on("wide"))).toBe(true)
  expect(bottomNavShown(off("narrow"))).toBe(true)
})

test("other routes are never redirected", () => {
  const routes: Route[] = [{ view: "lead" }, { view: "space", id: "a" }, { view: "activity" }, { view: "settings" }, { view: "usage" }]
  for (const route of routes) expect(spacesLanding(on("wide"), route)).toBeNull()
})

test("a way back to Lead shows off Lead only when the tabs are gone", () => {
  expect(leadReturnShown(on("wide"), { view: "space", id: "a" })).toBe(true)
  expect(leadReturnShown(on("wide"), { view: "lead" })).toBe(false)
  expect(leadReturnShown(off("wide"), { view: "space", id: "a" })).toBe(false)
  expect(leadReturnShown(on("compact"), { view: "space", id: "a" })).toBe(false)
})

test("the Lead dot moves to the Back buttons on a phone with the switch on, nowhere else", () => {
  const dot = { needs: true, label: "decisions waiting" }
  expect(backDot(on("compact"), dot)).toBe(dot)
  expect(backDot(on("compact"), null)).toBeNull()
  expect(backDot(off("compact"), dot)).toBeNull()
  expect(backDot(on("wide"), dot)).toBeNull()
})
