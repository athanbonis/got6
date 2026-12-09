import { useEffect, useState } from "react"
import { SETTING_DEFAULTS } from "../../src/shared/got6Settings.js"
import { awayMs } from "../../src/shared/standSettings.js"
import { fetchSettings } from "./settingsApi.js"

// How long the owner must be away before Lead opens on the calm view. 30 minutes until the settings load.
export function useAwayMs(): number {
  const [value, setValue] = useState<unknown>(SETTING_DEFAULTS.awayMinutes)
  useEffect(() => {
    let live = true
    void fetchSettings().then((view) => {
      const found = view?.settings.find((setting) => setting.id === "awayMinutes")?.value
      if (live && found !== undefined) setValue(found)
    })
    return () => {
      live = false
    }
  }, [])
  return awayMs(value)
}
