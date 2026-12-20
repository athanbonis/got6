import { expect, test } from "vitest"
import type { PhoneLeadView } from "../../src/shared/phone.js"
import { aboutPrefix, addressPill, cleanCode, codeForDisplay, countdownText, defaultAddress, deviceState, guessDeviceName, moveStep, pairCodeFromHash, PHONE_HTTP_SHORT, PLAIN_HTTP_WARNING, pairErrorText, sendRoute, sessionLeftText } from "../../web/src/phoneView.js"
import { qrPath } from "../../web/src/qrPath.js"

test("the pairing code comes from the QR link's fragment, cleaned", () => {
  expect(pairCodeFromHash("#pair=AB3D7KQX")).toBe("AB3D7KQX")
  expect(pairCodeFromHash("#pair=ab3d-7kqx")).toBe("AB3D7KQX")
  expect(pairCodeFromHash("#x=1&pair=AB3D7KQX")).toBe("AB3D7KQX")
  expect(pairCodeFromHash("#nothing")).toBeNull()
  expect(pairCodeFromHash("")).toBeNull()
  expect(pairCodeFromHash("#pair=<script>")).toBe("SCRPT")
})

test("typed codes lose spaces, dashes and characters a code never has", () => {
  expect(cleanCode(" ab3d 7kqx ")).toBe("AB3D7KQX")
  expect(cleanCode("O0I1LM")).toBe("M")
  expect(cleanCode("ABCDEFGHJK")).toBe("ABCDEFGH")
  expect(codeForDisplay("AB3D7KQX")).toBe("AB3D 7KQX")
})

test("pairing errors read plainly", () => {
  // Wrong and expired read the same: the server doesn't say which.
  expect(pairErrorText("wrong_code", {}, 0)).toBe("Wrong or expired code. Check it, or start pairing again on the computer.")
  expect(pairErrorText("paused", { until: 10 * 60_000 }, 0)).toBe("Too many wrong codes. Try again in 10 minutes.")
  expect(pairErrorText("network", {}, 0)).toContain("same network")
})

test("countdown and session times", () => {
  expect(countdownText(102_000)).toBe("1:42")
  expect(countdownText(-5)).toBe("0:00")
  expect(sessionLeftText(4 * 3_600_000, 0)).toBe("4 h left")
  expect(sessionLeftText(3 * 86_400_000, 0)).toBe("3 d left")
  expect(sessionLeftText(90_000, 0)).toBe("2 min left")
  expect(sessionLeftText(0, 0)).toBe("signed out")
})

test("a running lead gets a message; otherwise the job route", () => {
  const view = (running: boolean): PhoneLeadView => ({ lead: { name: "Got6", paneId: "w9:p1", status: "idle", running }, paused: false, messages: [], decisions: [], sets: [] })
  expect(sendRoute(view(true))).toEqual({ kind: "message", paneId: "w9:p1" })
  expect(sendRoute(view(false))).toEqual({ kind: "job" })
  expect(sendRoute({ lead: null, paused: false, messages: [], decisions: [], sets: [] })).toEqual({ kind: "job" })
  expect(sendRoute(null)).toEqual({ kind: "job" })
})

test("the address picker starts on the saved address when still allowed, else the first allowed one", () => {
  const rows = [
    { address: "100.64.1.2", adapter: "Tailscale", allowed: true, why: null },
    { address: "192.168.1.5", adapter: "Wi-Fi", allowed: true, why: null },
    { address: "8.8.8.8", adapter: "x", allowed: false, why: "public" },
  ]
  expect(defaultAddress(rows, "192.168.1.5")).toBe("192.168.1.5")
  expect(defaultAddress(rows, "8.8.8.8")).toBe("100.64.1.2")
  expect(defaultAddress([], null)).toBeNull()
})

test("device names from the browser", () => {
  expect(guessDeviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone")
  expect(guessDeviceName("Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A)")).toBe("Pixel 8")
  expect(guessDeviceName("Mozilla/5.0 (Linux; Android 10; K) Chrome/130")).toBe("Android phone")
  expect(guessDeviceName("curl/8")).toBe("Phone")
})

test("a QR path draws only unit squares inside the code", () => {
  const { size, d } = qrPath("http://192.168.1.5:4517/#pair=AB3D7KQX")
  expect(size).toBeGreaterThanOrEqual(21)
  expect(d).toMatch(/^(M\d+ \d+h1v1h-1z)+$/)
  for (const [, x, y] of d.matchAll(/M(\d+) (\d+)/g)) {
    expect(Number(x)).toBeLessThan(size)
    expect(Number(y)).toBeLessThan(size)
  }
})

test("the compact banner is short and the full warning stays reachable", () => {
  expect(PHONE_HTTP_SHORT.length).toBeLessThan(50)
  expect(PLAIN_HTTP_WARNING).toContain("anyone on this network")
})

test("aboutPrefix puts the question in front and keeps typed text", () => {
  expect(aboutPrefix("", "Up or down?")).toBe("About Up or down?: ")
  expect(aboutPrefix("my words", "Up or down?")).toBe("About Up or down?: my words")
})

test("deviceState and addressPill", () => {
  expect(deviceState({ lastSeen: 1000 }, 1000 + 60_000)).toBe("Active")
  expect(deviceState({ lastSeen: 1000 }, 1000 + 16 * 60_000)).toBe("Idle")
  expect(addressPill({ allowed: false, why: "Public" }).text).toBe("Not allowed")
  expect(addressPill({ allowed: true, why: "Virtual" }).text).toBe("Odd")
  expect(addressPill({ allowed: true, why: null }).text).toBe("Private")
})

test("while on, another way or address waits for Switch and says what it closes", () => {
  const device = { id: "d1" } as never
  const home = { on: true, mode: "address", address: "192.168.1.5", hostName: null, devices: [] } as const
  expect(moveStep({ ...home, on: false, devices: [] }, "tailscale-serve", null)).toBeNull()
  expect(moveStep({ ...home, devices: [] }, "address", "192.168.1.5")).toBeNull()
  expect(moveStep({ ...home, devices: [device] }, "address", "10.0.0.4")).toEqual({ line: "Not in use yet. Switching closes 192.168.1.5. Paired devices then open the new address and pair again.", action: "switch" })
  // No saved Tailscale name yet: Setup makes the move.
  expect(moveStep({ ...home, devices: [] }, "tailscale-serve", "192.168.1.5")).toEqual({ line: "Not in use yet. Finishing Setup closes 192.168.1.5.", action: "setup" })
  const away = { on: true, mode: "tailscale-serve", address: "192.168.1.5", hostName: "pc.tail.ts.net", devices: [] } as const
  expect(moveStep({ ...away, devices: [] }, "tailscale-serve", "10.0.0.4")).toBeNull()
  expect(moveStep({ ...away, devices: [] }, "address", "192.168.1.5")).toMatchObject({ line: "Not in use yet. Switching closes pc.tail.ts.net.", action: "switch" })
  expect(moveStep({ ...away, devices: [] }, "address", null)).toMatchObject({ action: null })
})
