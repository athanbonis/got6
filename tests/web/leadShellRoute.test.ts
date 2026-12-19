import { expect, test } from "vitest"
import { spacesLanding } from "../../web/src/leadShell/leadShellRoute.js"
import type { Route } from "../../web/src/route.js"

test("spaces link or Back: lands on Lead", () => {
  expect(spacesLanding({ view: "spaces" })).toEqual({ view: "lead" })
})

test("other routes are never redirected", () => {
  const routes: Route[] = [{ view: "lead" }, { view: "space", id: "a" }, { view: "activity" }, { view: "settings" }, { view: "usage" }]
  for (const route of routes) expect(spacesLanding(route)).toBeNull()
})
