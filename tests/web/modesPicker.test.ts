import { expect, test } from "vitest"
import { modeCards, modeSample, pickMode } from "../../web/src/leadModeView.js"
import { LEAD_MODES } from "../../src/shared/leadModes.js"

test("picking a mode saves leadMode with that id", async () => {
  const saved: [string, unknown][] = []
  await pickMode(async (id, value) => void saved.push([id, value]), "wingman")
  expect(saved).toEqual([["leadMode", "wingman"]])
})

test("the saved mode is pressed, Relaxed keeps its beta tag, and the sample follows it", () => {
  const cards = modeCards("chatty")
  expect(cards).toHaveLength(LEAD_MODES.length)
  expect(cards.filter((card) => card.pressed).map((card) => card.id)).toEqual(["relaxed"])
  expect(cards.find((card) => card.id === "relaxed")?.beta).toBe(true)
  expect(modeSample("relaxed")).toBe(LEAD_MODES.find((mode) => mode.id === "relaxed")?.sample)
  expect(modeSample("nonsense")).toBe(LEAD_MODES[0]?.sample)
})
