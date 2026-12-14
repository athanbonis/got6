import { expect, test } from "vitest"
import { cleanServeHostName, isServeHostName, serveCommand } from "../../src/shared/phoneServe.js"
import { bindAddress, deviceOrigin, pickServePort } from "../../src/server/phone/deviceHost.js"
import { listenerNeeded } from "../../src/server/phone/phoneRoutes.js"

const NAME = "studio-pc.tail4c2e.ts.net"

test("Tailscale names: lowercase, under .ts.net, no scheme, port or path", () => {
  for (const good of [NAME, "a.b.ts.net", "pc-2.tail-x.ts.net"]) expect(isServeHostName(good), good).toBe(true)
  for (const bad of ["ts.net", "x.ts.net", `${NAME}.`, `https://${NAME}`, `${NAME}:443`, `${NAME}/x`, "Studio-PC.tail4c2e.ts.net", "studio_pc.tail4c2e.ts.net", "-pc.tail4c2e.ts.net", "studio-pc.example.com", "100.101.7.22", "", 42, null]) {
    expect(isServeHostName(bad), String(bad)).toBe(false)
  }
  expect(cleanServeHostName(`  HTTPS://Studio-PC.tail4c2e.ts.net./pair `)).toBe(NAME)
})

test("address mode takes only its own address and port, over http", () => {
  expect(deviceOrigin({ mode: "address", address: "192.168.1.5", port: 4517 }, 4517)).toEqual({ hosts: ["192.168.1.5:4517"], origin: "http://192.168.1.5:4517", secure: false, name: "192.168.1.5:4517" })
  expect(deviceOrigin({ mode: "address", address: "fd00::5", port: 0 }, 4600)?.hosts).toEqual(["[fd00::5]:4600"])
  expect(bindAddress({ mode: "address", address: "192.168.1.5", port: 1 })).toBe("192.168.1.5")
})

test("serve mode takes the name alone or with :443, over https, and binds loopback", () => {
  const target = { mode: "tailscale-serve" as const, hostName: NAME, port: 4590 }
  const origin = deviceOrigin(target, 4590)
  expect(origin).toEqual({ hosts: [NAME, `${NAME}:443`], origin: `https://${NAME}`, secure: true, name: NAME })
  for (const refused of ["127.0.0.1:4590", "127.0.0.1", "100.101.7.22", "100.101.7.22:443", `${NAME}:4590`, `${NAME}:80`, "other.tail4c2e.ts.net", `${NAME}.evil.example`, "localhost:4590"]) {
    expect(origin?.hosts.includes(refused), refused).toBe(false)
  }
  expect(bindAddress(target)).toBe("127.0.0.1")
  expect(deviceOrigin({ ...target, hostName: "evil.example" }, 4590)).toBeNull()
})

test("the command points Tailscale Serve at the saved local port", () => {
  expect(serveCommand(4590)).toBe("tailscale serve --bg http://127.0.0.1:4590")
})

test("the serve port is the first free one of the list", async () => {
  const taken = new Set([4590, 4591])
  expect(await pickServePort([4590, 4591, 4592, 4593], async (port) => !taken.has(port))).toBe(4592)
  expect(await pickServePort([4590, 4591], async (port) => !taken.has(port))).toBeNull()
})

test("the listener is needed only while on and a device, a code or a setup check calls for it", () => {
  const base = { on: true, devices: 0, codeOpen: false, checkUntil: 0, now: 1000 }
  expect(listenerNeeded(base)).toBe(false)
  expect(listenerNeeded({ ...base, devices: 1 })).toBe(true)
  expect(listenerNeeded({ ...base, codeOpen: true })).toBe(true)
  expect(listenerNeeded({ ...base, checkUntil: 1001 })).toBe(true)
  expect(listenerNeeded({ ...base, checkUntil: 1000 })).toBe(false)
  expect(listenerNeeded({ ...base, on: false, devices: 2, codeOpen: true, checkUntil: 5000 })).toBe(false)
})
