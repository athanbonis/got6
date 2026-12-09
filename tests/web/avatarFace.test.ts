import { expect, test } from "vitest"
import { AVATAR_IDS, defaultAvatarId } from "../../src/shared/avatars.js"
import { AVATAR_BACKGROUNDS, AVATAR_INK, AVATAR_PALETTE, initials, paletteIndex, shownAvatar } from "../../web/src/avatarFace.js"

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
  const [r, g, b] = channels.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test("initials take the first letter of up to two words", () => {
  expect(initials("alpha")).toBe("A")
  expect(initials("api tests")).toBe("AT")
  expect(initials("api-tests")).toBe("AT")
  expect(initials("api_tests.v2")).toBe("AT")
  expect(initials("  front--end  ")).toBe("FE")
  expect(initials("ünit")).toBe("Ü")
  expect(initials("")).toBe("?")
  expect(initials("-_.")).toBe("?")
})

test("paletteIndex is stable and within the palette", () => {
  expect(AVATAR_PALETTE).toHaveLength(8)
  expect(paletteIndex("alpha")).toBe(paletteIndex("alpha"))
  for (const name of ["alpha", "beta", "gamma", "delta", "x", "", "api-tests", "ünit"]) {
    const index = paletteIndex(name)
    expect(Number.isInteger(index)).toBe(true)
    expect(index).toBeGreaterThanOrEqual(0)
    expect(index).toBeLessThan(AVATAR_PALETTE.length)
  }
})

test("paletteIndex spreads names over several colours", () => {
  const used = new Set(["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa"].map(paletteIndex))
  expect(used.size).toBeGreaterThanOrEqual(5)
})

test("every palette colour gives the initials at least 4.5:1 contrast", () => {
  for (const colour of AVATAR_PALETTE) expect(contrast(colour, AVATAR_INK)).toBeGreaterThanOrEqual(4.5)
})

test("an agent shows its picked face, initials when asked, else the face from its name", () => {
  expect(shownAvatar("fixer", "owl", false)).toBe("owl")
  expect(shownAvatar("fixer", "initials", false)).toBeNull()
  expect(shownAvatar("fixer", null, false)).toBe(defaultAvatarId("fixer"))
})

test("I keep initials until I pick a face", () => {
  expect(shownAvatar("Ada", null, true)).toBeNull()
  expect(shownAvatar("Ada", "cat", true)).toBe("cat")
  expect(shownAvatar("Ada", "initials", true)).toBeNull()
})

test("every picture has a backdrop from the palette", () => {
  for (const id of AVATAR_IDS) expect(AVATAR_PALETTE).toContain(AVATAR_BACKGROUNDS[id])
})

test("initials for my display name: first and last word stay the first two words", () => {
  expect(initials("Ada Lovelace")).toBe("AL")
  expect(initials("ada")).toBe("A")
  expect(initials("Mary-Jane Watson")).toBe("MJ")
  expect(initials("Zoë Ångström")).toBe("ZÅ")
  expect(initials("You")).toBe("Y")
})
