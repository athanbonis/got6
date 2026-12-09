import { expect, test } from "vitest"
import { checkDisplayName, MAX_DISPLAY_NAME_CHARS } from "../../src/shared/displayName.js"

test("a display name is trimmed and kept when it is 1 to 40 characters", () => {
  expect(checkDisplayName("Ada Lovelace")).toBe("Ada Lovelace")
  expect(checkDisplayName("  Ada  ")).toBe("Ada")
  expect(checkDisplayName("A")).toBe("A")
  expect(checkDisplayName("x".repeat(MAX_DISPLAY_NAME_CHARS))).toBe("x".repeat(40))
  expect(checkDisplayName("Zoë Ångström")).toBe("Zoë Ångström")
  // Counted in characters, not UTF-16 units.
  expect(checkDisplayName("😀".repeat(40))).toBe("😀".repeat(40))
})

test("a display name that is empty, too long or has control characters or line breaks is refused", () => {
  expect(checkDisplayName("")).toBeNull()
  expect(checkDisplayName("   ")).toBeNull()
  expect(checkDisplayName("x".repeat(41))).toBeNull()
  expect(checkDisplayName("😀".repeat(41))).toBeNull()
  for (const bad of ["Ada\nLovelace", "Ada\rL", "Ada\tL", "A\u0000", "A\u0007b", "A\u007fb", "A\u0085b", "A\u2028b", "A\u2029b"]) {
    expect(checkDisplayName(bad)).toBeNull()
  }
})


const cp = (...points: number[]): string => String.fromCodePoint(...points)

test("invisible format characters, lone surrogates and names with nothing visible are refused", () => {
  expect(checkDisplayName(cp(0x200b))).toBeNull()
  expect(checkDisplayName(cp(0x200b, 0x2060, 0x200d))).toBeNull()
  expect(checkDisplayName(cp(0x200c))).toBeNull()
  expect(checkDisplayName(`Ada${cp(0x202e)}ecalevol`)).toBeNull()
  for (const format of [0x200e, 0x200f, 0x202a, 0x2066, 0x2069, 0x2060, 0xad]) expect(checkDisplayName(`Ada${cp(format)}x`)).toBeNull()
  expect(checkDisplayName(`A${cp(0xd800)}`)).toBeNull()
  expect(checkDisplayName(`${cp(0xdc00)}b`)).toBeNull()
  expect(checkDisplayName(cp(0x301))).toBeNull()
})

test("blank-looking fillers do not count as visible", () => {
  for (const blank of [0x2800, 0x3164, 0x115f, 0x1160, 0xffa0]) {
    expect(checkDisplayName(cp(blank))).toBeNull()
    expect(checkDisplayName(`${cp(blank)} ${cp(blank)}`)).toBeNull()
  }
  expect(checkDisplayName(cp(0x2800, 0x20, 0x3164, 0x20, 0x115f, 0x1160, 0xffa0))).toBeNull()
  expect(checkDisplayName(`Ada${cp(0x3164)}`)).toBe(`Ada${cp(0x3164)}`)
})

test("emoji ZWJ sequences, ZWNJ and non-Latin scripts are accepted", () => {
  const coder = cp(0x1f469, 0x200d, 0x1f4bb)
  expect(checkDisplayName(`${coder} Ada`)).toBe(`${coder} Ada`)
  expect(checkDisplayName(coder)).toBe(coder)
  const persian = cp(0x645, 0x6cc, 0x200c, 0x62e, 0x648, 0x627, 0x647, 0x645)
  expect(checkDisplayName(persian)).toBe(persian)
  expect(checkDisplayName("Αθανάσιος")).toBe("Αθανάσιος")
  expect(checkDisplayName("山田太郎")).toBe("山田太郎")
  expect(checkDisplayName("José")).toBe("José")
})
