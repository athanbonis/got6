import { useCallback, useEffect, useState } from "react"
import { dismissOldCopy, fetchDuplicates, mergeDuplicates } from "./api.js"
import { blockedText, duplicateText, mergeable, mergeResultText, oldCopyText, type DuplicatesView } from "./sharedClones.js"
import { repoActionText } from "./spaceRepos.js"

interface DuplicatesBannerProps {
  disabled: boolean
  onChanged: () => Promise<void>
}

// Repos cloned more than once: one click merges them into one shared clone. Old copies are kept; after 7 days a reminder.
export function DuplicatesBanner({ disabled, onChanged }: DuplicatesBannerProps) {
  const [view, setView] = useState<DuplicatesView | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const load = useCallback(async () => setView(await fetchDuplicates()), [])
  useEffect(() => {
    void load()
  }, [load])

  if (view === null || (view.groups.length === 0 && view.oldCopies.length === 0 && note === null)) return null

  const merge = async (github: string): Promise<void> => {
    setBusy(true)
    const result = await mergeDuplicates(github)
    setBusy(false)
    setAsking(null)
    setNote(result.ok ? mergeResultText(result) : repoActionText(result.error))
    await load()
    await onChanged()
  }

  const dismiss = async (path: string): Promise<void> => {
    await dismissOldCopy(path)
    await load()
  }

  return (
    <div className="space-panel-actions" role="region" aria-label="Duplicate clones">
      {view.groups.map((group) => (
        <div key={group.github}>
          <p className="small">{duplicateText(group)}</p>
          {blockedText(group).map((line) => (
            <p key={line} className="muted small">
              {line}
            </p>
          ))}
          {asking === group.github ? (
            <>
              <p className="small">Got6 moves each worktree into the kept clone and keeps the old copy on disk. Nothing is deleted. Merge now?</p>
              <button type="button" className="btn" disabled={busy || disabled} onClick={() => void merge(group.github)}>
                {busy ? "Merging…" : "Merge"}
              </button>{" "}
              <button type="button" className="btn" disabled={busy} onClick={() => setAsking(null)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" className="btn" disabled={busy || disabled || !mergeable(group)} onClick={() => setAsking(group.github)}>
              Merge into one clone
            </button>
          )}
        </div>
      ))}
      {view.oldCopies
        .filter((copy) => copy.remind)
        .map((copy) => (
          <p key={copy.path} className="small">
            {oldCopyText(copy.path)}{" "}
            <button type="button" className="link-button" onClick={() => void dismiss(copy.path)}>
              Dismiss
            </button>
          </p>
        ))}
      {note !== null && (
        <p className="small" role="status">
          {note}
        </p>
      )}
    </div>
  )
}
