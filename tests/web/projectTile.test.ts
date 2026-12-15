import { describe, expect, test } from "vitest"
import { monogram, tileHue } from "../../web/src/projectTile.js"

describe("monogram", () => {
  const names = ["Orderify Porthmos printing", "Orderify 1.4 Printer Zones", "Orderify 2.9 Resellers", "Billing API", "Got6", "#infra tools", "2.9", "***"]
  test("first letter of the first two words, a shared first word left out", () => {
    expect(monogram("Orderify Porthmos printing", names)).toBe("PP")
    expect(monogram("Billing API", names)).toBe("BA")
  })
  test("number-only words are left out", () => {
    expect(monogram("Orderify 1.4 Printer Zones", names)).toBe("PZ")
    expect(monogram("Orderify 2.9 Resellers", names)).toBe("R")
  })
  test("a one-word name gets one letter", () => {
    expect(monogram("Got6", names)).toBe("G")
  })
  test("a name starting with a symbol or number uses its next real letter", () => {
    expect(monogram("#infra tools", names)).toBe("IT")
    expect(monogram("2fa rollout", ["2fa rollout"])).toBe("FR")
  })
  test("a name with no letters uses its first character", () => {
    expect(monogram("2.9", names)).toBe("2")
    expect(monogram("***", names)).toBe("*")
  })
  test("a shared word is kept when nothing else has a letter", () => {
    expect(monogram("Orderify 1.4", ["Orderify 1.4", "Orderify 2.9"])).toBe("O")
  })
  test("a first word on its own is never left out, and the match ignores case", () => {
    expect(monogram("orderify", ["orderify", "Orderify web"])).toBe("O")
    expect(monogram("Orderify web", ["orderify", "Orderify web"])).toBe("W")
  })
  test("letters outside A to Z count, and an empty name does not crash", () => {
    expect(monogram("Ένα έργο", ["Ένα έργο"])).toBe("ΈΈ")
    expect(monogram("  ", [""])).toBe("?")
  })
})

describe("tileHue", () => {
  test("the same name gives the same hue, always 0 to 359", () => {
    expect(tileHue("Billing API")).toBe(tileHue("Billing API"))
    for (const name of ["a", "Billing API", "Orderify Porthmos printing", "🛠️"]) {
      const hue = tileHue(name)
      expect(hue).toBeGreaterThanOrEqual(0)
      expect(hue).toBeLessThan(360)
    }
  })
})
