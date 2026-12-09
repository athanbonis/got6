import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import { useId, useState, type FormEvent } from "react"
import type { Agent, Space } from "../../src/shared/types.js"
import { closeSpace, fetchSpaceWorktrees, type CloseSpaceError } from "./api.js"
import { Dialog } from "./Dialog.js"
import { closeSpaceText, confirmMatches } from "./spaceManage.js"
import { STANDUP_BUSY_TEXT } from "./standup.js"
import { useWorktreeChoices, WorktreeOptions } from "./WorktreeOptions.js"

const ERRORS: Record<CloseSpaceError, string> = {
  confirm_mismatch: "The name does not match.",
  busy: "Something else is in progress. Try again in a moment.",
  standup: STANDUP_BUSY_TEXT,
  not_found: "This space is already closed.",
  close_failed: "Got6 could not close the space.",
  network: "Could not reach Got6. Try again.",
  signed_out: SIGNED_OUT_TEXT,
  unknown: "Something went wrong. Check the board before trying again.",
}

interface CloseSpaceDialogProps {
  space: Space
  members: Agent[]
  onBusy: (busy: boolean) => void
  onClosed: () => void
  onClose: () => void
}

export function CloseSpaceDialog({ space, members, onBusy, onClosed, onClose }: CloseSpaceDialogProps) {
  const id = useId()
  const [typed, setTyped] = useState("")
  const [closing, setClosing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const worktrees = useWorktreeChoices(space.id, fetchSpaceWorktrees)
  const text = closeSpaceText(space.label, members)
  const matches = confirmMatches(typed, space.label)

  const close = (): void => {
    if (!closing) onClose()
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (closing || !matches) return
    setClosing(true)
    onBusy(true)
    const result = await closeSpace(space.id, typed.trim(), worktrees.request())
    setClosing(false)
    onBusy(false)
    if (!result.ok) return setError(ERRORS[result.error])
    onClosed()
  }

  const errorId = `${id}-error`
  return (
    <Dialog label={text.title} size="wide" onClose={close}>
      <form className="manage-form" onSubmit={(event) => void submit(event)}>
        <h2 className="dialog-title">{text.title}</h2>
        <p>{text.body}</p>
        {text.working !== null && <p className="warning">{text.working}</p>}
        <WorktreeOptions infos={worktrees.infos} checked={worktrees.checked} named disabled={closing} onToggle={worktrees.toggle} />
        <label htmlFor={`${id}-confirm`}>Type the space name to confirm</label>
        <input
          id={`${id}-confirm`}
          className="field"
          value={typed}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          readOnly={closing}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => {
            setTyped(event.target.value)
            setError(null)
          }}
        />
        {error && (
          <p className="inline-error" id={errorId} role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="submit" className="btn danger" disabled={closing || !matches}>
            {closing ? "Closing…" : "Close space"}
          </button>
          <button type="button" className="btn" disabled={closing} onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  )
}
