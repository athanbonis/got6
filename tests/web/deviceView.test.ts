import { expect, test } from "vitest"
import { afterScopeCheck, afterUnauthorized, asksBeforeScope, codeLeftText, deviceLine, deviceScreen, FULL_ACCESS_WARNING, lastSeenText, pairAddress, pairCodeFromLocation, pairedText, pairingOutcome, SCOPE_LABEL, scopeOf, scopeText, signedInText } from "../../web/src/deviceView.js"
import { readMe, readPairing } from "../../web/src/phoneApi.js"

const me = (scope: "lead" | "full") => ({ ok: true as const, value: { name: "Pixel 8", pairedAt: 0, endsAt: 1, scope } })

test("a device page shows the app its scope allows", () => {
  expect(deviceScreen(me("full"), 0)).toEqual({ kind: "full" })
  expect(deviceScreen(me("lead"), 0)).toEqual({ kind: "lead" })
  expect(deviceScreen({ ok: false, error: "signed_out", status: 401 }, 0)).toEqual({ kind: "pair", note: null })
  const offline = deviceScreen({ ok: false, error: "network", status: 0 }, 0)
  expect(offline.kind).toBe("pair")
  expect(offline.kind === "pair" && offline.note).toContain("same network")
})

test("a 401 in use goes back to pairing; while pairing it changes nothing", () => {
  expect(afterUnauthorized({ kind: "full" })).toEqual({ kind: "pair", note: "You're signed out. Pair again from the computer." })
  expect(afterUnauthorized({ kind: "lead" })?.kind).toBe("pair")
  expect(afterUnauthorized({ kind: "pair", note: null })).toBeNull()
  expect(afterUnauthorized({ kind: "loading" })).toBeNull()
  expect(afterUnauthorized({ kind: "paired" })).toBeNull()
})

test("scope reads safely and maps to its words", () => {
  expect(scopeOf("full")).toBe("full")
  expect(scopeOf("lead")).toBe("lead")
  expect(scopeOf("admin")).toBe("lead")
  expect(scopeOf(undefined)).toBe("lead")
  expect(SCOPE_LABEL).toEqual({ full: "Full access", lead: "Lead only" })
  expect(scopeText("full")).toBe("Full access: every project, agent and the Lead, including Allow and Deny. Stays signed in 7 days idle, 30 days at most.")
  expect(scopeText("lead")).toBe('Lead only: the Lead\'s chat, its Decision cards and "Where we stand". Stays signed in 4 hours idle, 7 days at most.')
  expect(signedInText("full")).toContain("30 days")
  expect(signedInText("lead")).toContain("7 days")
  expect(pairedText("Pixel 8", "full")).toBe("Pixel 8 has full access to Got6.")
  expect(pairedText("Pixel 8", "lead")).toBe("Pixel 8 can reach the Lead on Got6.")
})

test("the code comes from /pair#CODE or an older #pair= link", () => {
  expect(pairCodeFromLocation("/pair", "#ab3d-7kqx")).toBe("AB3D7KQX")
  expect(pairCodeFromLocation("/pair/", "#AB3D7KQX")).toBe("AB3D7KQX")
  expect(pairCodeFromLocation("/", "#pair=AB3D7KQX")).toBe("AB3D7KQX")
  expect(pairCodeFromLocation("/", "#AB3D7KQX")).toBeNull()
  expect(pairCodeFromLocation("/pair", "")).toBeNull()
  expect(pairCodeFromLocation("/pair", "#<script>")).toBe("SCRPT")
})

test("the address to type drops the scheme and the code", () => {
  expect(pairAddress("http://192.168.1.5:4517/pair#AB3D7KQX")).toBe("192.168.1.5:4517/pair")
  expect(pairAddress("https://studio.example.ts.net/pair")).toBe("studio.example.ts.net/pair")
})

test("countdown and expiry", () => {
  expect(codeLeftText(102_000, 0)).toBe("Works once · ends in 1:42")
  expect(codeLeftText(1_500, 1_000)).toBe("Works once · ends in 0:01")
  expect(codeLeftText(60_000, 0)).toBe("Works once · ends in 1:00")
  expect(codeLeftText(1_000, 1_000)).toBe("This code ran out. Make a new one.")
  expect(codeLeftText(0, 5_000)).toBe("This code ran out. Make a new one.")
})

