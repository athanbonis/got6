import { expect, test } from "vitest"
import { createOpenLinks, MAX_OPEN_LINKS, OPEN_LINK_TTL_MS } from "../../src/server/core/openLinks.js"

function altered(key: string): string {
  return `${key.slice(0, -1)}${key.endsWith("0") ? "1" : "0"}`
}

test("a key works once", () => {
  const links = createOpenLinks()
  const key = links.issue()
  expect(key).toMatch(/^[0-9a-f]{64}$/)
  expect(links.redeem(key)).toBe(true)
  expect(links.redeem(key)).toBe(false)
})

test("keys are random and a wrong or empty key is refused", () => {
  const links = createOpenLinks()
  const key = links.issue()
  expect(links.issue()).not.toBe(key)
  expect(links.redeem("")).toBe(false)
  expect(links.redeem(altered(key))).toBe(false)
  expect(links.redeem(key)).toBe(true)
})

test("a key expires", () => {
  let time = 1_000
  const links = createOpenLinks(() => time)
  const key = links.issue()
  time += OPEN_LINK_TTL_MS
  expect(links.redeem(key)).toBe(false)
  const fresh = links.issue()
  time += OPEN_LINK_TTL_MS - 1
  expect(links.redeem(fresh)).toBe(true)
})

test("only the newest keys stay pending", () => {
  const links = createOpenLinks()
  const keys = Array.from({ length: MAX_OPEN_LINKS + 1 }, () => links.issue())
  expect(links.redeem(keys[0] ?? "")).toBe(false)
  for (const key of keys.slice(1)) expect(links.redeem(key)).toBe(true)
})

test("a kept key (the startup link) is never pushed out by newer ones, but still expires", () => {
  let time = 1_000
  const links = createOpenLinks(() => time)
  const startup = links.issue(true)
  const keys = Array.from({ length: MAX_OPEN_LINKS * 2 }, () => links.issue())
  expect(links.redeem(startup)).toBe(true)
  expect(links.redeem(keys.at(-MAX_OPEN_LINKS) ?? "")).toBe(false)
  for (const key of keys.slice(-(MAX_OPEN_LINKS - 1))) expect(links.redeem(key)).toBe(true)
  const again = links.issue(true)
  time += OPEN_LINK_TTL_MS
  expect(links.redeem(again)).toBe(false)
})
