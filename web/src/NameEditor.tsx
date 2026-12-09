import { useRef, useState, type KeyboardEvent } from "react"
import { checkDisplayName } from "../../src/shared/displayName.js"
import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import type { ProfileError, ProfileResult } from "./api.js"
import { draftAfterEscape } from "./nameDraft.js"

const NAME_ERRORS: Record<ProfileError, string> = {
  bad_name: "Use 1 to 40 visible characters, no line breaks.",
  network: "Could not save the name.",
  signed_out: SIGNED_OUT_TEXT,
  unknown: "Could not save the name.",
}

interface NameEditorProps {
  draft: string
  onDraft: (text: string) => void
  onSave: (name: string) => Promise<ProfileResult>
  onSaved: () => void
  onCancel: () => void
}

export function NameEditor({ draft, onDraft, onSave, onSaved, onCancel }: NameEditorProps) {
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const fail = (text: string): void => {
    setError(text)
    input.current?.focus()
  }

  const save = async (): Promise<void> => {
    const trimmed = draft.trim()
    if (trimmed !== "" && checkDisplayName(trimmed) === null) return fail(NAME_ERRORS.bad_name)
    setSaving(true)
    const result = await onSave(trimmed)
    setSaving(false)
    if (result.ok) onSaved()
    else fail(NAME_ERRORS[result.error])
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") {
      event.preventDefault()
      if (!saving) void save()
    } else if (event.key === "Escape") {
      // Esc here only cancels the edit, never mid-save.
      event.preventDefault()
      event.stopPropagation()
      if (draftAfterEscape(draft, saving) === null) onCancel()
    }
  }

  return (
    <div className="name-editor">
      {/* readOnly, not disabled, while saving: disabling would drop focus to the page. */}
      <input
        ref={input}
        className="name-input"
        type="text"
        aria-label="Display name"
        aria-describedby="name-hint"
        aria-invalid={error !== null}
        aria-busy={saving}
        value={draft}
        readOnly={saving}
        autoFocus
        onChange={(event) => {
          onDraft(event.target.value)
          setError(null)
        }}
        onKeyDown={onKeyDown}
      />
      {error === null ? (
        <p id="name-hint" className="muted small">
          Enter saves, Esc cancels. Empty uses the default.
        </p>
      ) : (
        <p id="name-hint" className="inline-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
