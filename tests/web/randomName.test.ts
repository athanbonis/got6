import { expect, test } from "vitest"
import { checkAgentName } from "../../src/shared/agentName.js"
import { MYTHICAL_NAMES, randomAgentName } from "../../web/src/randomName.js"

const fixed = (values: number[]) => {
  let i = 0
  return () => values[i++ % values.length]
}

test("a random name is one mythical name, safe for a branch and the name rules", () => {
  const name = randomAgentName([], fixed([0]))
  expect(MYTHICAL_NAMES).toContain(name)
  expect(name).toMatch(/^[a-z]+$/)
  expect(checkAgentName(name, []).ok).toBe(true)
})

test("the list is long, plain lowercase, without repeats", () => {
  expect(MYTHICAL_NAMES.length).toBeGreaterThanOrEqual(200)
  for (const name of MYTHICAL_NAMES) expect(name).toMatch(/^[a-z]{3,14}$/)
  expect(new Set(MYTHICAL_NAMES).size).toBe(MYTHICAL_NAMES.length)
})

test("a random name never repeats one already taken in the space, ignoring case", () => {
  const first = randomAgentName([], fixed([0]))
  const next = randomAgentName([first.toUpperCase()], fixed([0, 0.5]))
  expect(next.toLowerCase()).not.toBe(first)
})

test("when every name is taken, a number makes it unique", () => {
  const name = randomAgentName(MYTHICAL_NAMES, fixed([0]))
  expect(name).toBe(`${MYTHICAL_NAMES[0]}-2`)
  expect(randomAgentName([...MYTHICAL_NAMES, `${MYTHICAL_NAMES[0]}-2`], fixed([0]))).toBe(`${MYTHICAL_NAMES[0]}-3`)
})
