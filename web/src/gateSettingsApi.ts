import { isRecord } from "../../src/shared/guards.js"
import { parseSlotSettings, type SlotSettings } from "../../src/shared/qualityGate.js"
import { apiFetch } from "./apiFetch.js"

export async function fetchGateDefaults(): Promise<SlotSettings | null> {
  try {
    const response = await apiFetch("/api/gate/defaults", { cache: "no-store" })
    const body: unknown = await response.json().catch(() => null)
    return response.ok && isRecord(body) ? parseSlotSettings(body.settings) : null
  } catch {
    return null
  }
}

// true when saved.
export async function saveGateDefaults(settings: SlotSettings): Promise<boolean> {
  try {
    const response = await apiFetch("/api/gate/defaults", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ settings }) })
    return response.ok
  } catch {
    return false
  }
}
