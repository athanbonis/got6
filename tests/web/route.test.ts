import { expect, test } from "vitest"
import { hashFor, isActivityPage, isOldHomeHash, isSpacesList, isSpacesShell, parseHash, routeKey, type Route } from "../../web/src/route.js"

test("Activity, an opened Activity item and a space each have their own hash", () => {
  expect(hashFor({ view: "activity" })).toBe("#/activity")
  expect(hashFor({ view: "space", id: "w 1" })).toBe("#/space/w%201")
  expect(hashFor({ view: "activity", item: { spaceId: "w/1", messageId: "m 1" } })).toBe("#/activity/w%2F1/m%201")
  expect(hashFor({ view: "none" })).toBe("")
  expect(hashFor({ view: "usage" })).toBe("#/usage")
})

test("hashes read back into the same routes", () => {
  const routes: Route[] = [{ view: "activity" }, { view: "space", id: "w 1" }, { view: "activity", item: { spaceId: "w/1", messageId: "m 1" } }, { view: "usage" }]
  for (const route of routes) {
    expect(parseHash(hashFor(route))).toEqual(route)
  }
  expect(parseHash("")).toEqual({ view: "none" })
  expect(parseHash("#/activity/only-one")).toEqual({ view: "activity" })
  expect(parseHash("#/space/%E0%A4%A")).toEqual({ view: "none" })
})

test("#/activity is the Activity page; an item's address is not", () => {
  expect(isActivityPage(parseHash("#/activity"))).toBe(true)
  expect(isActivityPage(parseHash("#/activity/w1/m1"))).toBe(false)
  expect(isActivityPage({ view: "lead" })).toBe(false)
  expect(isActivityPage({ view: "space", id: "w1" })).toBe(false)
})

test("routeKey tells routes apart", () => {
  expect(routeKey({ view: "activity" })).not.toBe(routeKey({ view: "activity", item: { spaceId: "w1", messageId: "m1" } }))
  expect(routeKey({ view: "space", id: "a" })).not.toBe(routeKey({ view: "space", id: "b" }))
})

test("old Board links open Lead", () => {
  expect(parseHash("#/board")).toEqual({ view: "lead" })
  expect(isOldHomeHash("#/board")).toBe(true)
})

test("Lead has its own hash, and old Today and Brief links open Lead", () => {
  expect(hashFor({ view: "lead" })).toBe("#/lead")
  expect(parseHash("#/lead")).toEqual({ view: "lead" })
  expect(isOldHomeHash("#/today")).toBe(true)
  expect(isOldHomeHash("#/lead")).toBe(false)
  expect(parseHash("#/today")).toEqual({ view: "lead" })
  expect(parseHash("#/brief")).toEqual({ view: "lead" })
})

test("Spaces is the shell; #/spaces/all is the plain list, and both read back", () => {
  expect(hashFor({ view: "spaces" })).toBe("#/spaces")
  expect(hashFor({ view: "spaces", all: true })).toBe("#/spaces/all")
  expect(parseHash("#/spaces")).toEqual({ view: "spaces" })
  expect(parseHash("#/spaces/all")).toEqual({ view: "spaces", all: true })
  expect(isSpacesShell({ view: "spaces" })).toBe(true)
  expect(isSpacesShell({ view: "spaces", all: true })).toBe(false)
  expect(isSpacesList({ view: "spaces", all: true })).toBe(true)
  expect(isSpacesList({ view: "lead" })).toBe(false)
})
