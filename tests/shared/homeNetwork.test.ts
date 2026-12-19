import { expect, test } from "vitest"
import { isHomeNetworkHost, keyCrossesPlainHttp } from "../../src/shared/homeNetwork.js"

test("home network hosts: this computer, private ranges, Tailscale and .local only", () => {
  for (const host of ["localhost", "127.0.0.1", "127.5.6.7", "[::1]", "10.0.0.2", "172.16.0.1", "172.31.255.255", "192.168.1.5", "100.64.0.1", "100.127.255.254", "studio.local", "my-pc.home.local"]) expect(isHomeNetworkHost(host)).toBe(true)
  for (const host of ["example.com", "8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.0.1", "100.63.0.1", "100.128.0.1", "192.168.1.5.evil.com", "localhost.evil.com", "local", ".local", "evil.local.com", "256.1.1.1", "10.0.0", ""]) expect(isHomeNetworkHost(host)).toBe(false)
})

test("a key crosses plain http only when sent over http to another machine", () => {
  expect(keyCrossesPlainHttp("http://192.168.1.5:11434")).toBe(true)
  expect(keyCrossesPlainHttp("http://studio.local:1234")).toBe(true)
  for (const address of ["http://127.0.0.1:11434", "http://localhost:8080", "http://[::1]:8080", "https://192.168.1.5", "https://gw.example.com", "nope", ""]) expect(keyCrossesPlainHttp(address)).toBe(false)
})
