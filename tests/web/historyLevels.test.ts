import { expect, test } from "vitest"
import { levelAbove, levelsFrom, levelsOf, moveBetween } from "../../web/src/historyLevels.js"

test("a page sits on its space, a space and Activity on the list; Lead and Settings stand alone", () => {
  expect(levelsOf({ view: "space", id: "w1", page: "links" })).toEqual(["#/spaces", "#/space/w1", "#/space/w1/links"])
  expect(levelsOf({ view: "space", id: "w1" })).toEqual(["#/spaces", "#/space/w1"])
  expect(levelsOf({ view: "activity" })).toEqual(["#/spaces", "#/activity"])
  expect(levelsOf({ view: "lead" })).toEqual(["#/lead"])
})

test("the back arrow goes up one level and never out of the app", () => {
  expect(levelAbove({ view: "space", id: "w1", page: "about" })).toEqual({ view: "space", id: "w1" })
  expect(levelAbove({ view: "space", id: "w1" })).toEqual({ view: "spaces" })
  expect(levelAbove({ view: "activity" })).toEqual({ view: "spaces" })
  expect(levelAbove({ view: "spaces" })).toBeNull()
})

test("down adds an entry, up steps back, sideways takes the entry over, another tab starts on top", () => {
  const list = ["l"]
  const space = ["l", "a"]
  const page = ["l", "a", "a/links"]
  expect(moveBetween(list, space)).toEqual({ back: 0, replace: null, push: ["a"] })
  expect(moveBetween(page, space)).toEqual({ back: 1, replace: null, push: [] })
  expect(moveBetween(page, list)).toEqual({ back: 2, replace: null, push: [] })
  expect(moveBetween(space, ["l", "b"])).toEqual({ back: 0, replace: "b", push: [] })
  expect(moveBetween(page, ["l", "b"])).toEqual({ back: 1, replace: "b", push: [] })
  expect(moveBetween(["lead"], space)).toEqual({ back: 0, replace: null, push: ["l", "a"] })
  expect(moveBetween(["old"], space, true)).toEqual({ back: 0, replace: "l", push: ["a"] })
})

test("Progress sits on the screen it was opened from, in place of another Progress", () => {
  const progress = { view: "space", id: "w1", page: "progress" } as const
  expect(levelsFrom(progress, ["#/lead"])).toEqual(["#/lead", "#/space/w1/progress"])
  expect(levelsFrom(progress, ["#/spaces", "#/space/w2"])).toEqual(["#/spaces", "#/space/w2", "#/space/w1/progress"])
  expect(levelsFrom(progress, ["#/lead", "#/space/w2/progress"])).toEqual(["#/lead", "#/space/w1/progress"])
  expect(levelsFrom(progress, null)).toEqual(["#/lead", "#/space/w1/progress"])
  expect(levelsFrom({ view: "space", id: "w1", page: "links" }, ["#/lead"])).toEqual(levelsOf({ view: "space", id: "w1", page: "links" }))
})

test("the plain list of spaces sits on the Spaces tab, and Back goes there", () => {
  expect(levelsOf({ view: "spaces", all: true })).toEqual(["#/spaces", "#/spaces/all"])
  expect(levelAbove({ view: "spaces", all: true })).toEqual({ view: "spaces" })
})
