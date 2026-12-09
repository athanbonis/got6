import { useCallback, useEffect, useState } from "react"
import { checkSharedClone, fetchSharedClones, removeSharedClone, type SharedCloneItem } from "./api.js"
import { cloneHealthLines, removeCloneText, removeRefusedText } from "./cloneHealthText.js"
import { plural } from "../../src/shared/cloneHealth.js"

// Every shared clone Got6 made: a read-only Check (local git, no fetch) and Remove clone, which asks first and which the server refuses when it is in use or holds work.
export function SharedClonesList({ disabled }: { disabled: boolean }) {
  const [clones, setClones] = useState<SharedCloneItem[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [status, setStatus] = useState<Record<string, { ok: boolean; text: string }>>({})
  const load = useCallback(async () => setClones(await fetchSharedClones()), [])
  useEffect(() => {
    void load()
  }, [load])
  if (clones === null || clones.length === 0) return null

  const note = (id: string, ok: boolean, text: string): void => setStatus((current) => ({ ...current, [id]: { ok, text } }))

  const check = async (clone: SharedCloneItem): Promise<void> => {
    setBusy(clone.id)
    const health = await checkSharedClone(clone.id)
    setBusy(null)
    if (health === null) return note(clone.id, false, "Could not check the clone.")
    const lines = cloneHealthLines(health, clone.github, Date.now())
    note(clone.id, lines.ok, lines.lines.join(" · "))
  }

  const remove = async (clone: SharedCloneItem): Promise<void> => {
    if (!window.confirm(removeCloneText(clone.path))) return
    setBusy(clone.id)
    const result = await removeSharedClone(clone.id)
    setBusy(null)
    if (result.removed) {
      setStatus((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== clone.id)))
      return load()
    }
    note(clone.id, false, removeRefusedText(result.body))
  }

  return (
    <div className="space-panel-actions" role="region" aria-label="Shared clones">
      <p className="small">Shared clones</p>
      <ul className="small">
        {clones.map((clone) => (
          <li key={clone.id}>
            {clone.github} · <span className="muted">{clone.path}</span> · {clone.spaces === 0 ? "not used" : plural(clone.spaces, "space", "spaces")}{" "}
            <button type="button" className="link-button" disabled={busy !== null} onClick={() => void check(clone)}>
              Check
            </button>{" "}
            <button type="button" className="link-button" disabled={busy !== null || disabled} onClick={() => void remove(clone)}>
              Remove clone
            </button>
            {status[clone.id] && (
              <p className={status[clone.id].ok ? "muted small" : "inline-error small"} role="status">
                {status[clone.id].text}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
