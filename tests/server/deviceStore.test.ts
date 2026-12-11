import { readFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, expect, test } from "vitest"
import { cleanDeviceName, createPhoneStore, DEVICE_IDLE_MS, DEVICE_MAX_AGE_MS, FILE_NAME, openPhoneStore } from "../../src/server/phone/deviceStore.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

let dir: string | null = null
afterEach(async () => {
  if (dir !== null) await removeTempDir(dir)
  dir = null
})

test("each device gets its own token, and only a hash is written", async () => {
  dir = await makeTempDir("got6-devices-")
  const store = await openPhoneStore(dir)
  const a = await store.add("Pixel 8", "192.168.1.23")
  const b = await store.add("iPad", "192.168.1.24")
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
  const { token } = await store.add("Phone", "10.0.0.2")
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
  const { token, device } = await store.add("Phone", "10.0.0.2")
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
  const { token } = await store.add("Phone", "10.0.0.2")
  time = DEVICE_IDLE_MS / 2
  expect(store.check(token)).not.toBeNull()
  time = DEVICE_IDLE_MS
  expect(store.check(token)).toBeNull()
})

test("remove signs a device out at once; remove all signs out every one", async () => {
  const store = createPhoneStore({ file: null, now: () => 0 })
  const a = await store.add("A", "10.0.0.2")
  const b = await store.add("B", "10.0.0.3")
  expect((await store.remove(a.device.id))?.name).toBe("A")
  expect(store.check(a.token)).toBeNull()
  expect(store.check(b.token)).not.toBeNull()
  expect(await store.removeAll()).toBe(1)
  expect(store.check(b.token)).toBeNull()
  expect(store.logs().map((entry) => entry.text)).toEqual(['removed "A"', "removed all devices (1)"])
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
  const first = await store.add("A", "10.0.0.2")
  time = 20_000
  const second = await store.add("B", "10.0.0.3")
  time = 30_000
  store.touch(first.device.id, "10.0.0.2")
  // Before B was paired, and before A was last seen.
  time = 15_000
  expect(store.check(second.token)).toBeNull()
  expect(store.check(first.token)).toBeNull()
})
