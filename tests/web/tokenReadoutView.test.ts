import { expect, test } from "vitest"
import { accountText, accountWarning, cacheLabel, leadHeadline, leadPill, readTokenReadout } from "../../web/src/tokenReadoutView.js"

const period = { total: 200, lead: { tokens: 50, percent: 25 }, agents: [{ paneId: "a", label: "jacky", tokens: 150, percent: 75, lead: false, cachePercent: null }], cacheReads: 9 }

test("a good reading is kept; a broken one is null", () => {
  expect(readTokenReadout({ today: period, week: period })).toEqual({ today: period, week: period })
  expect(readTokenReadout({ today: period })).toBeNull()
  expect(readTokenReadout({ today: { ...period, agents: [{}] }, week: period })).toBeNull()
})

test("the headline names the lead's share; empty or leadless gives none", () => {
  expect(leadHeadline(period, "today")).toBe("Lead: 25% of today's tokens")
  expect(leadHeadline(period, "week")).toBe("Lead: 25% of the last 7 days' tokens")
  expect(leadHeadline({ ...period, total: 0 }, "today")).toBeNull()
  expect(leadHeadline({ ...period, lead: null }, "today")).toBeNull()
})

test("the lead pill shows only when the name doesn't already say lead", () => {
  expect(leadPill({ paneId: "l", label: "jacky", tokens: 1, percent: 1, lead: true, cachePercent: null })).toBe(true)
  expect(leadPill({ paneId: "l", label: "Lead", tokens: 1, percent: 1, lead: true, cachePercent: null })).toBe(false)
  expect(leadPill({ paneId: "a", label: "lynx", tokens: 1, percent: 1, lead: false, cachePercent: null })).toBe(false)
})

test("the cache label shows the hit rate, or nothing when the engine reports none", () => {
  const agent = { paneId: "a", label: "jacky", tokens: 1, percent: 1, lead: false, cachePercent: null }
  expect(cacheLabel({ ...agent, cachePercent: 92 })).toBe("cache 92%")
  expect(cacheLabel({ ...agent, cachePercent: null })).toBeNull()
  expect(readTokenReadout({ today: { ...period, agents: [{ ...agent, cachePercent: "x" }] }, week: period })).toBeNull()
})

const base = { paneId: "a", label: "jacky", tokens: 1, percent: 1, lead: false, cachePercent: null }
const acct = { label: "orderify", folder: "~/.claude-orderify", isDefault: false, differs: false, expected: null }

test("the account line names the account, its folder and the default; nothing without an account", () => {
  expect(accountText(base)).toBeNull()
  expect(accountText({ ...base, account: acct })).toBe("orderify · ~/.claude-orderify")
  expect(accountText({ ...base, account: { ...acct, label: "Usual login", folder: "~/.claude", isDefault: true } })).toBe("Usual login (default) · ~/.claude")
})

test("a mismatch with the space's setting warns and names the expected account", () => {
  expect(accountWarning({ ...base, account: acct })).toBeNull()
  expect(accountWarning({ ...base, account: { ...acct, differs: true, expected: "Usual login" } })).toBe("Running on orderify, but its space is set to Usual login.")
})

test("a broken account makes the reading null", () => {
  const today = { ...period, agents: [{ ...base, account: { label: 1 } }] }
  expect(readTokenReadout({ today, week: period })).toBeNull()
  expect(readTokenReadout({ today: { ...period, agents: [{ ...base, account: acct }] }, week: period })).not.toBeNull()
})
