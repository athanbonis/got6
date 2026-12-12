import { useEffect, useState } from "react"
import { MAX_NOTE_LENGTH, MAX_NOTE_LINES } from "../../src/shared/styleNotes.js"
import { fetchStyleNotes, resetStyleNotes, saveStyleNotes } from "./styleNotesApi.js"

// The lead's style notes: view, edit, reset. They stay on this computer and go only into the lead's own prompt.
export function StyleNotesPanel() {
  const [saved, setSaved] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    void fetchStyleNotes().then((text) => {
      setSaved(text)
      setDraft(text ?? "")
      setFailed(text === null ? "Could not load the style notes." : null)
    })
  }, [])

  const run = async (action: () => Promise<{ ok: true; text: string } | { ok: false; error: string }>): Promise<void> => {
    setBusy(true)
    const done = await action()
    if (done.ok) {
      setSaved(done.text)
      setDraft(done.text)
    }
    setFailed(done.ok ? null : done.error)
    setConfirming(false)
    setBusy(false)
  }

  if (saved === null) return failed === null ? <p className="muted">Loading…</p> : <p className="inline-error small">{failed}</p>
  return (
    <div className="card style-notes">
      <p className="muted small">
        Short notes your lead keeps on how you like it written, from your corrections. Stored here only and used only in the lead's own prompt. One note per line, up to {MAX_NOTE_LINES} lines of {MAX_NOTE_LENGTH} characters. A new lead session reads them.
      </p>
      <textarea className="field" rows={6} aria-label="Style notes" value={draft} disabled={busy} placeholder="Nothing yet." onChange={(event) => setDraft(event.target.value)} />
      <div className="ctl">
        <button type="button" className="btn primary" disabled={busy || draft === saved} onClick={() => void run(() => saveStyleNotes(draft))}>
          Save
        </button>
        {confirming ? (
          <>
            <span className="muted small">Clear all style notes?</span>
            <button type="button" className="btn" disabled={busy} onClick={() => void run(resetStyleNotes)}>
              Yes, reset
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="btn" disabled={busy || saved === ""} onClick={() => setConfirming(true)}>
            Reset
          </button>
        )}
      </div>
      {failed !== null && (
        <p className="inline-error small" role="alert">
          {failed}
        </p>
      )}
    </div>
  )
}
