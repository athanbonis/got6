import { expect, test } from "vitest"
import { readTailscale } from "../../web/src/phoneApi.js"
import { showsHttpWarning } from "../../web/src/phoneView.js"
import { commandStep, nameChanged, nameStep, prefillName, reachLine, tailscaleStep } from "../../web/src/serveSetupView.js"

const NAME = "studio-pc.tail4c2e.ts.net"
const found = { found: true, dnsName: NAME, machine: "studio-pc", ips: ["fd7a:115c:a1e0::1", "100.101.7.22"] }
const none = { found: false, dnsName: null, machine: null, ips: [] }
const serveView = { on: true, mode: "tailscale-serve" as const, hostName: NAME, port: 4590 }

test("step 1 shows the machine and its IPv4 address, or how to get Tailscale", () => {
  expect(tailscaleStep(null)).toEqual({ done: false, title: "Looking for Tailscale…", line: "" })
  expect(tailscaleStep(found)).toEqual({ done: true, title: "Tailscale is on this PC", line: "studio-pc · 100.101.7.22" })
  expect(tailscaleStep(none)).toMatchObject({ done: false, title: "Tailscale not found on this PC" })
})

test("step 2 takes the found name, or a typed one once it is a .ts.net name", () => {
  expect(nameStep(NAME, found)).toEqual({ done: true, name: NAME, line: `Found: ${NAME} (turn on HTTPS certificates in the Tailscale admin if this is missing)` })
  expect(nameStep(` https://Other-PC.tail4c2e.ts.net/ `, found)).toMatchObject({ done: true, name: "other-pc.tail4c2e.ts.net", line: expect.stringMatching(/^Using: other-pc/) })
  expect(nameStep("studio-pc.example.com", found)).toMatchObject({ done: false, name: null })
  expect(nameStep("", { ...found, dnsName: null })).toMatchObject({ done: false, line: expect.stringContaining("HTTPS certificates") })
  expect(prefillName({ hostName: null }, found)).toBe(NAME)
  expect(prefillName({ hostName: "saved.tail1.ts.net" }, found)).toBe("saved.tail1.ts.net")
  expect(prefillName({ hostName: null }, none)).toBe("")
})

test("step 3 shows the command only once the name is saved and on", () => {
  expect(commandStep(serveView)).toBe("tailscale serve --bg http://127.0.0.1:4590")
  expect(commandStep({ ...serveView, on: false })).toBeNull()
  expect(commandStep({ ...serveView, mode: "address" })).toBeNull()
  expect(commandStep({ ...serveView, port: null })).toBeNull()
  expect(nameChanged(serveView, NAME)).toBe(false)
  expect(nameChanged(serveView, "other.tail1.ts.net")).toBe(true)
  expect(nameChanged({ ...serveView, on: false }, NAME)).toBe(true)
  expect(nameChanged(serveView, null)).toBe(false)
})

test("the reach line waits, then says it answers", () => {
  expect(reachLine(NAME, null)).toEqual({ tone: "waiting", text: `Waiting for https://${NAME} to answer…` })
  expect(reachLine(NAME, { reachable: false }).tone).toBe("waiting")
  expect(reachLine(NAME, { reachable: true })).toEqual({ tone: "ok", text: `https://${NAME} answers.` })
})

test("detection reads safely; the plain-HTTP warning is for http only", () => {
  expect(readTailscale(found)).toEqual(found)
  expect(readTailscale({ found: true, ips: ["1", 2] })).toEqual({ found: true, dnsName: null, machine: null, ips: ["1"] })
  expect(readTailscale(null)).toBeNull()
  expect(showsHttpWarning("http:")).toBe(true)
  expect(showsHttpWarning("https:")).toBe(false)
})
