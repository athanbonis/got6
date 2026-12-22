import { ROLES, type Preset, type PresetPick } from "../../src/shared/presets.js"
import { estimateUsd, priceOf, type Price, type Tokens } from "../../src/shared/prices.js"
import type { Role } from "../../src/shared/roleModels.js"
import type { Labels } from "./presetText.js"

// A preset's rough cost per hour, from the list prices. Pure.

// Assumption, not measured: the tokens one busy agent of each role uses in an hour at medium effort.
export const HOUR_TOKENS: Record<Role, Tokens> = {
  lead: { input: 100_000, output: 30_000, cacheRead: 2_000_000, cacheWrite: 100_000 },
  builder: { input: 100_000, output: 60_000, cacheRead: 3_000_000, cacheWrite: 150_000 },
  reviewer: { input: 50_000, output: 15_000, cacheRead: 1_000_000, cacheWrite: 60_000 },
  quiet: { input: 20_000, output: 5_000, cacheRead: 200_000, cacheWrite: 20_000 },
}

// Assumption too: effort scales all of them; the default or an unknown effort counts as medium.
const EFFORT_SCALE: Record<string, number> = { low: 0.5, medium: 1, high: 1.5, xhigh: 2, max: 3 }

// A provider charges its own prices, so its picks have none here. The model is priced by its id, else by its label.
function priceFor(pick: PresetPick, labels: Labels): Price | null {
  if (pick.model === null || pick.provider !== null) return null
  const kinds = pick.kind === null ? labels.places.map((place) => place.kind) : [pick.kind]
  const label = kinds.flatMap((kind) => labels.modelsFor(kind)).find((one) => one.id === pick.model)?.label
  return priceOf(pick.model) ?? priceOf(label)
}

// Dollars for one agent of each role for an hour; roles with no price are left out, null when none has one.
export function presetHourUsd(preset: Preset, labels: Labels): number | null {
  let total: number | null = null
  for (const role of ROLES) {
    const pick = preset.roles[role]
    const price = priceFor(pick, labels)
    if (price === null) continue
    total = (total ?? 0) + estimateUsd(price, HOUR_TOKENS[role], "5m") * (EFFORT_SCALE[pick.effort ?? ""] ?? 1)
  }
  return total
}

// "~$6 / hour, rough guess"
export function presetCostText(preset: Preset, labels: Labels): string | null {
  const usd = presetHourUsd(preset, labels)
  if (usd === null) return null
  const amount = usd >= 1 ? `~$${Math.round(usd)}` : usd >= 0.1 ? `~$${usd.toFixed(2)}` : "under ~$0.10"
  return `${amount} / hour, rough guess`
}
