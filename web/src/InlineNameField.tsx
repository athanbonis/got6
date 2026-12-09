import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react"
import { draftAfterClose, draftAfterEscape } from "./nameDraft.js"

interface InlineNameFieldProps {
  label: string
  saved: string
  draft: string
  // null closes the field.
  onDraft: (draft: string | null) => void
  // Resolves to an error text, or null once saved.
  onSave: (typed: string) => Promise<string | null>
  // After a save or a cancel; the owner puts focus back.
  onDone: () => void
  className: string
}

// Enter saves, Esc cancels; a changed name stays open on a click elsewhere, so it is never dropped silently.
export function InlineNameField({ label, saved, draft, onDraft, onSave, onDone, className }: InlineNameFieldProps) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // After the menu hands focus back and the message box takes it on opening.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      input.current?.focus()
      input.current?.select()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  const save = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    const failure = await onSave(draft)
    setSaving(false)
    if (failure !== null) {
      setError(failure)
      input.current?.focus()
      return
    }
    onDraft(null)
    onDone()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") {
      event.preventDefault()
      void save()
    } else if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      if (draftAfterEscape(draft, saving) !== null) return
      onDraft(null)
      onDone()
    }
  }

  const errorId = `${id}-error`
  return (
    <span className={`inline-name ${className}`}>
      {/* readOnly, not disabled, while saving: disabling would drop focus to the page. */}
      <input
        ref={input}
        className="field inline-name-input"
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        aria-busy={saving}
        value={draft}
        readOnly={saving}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          onDraft(event.target.value)
          setError(null)
        }}
        onBlur={() => {
          if (!saving) onDraft(draftAfterClose(draft, saved))
        }}
        onKeyDown={onKeyDown}
      />
      {error && (
        <span className="inline-error small" id={errorId} role="alert">
          {error}
        </span>
      )}
    </span>
  )
}
