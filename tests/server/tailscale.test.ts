import { expect, test } from "vitest"
import { detectTailscale, NOT_FOUND, parseTailscaleStatus } from "../../src/server/phone/tailscale.js"

// A fake runner only: the real `tailscale` never runs here.

const status = (self: object, extra: object = {}) => JSON.stringify({ BackendState: "Running", Self: self, ...extra })

test("the name loses its trailing dot; the machine is its first label", () => {
  expect(parseTailscaleStatus(status({ DNSName: "studio-pc.tail4c2e.ts.net.", TailscaleIPs: ["100.101.7.22", "fd7a:115c:a1e0::1"] }))).toEqual({
    found: true,
    dnsName: "studio-pc.tail4c2e.ts.net",
    machine: "studio-pc",
    ips: ["100.101.7.22", "fd7a:115c:a1e0::1"],
  })
})

test("stopped, signed out, odd or empty output is not found; a name off .ts.net is left blank", () => {
  expect(parseTailscaleStatus("not json")).toEqual(NOT_FOUND)
  expect(parseTailscaleStatus("{}")).toEqual(NOT_FOUND)
  expect(parseTailscaleStatus(JSON.stringify({ BackendState: "Stopped", Self: { DNSName: "a.b.ts.net.", TailscaleIPs: ["100.1.1.1"] } }))).toEqual(NOT_FOUND)
  expect(parseTailscaleStatus(status({ DNSName: "", TailscaleIPs: [] }))).toEqual(NOT_FOUND)
  expect(parseTailscaleStatus(status({ DNSName: "pc.example.com.", TailscaleIPs: ["100.1.1.1", 5] }))).toEqual({ found: true, dnsName: null, machine: null, ips: ["100.1.1.1"] })
})

test("a runner that fails or times out is not found", async () => {
  expect(await detectTailscale(async () => Promise.reject(new Error("ENOENT")))).toEqual(NOT_FOUND)
  expect(await detectTailscale(async () => status({ DNSName: "pc.tail1.ts.net.", TailscaleIPs: ["100.2.2.2"] }))).toMatchObject({ found: true, machine: "pc" })
})
