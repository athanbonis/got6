import { expect, test } from "vitest"
import { addressChoices, addressKind, hostFor, isAllowedAddress } from "../../src/server/phone/privateAddress.js"

test("private, CGNAT and ULA addresses are allowed", () => {
  for (const address of ["10.0.0.5", "172.16.0.1", "172.31.255.254", "192.168.1.5", "100.64.0.1", "100.127.255.254", "fd12:3456::1", "fc00::1"]) {
    expect(isAllowedAddress(address), address).toBe(true)
  }
})

test("public, wildcard, loopback and link-local addresses are refused", () => {
  const cases: [string, string][] = [
    ["8.8.8.8", "public"],
    ["203.0.113.20", "public"],
    ["172.32.0.1", "public"],
    ["100.128.0.1", "public"],
    ["2001:db8::1", "public"],
    ["0.0.0.0", "wildcard"],
    ["::", "wildcard"],
    ["127.0.0.1", "loopback"],
    ["127.0.0.2", "loopback"],
    ["::1", "loopback"],
    ["169.254.12.9", "link-local"],
    ["fe80::1", "link-local"],
    ["::ffff:192.168.1.5", "invalid"],
    ["localhost", "invalid"],
    ["", "invalid"],
  ]
  for (const [address, kind] of cases) {
    expect(addressKind(address), address).toBe(kind)
    expect(isAllowedAddress(address), address).toBe(false)
  }
})

test("address choices skip internal ones, flag virtual adapters and put Tailscale first", () => {
  const rows = addressChoices({
    "Wi-Fi": [{ address: "192.168.1.5", family: "IPv4", internal: false, netmask: "", mac: "", cidr: null }],
    "vEthernet (WSL)": [{ address: "172.24.160.1", family: "IPv4", internal: false, netmask: "", mac: "", cidr: null }],
    Loopback: [{ address: "127.0.0.1", family: "IPv4", internal: true, netmask: "", mac: "", cidr: null }],
    Ethernet: [{ address: "203.0.113.20", family: "IPv4", internal: false, netmask: "", mac: "", cidr: null }],
    Tailscale: [{ address: "100.101.7.42", family: "IPv4", internal: false, netmask: "", mac: "", cidr: null }],
  })
  expect(rows.map((row) => row.address)).toEqual(["100.101.7.42", "192.168.1.5", "172.24.160.1", "203.0.113.20"])
  expect(rows.find((row) => row.address === "172.24.160.1")).toMatchObject({ allowed: true, why: expect.stringContaining("Virtual") })
  expect(rows.find((row) => row.address === "203.0.113.20")).toMatchObject({ allowed: false, kind: "public" })
})

test("an IPv6 host gets brackets", () => {
  expect(hostFor("192.168.1.5", 4517)).toBe("192.168.1.5:4517")
  expect(hostFor("fd00::1", 4517)).toBe("[fd00::1]:4517")
})

test("a carrier (CGNAT) address is allowed but warned about, unless the adapter is Tailscale", () => {
  const rows = addressChoices({
    Tailscale: [{ address: "100.101.7.42", family: "IPv4", internal: false, netmask: "", mac: "", cidr: null }],
    Cellular: [{ address: "100.72.3.4", family: "IPv4", internal: false, netmask: "", mac: "", cidr: null }],
    "Wi-Fi": [{ address: "192.168.1.5", family: "IPv4", internal: false, netmask: "", mac: "", cidr: null }],
  })
  // Not offered first: a plain private address comes before it.
  expect(rows.map((row) => row.address)).toEqual(["100.101.7.42", "192.168.1.5", "100.72.3.4"])
  expect(rows.find((row) => row.address === "100.101.7.42")).toMatchObject({ allowed: true, why: null })
  expect(rows.find((row) => row.address === "100.72.3.4")).toMatchObject({ allowed: true, why: "Carrier network address; others on your carrier may reach it. Use only for Tailscale." })
})
