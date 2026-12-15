import { useCallback, useEffect, useState } from "react"
import { checkSettingValue, type SettingId, type SettingsView, type SettingValue } from "../../src/shared/got6Settings.js"
import { useAutocomplete } from "./autocompletePref.js"
import { livePrefs, setLivePrefs } from "./liveGraphPref.js"
import { useLeadSound, writeLeadSound } from "./leadChime.js"
import { fetchSettings, saveSetting } from "./settingsApi.js"
import { saveFailureText, withBrowserPrefs } from "./settingsRows.js"
import { applyTheme, parseTheme, saveTheme } from "./theme.js"

export interface SettingsState {
  view: SettingsView | null
  loadFailed: boolean
  // The setting being saved, and the last failed one with its line.
  saving: SettingId | null
  failed: { id: SettingId; value: SettingValue; text: string } | null
  save: (id: SettingId, value: SettingValue) => Promise<void>
  reload: () => Promise<void>
}

// Theme lives in the page's own storage too, so the first paint matches before the server answers.
function followTheme(view: SettingsView): void {
  const theme = view.settings.find((setting) => setting.id === "theme")?.value
  if (typeof theme !== "string") return
  const next = parseTheme(theme)
  saveTheme(next)
  applyTheme(next)
}

export function useSettings(): SettingsState {
  const [view, setView] = useState<SettingsView | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState<SettingId | null>(null)
  const [failed, setFailed] = useState<SettingsState["failed"]>(null)
  const [autocomplete, setAutocomplete] = useAutocomplete()
  const leadSound = useLeadSound()

  const reload = useCallback(async () => {
    const next = await fetchSettings()
    setLoadFailed(next === null)
    if (next === null) return
    setView(next)
    followTheme(next)
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const save = useCallback(
    async (id: SettingId, value: SettingValue) => {
      if (saving !== null || checkSettingValue(id, value) === null) return
      // Applied in this browser at once; the server keeps a copy for the page.
      if (id === "autocomplete" && typeof value === "boolean") setAutocomplete(value)
      // The Live background follows the saved setting; shown at once, put back if the save fails.
      const before = livePrefs()
      if (id === "liveBackground" && typeof value === "boolean") setLivePrefs({ background: value })
      if (id === "liveOnBattery" && typeof value === "boolean") setLivePrefs({ onBattery: value })
      if (id === "leadSound" && typeof value === "boolean") writeLeadSound(value)
      setSaving(id)
      setFailed(null)
      const result = await saveSetting(id, value)
      setSaving(null)
      if (!result.ok) {
        if (id === "liveBackground" || id === "liveOnBattery") setLivePrefs(before)
        return setFailed({ id, value, text: saveFailureText(result.failure) })
      }
      setView(result.view)
      followTheme(result.view)
    },
    [saving, setAutocomplete],
  )

  return { view: withBrowserPrefs(view, { autocomplete, leadSound }), loadFailed, saving, failed, save, reload }
}
