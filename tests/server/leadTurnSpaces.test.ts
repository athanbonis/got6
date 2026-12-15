import { expect, test } from "vitest"
import { createTurnSpaces } from "../../src/server/lead/leadTurnSpaces.js"

test("take gives each space once in touch order, then starts empty; panes are separate", () => {
  const turn = createTurnSpaces()
  turn.touch("p1", "b")
  turn.touch("p1", "a")
  turn.touch("p1", "b")
  turn.touch("p2", "c")
  expect(turn.take("p1")).toEqual(["b", "a"])
  expect(turn.take("p1")).toEqual([])
  expect(turn.take("p2")).toEqual(["c"])
})
