import { expect, test } from "vitest"
import { keepPolling, visualChipOf, visualViewFrom } from "../../web/src/visualChip.js"

const view = (over: Record<string, unknown> = {}) => ({ status: "held", errors: 3, warnings: 0, issues: ["contrast: x", "overlap: y"], readMinutes: 0.6, fixing: true, ...over })

test("a held page shows the count and whether the agent is fixing it", () => {
  expect(visualChipOf(visualViewFrom(view()))).toEqual({ kind: "held", line: "Held: 3 issues · fixing", detail: "contrast: x\noverlap: y" })
  expect(visualChipOf(visualViewFrom(view({ errors: 1, fixing: false })))).toMatchObject({ kind: "held", line: "Held: 1 issue" })
})

test("a page that passed gets a small badge with its reading time", () => {
  expect(visualChipOf(visualViewFrom(view({ status: "passed", errors: 0, readMinutes: 0.6 })))).toEqual({ kind: "badge", line: "Checked · 0.6 min read" })
  expect(visualChipOf(visualViewFrom(view({ status: "not_checked" })))).toEqual({ kind: "badge", line: "Not checked" })
})

test("an unknown page, or an answer that can't be read, shows nothing extra", () => {
  expect(visualChipOf(visualViewFrom(view({ status: "none" })))).toEqual({ kind: "none" })
  expect(visualChipOf(null)).toEqual({ kind: "none" })
  expect(visualViewFrom({ status: "weird" })).toBeNull()
})

test("the page is looked at again only while the agent is fixing", () => {
  expect(keepPolling(visualViewFrom(view()))).toBe(true)
  expect(keepPolling(visualViewFrom(view({ fixing: false })))).toBe(false)
  expect(keepPolling(visualViewFrom(view({ status: "passed", fixing: false })))).toBe(false)
  expect(keepPolling(null)).toBe(false)
})

test("a page being checked again shows as held and is polled", () => {
  expect(visualChipOf(visualViewFrom(view({ status: "checking", fixing: false })))).toMatchObject({ kind: "held", line: "Checking again…" })
  expect(keepPolling(visualViewFrom(view({ status: "checking", fixing: false })))).toBe(true)
})
