import { useId, useState, type FormEvent } from "react"
import { DEFAULT_PERMISSION_MODE } from "../../src/shared/permissionMode.js"
import type { Space } from "../../src/shared/types.js"
import { cloneRepo, createSpace } from "./api.js"
import { Dialog } from "./Dialog.js"
import { EmojiPicker } from "./EmojiPicker.js"
import { setSpaceEmoji } from "./groupApi.js"
import { checkNewSpace, createNewSpace, EMPTY_SPACE_TEXT } from "./newSpace.js"

type Phase = "idle" | "cloning" | "creating"

interface NewSpaceDialogProps {
  spaces: Space[]
  onBusy: (busy: boolean) => void
  onCreated: (workspaceId: string) => void
  onClose: () => void
}

export function NewSpaceDialog({ spaces, onBusy, onCreated, onClose }: NewSpaceDialogProps) {
  const id = useId()
  const [name, setName] = useState("")
  const [emoji, setEmoji] = useState("")
  const [repo, setRepo] = useState("")
  const [phase, setPhase] = useState<Phase>("idle")
  const [error, setError] = useState<string | null>(null)
  const creating = phase !== "idle"
  const fromRepo = repo.trim() !== ""

  const close = (): void => {
    if (!creating) onClose()
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (creating) return
    const checked = checkNewSpace({ name, emoji, repo }, spaces.map((space) => space.label))
    if (!checked.ok) return setError(checked.error)
    onBusy(true)
    const result = await createNewSpace(checked, DEFAULT_PERMISSION_MODE, { clone: cloneRepo, create: createSpace, setEmoji: setSpaceEmoji }, setPhase)
    if (!result.ok) {
      setPhase("idle")
      onBusy(false)
      return setError(result.error)
    }
    // Stays "Creating…" until the app closes the dialog, so a second click cannot create again.
    onCreated(result.workspaceId)
  }

  const errorId = `${id}-error`
  return (
    <Dialog label="New project" size="wide" onClose={close}>
      <form className="manage-form" onSubmit={(event) => void submit(event)}>
        <h2 className="dialog-title">New space</h2>
        <label htmlFor={`${id}-name`}>Name</label>
        <input
          id={`${id}-name`}
          className="field"
          value={name}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          readOnly={creating}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
        />
        <EmojiPicker
          value={emoji}
          disabled={creating}
          onChange={(next) => {
            setEmoji(next)
            setError(null)
          }}
        />
        <label htmlFor={`${id}-repo`}>GitHub repo (optional)</label>
        <input
          id={`${id}-repo`}
          className="field"
          value={repo}
          placeholder="org/repo or https://github.com/org/repo"
          autoComplete="off"
          spellCheck={false}
          readOnly={creating}
          aria-describedby={`${id}-repo-hint`}
          onChange={(event) => {
            setRepo(event.target.value)
            setError(null)
          }}
        />
        <p id={`${id}-repo-hint`} className="muted small folder">
          {fromRepo ? "Cloned with your own git sign-in, or reused if Got6 has it already." : EMPTY_SPACE_TEXT.hint}
        </p>
        {error && (
          <p className="inline-error" id={errorId} role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="submit" className="btn" disabled={creating}>
            {phase === "cloning" ? "Cloning…" : phase === "creating" ? "Creating…" : "Create"}
          </button>
          <button type="button" className="btn" disabled={creating} onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  )
}
