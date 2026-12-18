import type { SettingId, SettingValue } from "../../src/shared/got6Settings.js"
import { LEAD_MODES, modeId } from "../../src/shared/leadModes.js"

export type SaveSetting = (id: SettingId, value: SettingValue) => Promise<void>

export interface ModeCard {
  id: string
  name: string
  blurb: string
  beta: boolean
  pressed: boolean
}

// The cards for the picker; the saved mode is pressed (an old "relaxed" or "chatty" shows as Natural).
export function modeCards(value: SettingValue): ModeCard[] {
  const picked = modeId(value)
  return LEAD_MODES.map((mode) => ({ id: mode.id, name: mode.name, blurb: mode.blurb, beta: mode.beta, pressed: mode.id === picked }))
}

// The sample line for the saved mode.
export function modeSample(value: SettingValue): string {
  const picked = modeId(value)
  return LEAD_MODES.find((mode) => mode.id === picked)?.sample ?? ""
}

// Picking a card saves it.
export function pickMode(save: SaveSetting, id: string): Promise<void> {
  return save("leadMode", id)
}
