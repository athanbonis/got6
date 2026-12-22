import { expect, test } from "vitest"
import { NO_PICK, type Preset, type PresetPick } from "../../src/shared/presets.js"
import { presetCostText, presetHourUsd } from "../../web/src/presetCost.js"
import type { Labels } from "../../web/src/presetText.js"

const LABELS: Labels = { places: [], modelsFor: (kind) => (kind === "alpha" ? [{ id: "big", label: "Opus 5.5" }] : []), effortsFor: () => [] }
const pick = (model: string | null, effort: string | null = null, provider: string | null = null): PresetPick => ({ kind: "alpha", provider, model, effort })
const preset = (lead: PresetPick, builder: PresetPick = NO_PICK): Preset => ({ id: "x", name: "X", what: "", builtIn: false, roles: { lead, builder, reviewer: NO_PICK, quiet: NO_PICK } })

test("an hour of each priced role, scaled by effort", () => {
  // 100k in $0.40, 30k out $0.60, 2M cache read $0.40, 100k cache write $0.50.
  expect(presetHourUsd(preset(pick("claude-opus-5-5")), LABELS)).toBeCloseTo(1.9)
  expect(presetHourUsd(preset(pick("claude-opus-5-5", "high")), LABELS)).toBeCloseTo(2.85)
  // By its label when the id says nothing.
  expect(presetHourUsd(preset(pick("big")), LABELS)).toBeCloseTo(1.9)
})

test("a role with no price is left out; none priced shows nothing", () => {
  expect(presetHourUsd(preset(pick("claude-opus-5-5"), pick("mystery-1")), LABELS)).toBeCloseTo(1.9)
  expect(presetCostText(preset(NO_PICK, pick("claude-opus-5-5", null, "router")), LABELS)).toBeNull()
})

test("the text says it is a guess", () => {
  expect(presetCostText(preset(pick("claude-opus-5-5")), LABELS)).toBe("~$2 / hour, rough guess")
  expect(presetCostText(preset(pick("claude-haiku-5-5")), LABELS)).toBe("under ~$0.10 / hour, rough guess")
  expect(presetCostText(preset(pick("claude-sonnet-5-6", "low")), LABELS)).toBe("~$0.47 / hour, rough guess")
})
