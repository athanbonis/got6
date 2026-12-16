import { readFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, expect, test } from "vitest"
import { cleanDeviceName, createPhoneStore, DEVICE_IDLE_MS, DEVICE_MAX_AGE_MS, FILE_NAME, FULL_IDLE_MS, FULL_MAX_AGE_MS, openPhoneStore, sessionEndsAt } from "../../src/server/phone/deviceStore.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

let dir: string | null = null
afterEach(async () => {
  if (dir !== null) await removeTempDir(dir)
  dir = null
})

test("each device gets its own token, and only a hash is written", async () => {
  dir = await makeTempDir("got6-devices-")
  const store = await openPhoneStore(dir)
  const a = await store.add("Pixel 8", "192.168.1.23", "lead")
  const b = await store.add("iPad", "192.168.1.24", "lead")
  expect(a.token).not.toBe(b.token)
  expect(a.token.length).toBeGreaterThanOrEqual(43)
  expect(store.check(a.token)?.id).toBe(a.device.id)
  expect(store.check(b.token)?.id).toBe(b.device.id)
  expect(store.check(`${a.token}x`)).toBeNull()
  expect(store.check("")).toBeNull()
  await store.settled()
  const text = await readFile(path.join(dir, FILE_NAME), "utf8")
  expect(text).not.toContain(a.token)
  expect(text).not.toContain(b.token)
  // A restart reads the hashes back, so the same tokens still work.
  const again = await openPhoneStore(dir)
  expect(again.check(a.token)?.name).toBe("Pixel 8")
})

test("a session ends after four idle hours", async () => {
  let time = 0
  const store = createPhoneStore({ file: null, now: () => time })
  const { token } = await store.add("Phone", "10.0.0.2", "lead")
  time = DEVICE_IDLE_MS - 1
  expect(store.check(token)).not.toBeNull()
  time = DEVICE_IDLE_MS
  expect(store.check(token)).toBeNull()
  expect(store.devices()).toEqual([])
  expect(store.logs().at(-1)?.text).toContain("session ended")
})

test("use refreshes the idle time, but never past seven days from pairing", async () => {
  let time = 0
  const store = createPhoneStore({ file: null, now: () => time })
  const { token, device } = await store.add("Phone", "10.0.0.2", "lead")
  // Constant use: a request every hour.
  while (time + 60 * 60_000 < DEVICE_MAX_AGE_MS) {
    time += 60 * 60_000
    expect(store.check(token)?.id).toBe(device.id)
    store.touch(device.id, "10.0.0.3")
  }
  expect(store.devices()[0]?.lastIp).toBe("10.0.0.3")
  time = DEVICE_MAX_AGE_MS
  expect(store.check(token)).toBeNull()
})

test("without a touch the idle time is not refreshed", async () => {
  let time = 0
  const store = createPhoneStore({ file: null, now: () => time })
  const { token } = await store.add("Phone", "10.0.0.2", "lead")
  time = DEVICE_IDLE_MS / 2
  expect(store.check(token)).not.toBeNull()
  time = DEVICE_IDLE_MS
  expect(store.check(token)).toBeNull()
})

test("remove signs a device out at once; remove all signs out every one", async () => {
  const store = createPhoneStore({ file: null, now: () => 0 })
  const a = await store.add("A", "10.0.0.2", "lead")
  const b = await store.add("B", "10.0.0.3", "lead")
  expect((await store.remove(a.device.id))?.name).toBe("A")
  expect(store.check(a.token)).toBeNull()
  expect(store.check(b.token)).not.toBeNull()
  expect(await store.removeAll()).toBe(1)
  expect(store.check(b.token)).toBeNull()
  expect(store.logs().map((entry) => entry.text)).toEqual(['"A" joined with Lead only', '"B" joined with Lead only', 'removed "A" (Lead only)', "removed all devices (1)"])
})

test("device names are one short plain line", () => {
  expect(cleanDeviceName("  Pixel\n8‮ ")).toBe("Pixel 8")
  expect(cleanDeviceName("")).toBe("Phone")
  expect(cleanDeviceName(42)).toBe("Phone")
  expect(cleanDeviceName("x".repeat(100))).toHaveLength(40)
})

test("a session ends when the clock goes back past its pairing or last use", async () => {
  let time = 10_000
  const store = createPhoneStore({ file: null, now: () => time })
  const first = await store.add("A", "10.0.0.2", "lead")
  time = 20_000
  const second = await store.add("B", "10.0.0.3", "lead")
  time = 30_000
  store.touch(first.device.id, "10.0.0.2")
  // Before B was paired, and before A was last seen.
  time = 15_000
  expect(store.check(second.token)).toBeNull()
  expect(store.check(first.token)).toBeNull()
})

