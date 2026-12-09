import assert from "node:assert/strict"
import { test } from "node:test"
import { scoreMeasures } from "../lib/score.mjs"

const fn = (name, length, depth = 0, params = 0) => ({ name, start: 1, end: length, length, depth, params })
const clean = { functions: [fn("a", 10)], codeLines: 50, duplicated: 0, significant: 40 }

test("a small clean file scores 10 with no reasons", () => {
  assert.deepEqual(scoreMeasures(clean), { score: 10, reasons: [] })
})

test("each measure costs what the README says, biggest reason first", () => {
  assert.deepEqual(scoreMeasures({ ...clean, functions: [fn("big", 120)] }), { score: 9, reasons: ["long function big (120 lines)"] })
  assert.deepEqual(scoreMeasures({ ...clean, functions: [fn("a", 60), fn("b", 70)] }), { score: 9, reasons: ["2 long functions, longest b (70 lines)"] })
  assert.deepEqual(scoreMeasures({ ...clean, functions: [fn("deep", 20, 5)] }), { score: 8.5, reasons: ["nesting 5 deep in deep"] })
  assert.deepEqual(scoreMeasures({ ...clean, functions: [fn("wide", 10, 0, 8)] }), { score: 9.8, reasons: ["wide takes 8 parameters"] })
  assert.deepEqual(scoreMeasures({ ...clean, codeLines: 600 }), { score: 9.5, reasons: ["600 code lines"] })
  assert.deepEqual(scoreMeasures({ ...clean, duplicated: 8, significant: 40 }), { score: 8, reasons: ["20% duplicated lines"] })
})

test("penalties are capped and the score never goes under 1", () => {
  const awful = { functions: Array.from({ length: 10 }, (_, k) => fn(`f${k}`, 300, 9, 12)), codeLines: 5000, duplicated: 900, significant: 1000 }
  const result = scoreMeasures(awful)
  assert.equal(result.score, 1)
  assert.equal(result.reasons.length, 5)
})
