import { useCallback, useState } from "react"
import type { SpaceAbout } from "../../src/shared/spaceAbout.js"
import { restoreSpaceTopic, saveSpaceAbout, type AboutSaveResult } from "./api.js"
import { aboutSaveText } from "./spaceLinks.js"

// Saves a space's topic and links, then waits for fresh state so the next edit starts from what was saved.
export function useAboutSave(spaceId: string, onSaved: () => Promise<void>) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(
    async (request: () => Promise<AboutSaveResult>): Promise<boolean> => {
      setSaving(true)
      setError(null)
      const result = await request()
      if (result.ok) await onSaved()
      setSaving(false)
      setError(aboutSaveText(result))
      return result.ok
    },
    [onSaved],
  )

  const save = useCallback(
    (about: SpaceAbout, auto?: { seen: string[]; kept: string[] }): Promise<boolean> => run(() => saveSpaceAbout(spaceId, about, auto)),
    [spaceId, run],
  )
  const restore = useCallback((index: number): Promise<boolean> => run(() => restoreSpaceTopic(spaceId, index)), [spaceId, run])

  const clearError = useCallback(() => setError(null), [])
  return { saving, error, save, restore, clearError }
}
