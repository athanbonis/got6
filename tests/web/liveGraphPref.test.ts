import { afterEach, expect, test } from "vitest"
import type { SettingsView } from "../../src/shared/got6Settings.js"
import { clearLegacyLivePrefs, feedLivePrefs, legacyLivePrefs, livePrefs, migrateLegacyLivePrefs, setLivePrefs } from "../../web/src/liveGraphPref.js"

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
}

function view(background: boolean, onBattery: boolean, locked = false): SettingsView {
  return {
    tokensToday: null,
    settings: [
      { id: "liveBackground", value: background, source: locked ? "policy" : "got6", locked, lockedWhy: locked ? "x" : null },
      { id: "liveOnBattery", value: onBattery, source: "got6", locked: false, lockedWhy: null },
    ],
  }
}

test("before the settings arrive the page uses the defaults: background on, on battery off", () => {
  expect(livePrefs()).toEqual({ background: true, onBattery: false })
})

afterEach(() => setLivePrefs({ background: false, onBattery: false }))

test("the page follows the saved settings and tells its listeners once per change", () => {
  feedLivePrefs(view(true, false))
  expect(livePrefs()).toEqual({ background: true, onBattery: false })
  feedLivePrefs(view(true, true))
  expect(livePrefs()).toEqual({ background: true, onBattery: true })
})

test("old per-browser choices are read as booleans, anything else is ignored", () => {
  expect(legacyLivePrefs(memory({ "got6:liveBackground": "1", "got6:liveOnBattery": "0" }))).toEqual({ liveBackground: true, liveOnBattery: false })
  expect(legacyLivePrefs(memory({ "got6:liveBackground": "maybe" }))).toEqual({})
  expect(legacyLivePrefs(memory())).toEqual({})
  expect(legacyLivePrefs(null)).toEqual({})
  const boom = (): never => {
    throw new Error("blocked")
  }
  expect(legacyLivePrefs({ getItem: boom, setItem: boom })).toEqual({})
  expect(() => clearLegacyLivePrefs({ getItem: boom, setItem: boom, removeItem: boom })).not.toThrow()
})

test("an old choice that differs from the saved one is saved, then the old keys go", async () => {
  const store = memory({ "got6:liveBackground": "0", "got6:liveOnBattery": "1" })
  const saved: [string, boolean][] = []
  const done = await migrateLegacyLivePrefs(view(true, true), async (id, value) => (saved.push([id, value]), true), store)
  expect(saved).toEqual([["liveBackground", false]])
  expect(done).toEqual(["liveBackground"])
  expect(store.data.size).toBe(0)
})

test("a locked setting keeps its value, and a failed save keeps the old keys for next time", async () => {
  const locked = memory({ "got6:liveBackground": "0" })
  const never = async (): Promise<boolean> => {
    throw new Error("not called")
  }
  expect(await migrateLegacyLivePrefs(view(true, false, true), never, locked)).toEqual([])
  expect(locked.data.size).toBe(0)

  const failing = memory({ "got6:liveBackground": "0" })
  expect(await migrateLegacyLivePrefs(view(true, false), async () => false, failing)).toEqual([])
  expect(failing.data.get("got6:liveBackground")).toBe("0")
})

test("a browser with no old keys saves nothing", async () => {
  const store = memory()
  expect(await migrateLegacyLivePrefs(view(true, false), async () => true, store)).toEqual([])
})