test("a device saved before scopes reads as Lead only", () => {
  const saved = { on: false, devices: [{ id: "d1", name: "Old", tokenHash: "a".repeat(64), pairedAt: 0, lastSeen: 0, lastIp: "10.0.0.2" }, { id: "d2", name: "Odd", tokenHash: "b".repeat(64), pairedAt: 0, lastSeen: 0, lastIp: "", scope: "root" }] }
  const store = createPhoneStore({ file: null, now: () => 0, initial: JSON.stringify(saved) })
  expect(store.devices().map((device) => device.scope)).toEqual(["lead", "lead"])
})

test("a Full access session lasts seven idle days and thirty days in all", async () => {
  let time = 0
  const store = createPhoneStore({ file: null, now: () => time })
  const { token, device } = await store.add("Laptop", "10.0.0.2", "full")
  expect(device.scope).toBe("full")
  expect(sessionEndsAt(device)).toBe(FULL_IDLE_MS)
  time = FULL_IDLE_MS - 1
  expect(store.check(token)).not.toBeNull()
  time = FULL_IDLE_MS
  expect(store.check(token)).toBeNull()
  // Used every day: still ends thirty days after pairing.
  time = 0
  const again = await store.add("Laptop", "10.0.0.2", "full")
  while (time + 24 * 60 * 60_000 < FULL_MAX_AGE_MS) {
    time += 24 * 60 * 60_000
    expect(store.check(again.token)).not.toBeNull()
    store.touch(again.device.id, "10.0.0.2")
  }
  time = FULL_MAX_AGE_MS
  expect(store.check(again.token)).toBeNull()
})

test("setScope saves, logs and changes the session length", async () => {
  dir = await makeTempDir("got6-devices-")
  let time = 0
  const store = createPhoneStore({ file: path.join(dir, FILE_NAME), now: () => time })
  const { token, device } = await store.add("Pixel 8", "10.0.0.2", "lead")
  expect((await store.setScope(device.id, "full"))?.scope).toBe("full")
  expect(await store.setScope("nope", "full")).toBeNull()
  time = DEVICE_IDLE_MS
  expect(store.check(token)?.scope).toBe("full")
  await store.settled()
  const again = createPhoneStore({ file: null, now: () => time, initial: await readFile(path.join(dir, FILE_NAME), "utf8") })
  expect(again.devices()[0]?.scope).toBe("full")
  await store.setScope(device.id, "lead")
  // Back to Lead only: the shorter idle time applies at once.
  expect(store.check(token)).toBeNull()
  expect(store.logs().map((entry) => entry.text)).toEqual(expect.arrayContaining(['"Pixel 8" joined with Lead only', '"Pixel 8" access changed to Full access', '"Pixel 8" access changed to Lead only']))
})

test("an older config reads as address mode; a bad Tailscale name or port is dropped", async () => {
  const old = createPhoneStore({ file: null, initial: JSON.stringify({ on: true, address: "192.168.1.5", adapter: "Wi-Fi" }) })
  expect(old.config()).toEqual({ on: true, mode: "address", address: "192.168.1.5", adapter: "Wi-Fi", hostName: null, port: null })
  const serve = createPhoneStore({ file: null, initial: JSON.stringify({ on: true, mode: "tailscale-serve", hostName: "studio-pc.tail4c2e.ts.net", port: 4590 }) })
  expect(serve.config()).toMatchObject({ mode: "tailscale-serve", hostName: "studio-pc.tail4c2e.ts.net", port: 4590 })
  for (const [hostName, port] of [["https://studio-pc.tail4c2e.ts.net", 0], ["studio-pc.tail4c2e.ts.net:443", 70000], ["Studio-PC.tail4c2e.ts.net", 1.5], ["studio-pc.example.com", "4590"]]) {
    const bad = createPhoneStore({ file: null, initial: JSON.stringify({ mode: "tailscale-serve", hostName, port }) })
    expect(bad.config()).toMatchObject({ mode: "tailscale-serve", hostName: null, port: null })
  }
  expect(createPhoneStore({ file: null, initial: JSON.stringify({ mode: "other" }) }).config().mode).toBe("address")
})

test("the config round-trips through the file with its mode, name and port", async () => {
  dir = await makeTempDir("got6-devices-")
  const store = await openPhoneStore(dir)
  await store.setConfig({ on: true, mode: "tailscale-serve", address: null, adapter: null, hostName: "studio-pc.tail4c2e.ts.net", port: 4591 })
  await store.settled()
  expect((await openPhoneStore(dir)).config()).toEqual({ on: true, mode: "tailscale-serve", address: null, adapter: null, hostName: "studio-pc.tail4c2e.ts.net", port: 4591 })
})
