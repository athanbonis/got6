import { expect, test } from "vitest"
import { detectTailscale, MISSING, NOT_FOUND, parseTailscaleStatus } from "../../src/server/phone/tailscale.js"

// A fake runner only: the real `tailscale` never runs here.

const status = (self: object, extra: object = {}) => JSON.stringify({ BackendState: "Running", Self: self, ...extra })

test("the name loses its trailing dot; the machine is its first label", () => {
  expect(parseTailscaleStatus(status({ DNSName: "studio-pc.tail4c2e.ts.net.", TailscaleIPs: ["100.101.7.22", "fd7a:115c:a1e0::1"] }))).toEqual({
    found: true,
    state: "running",
    https: false,
    phones: [],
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
  expect(parseTailscaleStatus(status({ DNSName: "pc.example.com.", TailscaleIPs: ["100.1.1.1", 5] }))).toMatchObject({ found: true, dnsName: null, machine: null, ips: ["100.1.1.1"] })
})

test("no tailscale command is missing; one that fails or times out is stopped", async () => {
  expect(await detectTailscale(async () => Promise.reject(Object.assign(new Error("spawn tailscale ENOENT"), { code: "ENOENT" })))).toEqual(MISSING)
  expect(await detectTailscale(async () => Promise.reject(new Error("failed to connect to local tailscaled")))).toEqual(NOT_FOUND)
  expect(NOT_FOUND.state).toBe("stopped")
  expect(await detectTailscale(async () => status({ DNSName: "pc.tail1.ts.net.", TailscaleIPs: ["100.2.2.2"] }))).toMatchObject({ found: true, machine: "pc" })
})

test("HTTPS certificates show as cert domains; phones and tablets on the account are listed by name", () => {
  const text = status(
    { DNSName: "pc.tail1.ts.net.", TailscaleIPs: ["100.2.2.2"] },
    {
      CertDomains: ["pc.tail1.ts.net"],
      Peer: {
        a: { HostName: "iPhone", OS: "iOS", Online: true },
        b: { HostName: "laptop", OS: "linux", Online: true },
        c: { HostName: "Pixel", OS: "android", Online: false },
      },
    },
  )
  expect(parseTailscaleStatus(text)).toMatchObject({ https: true, phones: [{ name: "iPhone", online: true }, { name: "Pixel", online: false }] })
  expect(parseTailscaleStatus(status({ DNSName: "pc.tail1.ts.net.", TailscaleIPs: ["100.2.2.2"] }, { CertDomains: [] }))).toMatchObject({ https: false, phones: [] })
})
