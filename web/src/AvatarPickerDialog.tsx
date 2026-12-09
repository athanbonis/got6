import { useRef, useState, type KeyboardEvent } from "react"
import { INITIALS_CHOICE, type AvatarChoice } from "../../src/shared/avatars.js"
import { Avatar } from "./Avatar.js"
import { gridMove, PICKER_CHOICES, PICKER_COLUMNS, startIndex } from "./avatarGrid.js"
import { shownAvatar } from "./avatarFace.js"
import { Dialog } from "./Dialog.js"

interface AvatarPickerDialogProps {
  // Whose avatar: an agent's name, or mine.
  name: string
  me: boolean
  current: AvatarChoice | null
  // Resolves to an error line, or null when saved.
  onPick: (choice: AvatarChoice) => Promise<string | null>
  onClose: () => void
}

export function AvatarPickerDialog({ name, me, current, onPick, onClose }: AvatarPickerDialogProps) {
  const shown = shownAvatar(name, current, me) ?? INITIALS_CHOICE
  const [active, setActive] = useState(() => startIndex(shown))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cells = useRef<(HTMLButtonElement | null)[]>([])

  const pick = async (choice: AvatarChoice): Promise<void> => {
    if (saving) return
    setSaving(true)
    setError(null)
    const failed = await onPick(choice)
    setSaving(false)
    if (failed === null) onClose()
    else setError(failed)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const next = gridMove(active, event.key, PICKER_CHOICES.length, PICKER_COLUMNS)
    if (next === null) return
    event.preventDefault()
    setActive(next)
    cells.current[next]?.focus()
  }

  const title = me ? "Change my avatar" : `Change ${name}'s avatar`
  return (
    <Dialog label={title} size="narrow" onClose={() => !saving && onClose()}>
      <h2 className="dialog-title">{title}</h2>
      <div className="avatar-grid" role="group" aria-label="Avatars" onKeyDown={onKeyDown}>
        {PICKER_CHOICES.map((choice, index) => (
          <button
            key={choice}
            ref={(element) => {
              cells.current[index] = element
            }}
            type="button"
            className={`avatar-cell${choice === shown ? " current" : ""}`}
            tabIndex={index === active ? 0 : -1}
            autoFocus={index === active}
            aria-pressed={choice === shown}
            aria-label={choice === INITIALS_CHOICE ? "Use initials" : choice}
            title={choice === INITIALS_CHOICE ? "Use initials" : choice}
            disabled={saving}
            onFocus={() => setActive(index)}
            onClick={() => void pick(choice)}
          >
            <Avatar name={name} size="large" me={me} avatar={choice} />
          </button>
        ))}
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" disabled={saving} onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  )
}
