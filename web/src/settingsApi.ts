import type { SettingId, SettingsView, SettingValue } from "../../src/shared/got6Settings.js"
import { apiFetch } from "./apiFetch.js"
import type { SaveFailure } from "./settingsRows.js"
import { isSettingsView } from "./settingsView.js"

export async function fetchSettings(): Promise<SettingsView | null> {
  try {
    const response = await apiFetch("/api/settings", { cache: "no-store" })
    if (!response.ok) return null
    const body: unknown = await response.json()
    return isSettingsView(body) ? body : null
  } catch {
    return null
  }
}

export async function saveSetting(id: SettingId, value: SettingValue): Promise<{ ok: true; view: SettingsView } | { ok: false; failure: SaveFailure }> {
  try {
    const response = await apiFetch("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, value }),
    })
    if (response.status === 403) return { ok: false, failure: "locked" }
    if (response.status === 400) return { ok: false, failure: "bad" }
    if (!response.ok) return { ok: false, failure: "network" }
    const body: unknown = await response.json()
    return isSettingsView(body) ? { ok: true, view: body } : { ok: false, failure: "network" }
  } catch {
    return { ok: false, failure: "network" }
  }
}
