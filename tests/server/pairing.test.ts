import { expect, test } from "vitest"
import { CODE_LENGTH, CODE_WRONG_MAX, createPairing, normalCode, PAIRING_GLOBAL_WRONG, PAIRING_TRIES, PAIRING_TTL_MS, PAIRING_WINDOW_MS } from "../../src/server/phone/pairing.js"

function started(pairing: ReturnType<typeof createPairing>): string {
  return pairing.start("lead").code
}

const IP = "192.168.1.9"

function wrongOf(code: string): string {
  return code.endsWith("A") ? `${code.slice(0, -1)}B` : `${code.slice(0, -1)}A`
}

test("a pairing code works once", () => {
  const pairing = createPairing(() => 0)
  const code = started(pairing)
  expect(code).toMatch(new RegExp(`^[A-Z2-9]{${CODE_LENGTH}}$`))
  expect(pairing.redeem(code, IP)).toEqual({ ok: true, scope: "lead" })
  expect(pairing.redeem(code, IP)).toMatchObject({ ok: false, error: "refused" })
})

test("a typed code may have spaces, dashes and lower case", () => {
  const pairing = createPairing(() => 0)
  const code = started(pairing)
  expect(normalCode(` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `)).toBe(code)
  expect(pairing.redeem(`${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`, IP)).toEqual({ ok: true, scope: "lead" })
})

test("a pairing code expires after two minutes", () => {
  let time = 1_000
  const pairing = createPairing(() => time)
  const code = started(pairing)
  time += PAIRING_TTL_MS - 1
  expect(pairing.status()).not.toBeNull()
  time += 1
  expect(pairing.status()).toBeNull()
  expect(pairing.redeem(code, IP)).toMatchObject({ ok: false, error: "refused" })
})

test("wrong tries pause only the address that made them; the desktop can still start a code", () => {
  let time = 0
  const pairing = createPairing(() => time)
  const code = started(pairing)
  for (let i = 0; i < PAIRING_TRIES; i++) expect(pairing.redeem(wrongOf(code), IP)).toMatchObject({ ok: false, error: "refused" })
  // That address is paused, even for the right code; another one is not.
  expect(pairing.redeem(code, IP)).toEqual({ ok: false, error: "paused", until: PAIRING_WINDOW_MS })
  expect(pairing.redeem(code, "192.168.1.10")).toEqual({ ok: true, scope: "lead" })
  expect(pairing.pausedUntil()).toBeNull()
  started(pairing)
  time = PAIRING_WINDOW_MS
  expect(pairing.redeem(started(pairing), IP)).toEqual({ ok: true, scope: "lead" })
})

test("a code ends after too many wrong tries in all, without pausing anyone", () => {
  const pairing = createPairing(() => 0)
  const code = started(pairing)
  for (let i = 0; i < CODE_WRONG_MAX; i++) expect(pairing.redeem(wrongOf(code), `10.0.0.${i}`)).toMatchObject({ ok: false, error: "refused" })
  expect(pairing.status()).toBeNull()
  expect(pairing.redeem(code, "10.0.1.1")).toMatchObject({ ok: false, error: "refused" })
  expect(pairing.redeem(started(pairing), "10.0.1.2")).toEqual({ ok: true, scope: "lead" })
})

test("past the loose cap on wrong tries in an hour, pairing pauses for everyone; start still works", () => {
  let time = 0
  const pairing = createPairing(() => time)
  for (let i = 0; i < PAIRING_GLOBAL_WRONG; i++) {
    const code = started(pairing)
    expect(pairing.redeem(wrongOf(code), `10.0.0.${i}`)).toMatchObject({ ok: false, error: "refused" })
  }
  const code = started(pairing)
  expect(pairing.redeem(code, "10.0.1.1")).toEqual({ ok: false, error: "paused", until: PAIRING_WINDOW_MS })
  expect(pairing.pausedUntil()).toBe(PAIRING_WINDOW_MS)
  time = PAIRING_WINDOW_MS
  expect(pairing.pausedUntil()).toBeNull()
  expect(pairing.redeem(started(pairing), "10.0.1.1")).toEqual({ ok: true, scope: "lead" })
})

test("a new code replaces the old one, and cancel ends it", () => {
  const pairing = createPairing(() => 0)
  const first = started(pairing)
  const second = started(pairing)
  if (first !== second) expect(pairing.redeem(first, IP)).toMatchObject({ error: "refused" })
  pairing.cancel()
  expect(pairing.redeem(second, IP)).toMatchObject({ ok: false, error: "refused" })
})

test("with no live code the reply is the same as for a wrong one, and it counts as a try", () => {
  const pairing = createPairing(() => 0)
  for (let i = 0; i < PAIRING_TRIES; i++) expect(pairing.redeem("AAAAAAAA", IP)).toMatchObject({ ok: false, error: "refused" })
  expect(pairing.redeem(started(pairing), IP)).toMatchObject({ ok: false, error: "paused" })
})

test("a code carries its scope to the device that uses it", () => {
  const pairing = createPairing(() => 0)
  const full = pairing.start("full")
  expect(full.scope).toBe("full")
  expect(pairing.status()).toMatchObject({ scope: "full" })
  expect(pairing.redeem(full.code, IP)).toEqual({ ok: true, scope: "full" })
  // A new code replaces the old one, scope and all.
  pairing.start("full")
  const lead = pairing.start("lead")
  expect(pairing.redeem(lead.code, IP)).toEqual({ ok: true, scope: "lead" })
})
