import { expect, test } from "vitest"
import { backDot, leadReturnShown, spacesLanding } from "../../web/src/leadShell/leadShellRoute.js"
import type { Route } from "../../web/src/route.js"

test("spaces link or Back: lands on Lead", () => {
  expect(spacesLanding({ view: "spaces" })).toEqual({ view: "lead" })
})

test("other routes are never redirected", () => {
  const routes: Route[] = [{ view: "lead" }, { view: "space", id: "a" }, { view: "activity" }, { view: "settings" }, { view: "usage" }]
  for (const route of routes) expect(spacesLanding(route)).toBeNull()
})

test("a way back to Lead shows off Lead only", () => {
  expect(leadReturnShown({ view: "space", id: "a" })).toBe(true)
  expect(leadReturnShown({ view: "lead" })).toBe(false)
})

test("the Lead dot moves to the Back buttons on a phone, nowhere else", () => {
  const dot = { needs: true, label: "decisions waiting" }
  expect(backDot("compact", dot)).toBe(dot)
  expect(backDot("compact", null)).toBeNull()
  expect(backDot("wide", dot)).toBeNull()
  expect(backDot("narrow", dot)).toBeNull()
})
