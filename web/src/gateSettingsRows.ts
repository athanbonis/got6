import { SLOT_LABEL, type GateSlot, type SlotSetting, type SlotSettings } from "../../src/shared/qualityGate.js"

// Settings: one row per quality-gate slot. The slop check is Got6's own and has no setting.

export const SETTING_SLOTS: readonly GateSlot[] = ["tests", "security", "health", "review", "fresh"]

export const SLOT_CHOICES: readonly { value: SlotSetting; label: string }[] = [
  { value: "company", label: "Company first" },
  { value: "got6", label: "Got6 only" },
  { value: "both", label: "Both" },
]

export const GATE_NOTE = "Company first: use the check your repo already has (skill, hook or CI) and let Got6 fill only an empty slot. Got6 only: ignore the repo's. Both: run both. Applies to every repo unless a repo has its own."

export interface SlotRow {
  slot: GateSlot
  label: string
  value: SlotSetting
}

export const gateSlotRows = (settings: SlotSettings): SlotRow[] => SETTING_SLOTS.map((slot) => ({ slot, label: SLOT_LABEL[slot], value: settings[slot] }))

export const withSlotSetting = (settings: SlotSettings, slot: GateSlot, value: SlotSetting): SlotSettings => ({ ...settings, [slot]: value })
