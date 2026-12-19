import { expect, test } from "vitest"
import { hapticMethod, hapticsOn, isIos, readHaptics, tap, writeHaptics, type HapticEnv } from "../../web/src/haptics.js"

const env = (extra: Partial<HapticEnv> = {}): HapticEnv => ({ on: true, touch: true, vibrate: false, ios: false, ...extra })

test("haptics: Android vibrates, iPhone uses the switch", () => {
  expect(hapticMethod(env({ vibrate: true }))).toBe("vibrate")
  expect(hapticMethod(env({ ios: true }))).toBe("switch")
})

test("haptics: nothing when off, on desktop, or with no way to tap", () => {
  expect(hapticMethod(env({ on: false, vibrate: true }))).toBe("none")
  expect(hapticMethod(env({ touch: false, vibrate: true }))).toBe("none")
  expect(hapticMethod(env({ touch: false, ios: true }))).toBe("none")
  expect(hapticMethod(env())).toBe("none")
})

test("haptics: iPhone, iPad and iPadOS's desktop agent count as iOS; a Mac does not", () => {
  expect(isIos("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)", 5)).toBe(true)
  expect(isIos("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)", 5)).toBe(true)
  expect(isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe(true)
  expect(isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0)).toBe(false)
  expect(isIos("Mozilla/5.0 (Linux; Android 14; Pixel 8)", 5)).toBe(false)
})

test("haptics: a saved choice wins; otherwise on only for touch", () => {
  expect(hapticsOn("1", false)).toBe(true)
  expect(hapticsOn("0", true)).toBe(false)
  expect(hapticsOn(null, true)).toBe(true)
  expect(hapticsOn(null, false)).toBe(false)
})

test("haptics: saving and reading survive a blocked store", () => {
  const blocked = {
    getItem: () => {
      throw new Error("blocked")
    },
    setItem: () => {
      throw new Error("blocked")
    },
  }
  expect(() => writeHaptics(true, blocked)).not.toThrow()
  expect(typeof readHaptics(blocked)).toBe("boolean")
  const saved = new Map<string, string>()
  const store = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) }
  writeHaptics(true, store)
  expect(readHaptics(store)).toBe(true)
  writeHaptics(false, store)
  expect(readHaptics(store)).toBe(false)
})

test("haptics: tap never throws", () => {
  expect(() => tap()).not.toThrow()
})