test("a code ends when a device pairs, the server drops it, or time runs out", () => {
  const pairing = { expiresAt: 100, before: ["a"] }
  const device = (id: string) => ({ id, name: id, pairedAt: 0, lastSeen: 0, lastIp: "x", endsAt: 0, scope: "lead" as const })
  expect(pairingOutcome(pairing, { devices: [device("a")], pairing: { expiresAt: 100, scope: "lead" as const, triesLeft: 5 } }, 50)).toBe("open")
  expect(pairingOutcome(pairing, { devices: [device("a"), device("b")], pairing: null }, 50)).toBe("paired")
  expect(pairingOutcome(pairing, { devices: [device("a")], pairing: null }, 50)).toBe("ended")
  expect(pairingOutcome(pairing, { devices: [device("a")], pairing: { expiresAt: 100, scope: "lead" as const, triesLeft: 5 } }, 100)).toBe("ended")
})

test("last seen and the device line", () => {
  const hour = 3_600_000
  expect(lastSeenText(0, 60_000)).toBe("Active now")
  expect(lastSeenText(0, 20 * 60_000)).toBe("Last seen 20 min ago")
  expect(lastSeenText(0, 2 * hour)).toBe("Last seen 2 h ago")
  expect(lastSeenText(0, 50 * hour)).toBe("Last seen 2 d ago")
  const paired = Date.UTC(2026, 11, 14, 12)
  const line = deviceLine({ lastSeen: paired, pairedAt: paired, endsAt: Date.UTC(2027, 0, 13, 12), lastIp: "100.64.0.2" }, paired + 60_000, "en-US")
  expect(line).toBe("Active now · from 100.64.0.2 · paired Dec 14 · signed in until Jan 13")
  expect(deviceLine({ lastSeen: 0, pairedAt: 0, endsAt: 10, lastIp: "x" }, 50 * hour, "en-US")).toMatch(/signed out$/)
})

test("API replies are read with a light shape check", () => {
  expect(readMe({ name: "Mac", pairedAt: 1, endsAt: 2, scope: "full" })).toEqual({ name: "Mac", pairedAt: 1, endsAt: 2, scope: "full" })
  expect(readMe({ device: { name: "Mac", pairedAt: 1, endsAt: 2, scope: "full" } })?.scope).toBe("full")
  expect(readMe({ name: "Mac", pairedAt: 1, endsAt: 2 })?.scope).toBe("lead")
  expect(readMe({ name: "Mac" })).toBeNull()
  expect(readPairing({ code: "AB3D7KQX", expiresAt: 5, scope: "full", pairUrl: "http://h:1/pair#AB3D7KQX" })).toEqual({ code: "AB3D7KQX", expiresAt: 5, scope: "full", pairUrl: "http://h:1/pair#AB3D7KQX" })
  expect(readPairing({ code: "AB3D7KQX", expiresAt: 5, scope: "lead", pairUrl: null })?.pairUrl).toBeNull()
  expect(readPairing({ code: "AB3D7KQX", expiresAt: 5, url: "http://h:1/#pair=AB3D7KQX" })).toEqual({ code: "AB3D7KQX", expiresAt: 5, scope: "lead", pairUrl: "http://h:1/#pair=AB3D7KQX" })
  expect(readPairing({ code: 1 })).toBeNull()
})

test("a 403 in the whole app moves a device taken down to Lead only onto the Lead's page; nothing else changes", () => {
  expect(afterScopeCheck({ kind: "full" }, me("lead"))).toEqual({ kind: "lead" })
  expect(afterScopeCheck({ kind: "full" }, me("full"))).toBeNull()
  // A blip on the network never signs it out from here; a 401 does that.
  expect(afterScopeCheck({ kind: "full" }, { ok: false, error: "network", status: 0 })).toBeNull()
  expect(afterScopeCheck({ kind: "lead" }, me("lead"))).toBeNull()
  expect(afterScopeCheck({ kind: "pair", note: null }, me("lead"))).toBeNull()
})

test("a broken pairing link never throws", () => {
  expect(pairCodeFromLocation("/pair", "#%E0%A4%A")).toBeNull()
  expect(pairCodeFromLocation("/", "#pair=%")).toBeNull()
})

test("giving Full access says the device can run commands on this PC, and only a raise asks first", () => {
  expect(FULL_ACCESS_WARNING).toContain("can run commands on this PC")
  expect(asksBeforeScope("lead", "full")).toBe(true)
  expect(asksBeforeScope("full", "lead")).toBe(false)
  expect(asksBeforeScope("full", "full")).toBe(false)
})
