import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { MAX_TOPIC } from "../../src/shared/spaceAbout.js"
import type { Space } from "../../src/shared/types.js"
import { topicProblem } from "./spaceLinks.js"
import { previousTopic, versionText } from "./autoLinkRows.js"
import { formatFull, formatTime } from "./format.js"
import { useAboutSave } from "./useAboutSave.js"

interface SpaceAboutPanelProps {
  space: Space
  disabled: boolean
  onSaved: () => Promise<void>
}

export function SpaceAboutPanel({ space, disabled, onSaved }: SpaceAboutPanelProps) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const { saving, error, save, restore, clearError } = useAboutSave(space.id, onSaved)
  const previous = previousTopic(space.topicHistory)
  const editButton = useRef<HTMLButtonElement>(null)
  const problem = draft === null ? null : topicProblem(draft)
  const shown = error ?? problem

  const close = (): void => {
    setDraft(null)
    clearError()
    window.setTimeout(() => editButton.current?.focus(), 0)
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (draft === null || saving || problem !== null) return
    if (await save({ topic: draft, links: space.links })) close()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== "Escape" || saving) return
    event.preventDefault()
    event.stopPropagation()
    close()
  }

  return (
    <section className="space-panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="space-panel-title">
        Topic
      </h2>
      {draft === null ? (
        <>
          <p className={space.topic === "" ? "muted" : "space-panel-topic"}>{space.topic === "" ? "No topic yet." : space.topic}</p>
          {space.topicAutoAt !== undefined && (
            <p className="muted small" title={formatFull(space.topicAutoAt)}>
              Updated automatically {formatTime(space.topicAutoAt)}
            </p>
          )}
          <div className="space-panel-actions">
            <button ref={editButton} type="button" className="btn" disabled={disabled} onClick={() => setDraft(space.topic)}>
              {space.topic === "" ? "Add topic" : "Edit topic"}
            </button>
            {previous !== null && (
              <button type="button" className="btn" disabled={disabled || saving} title={`Restore: ${versionText(previous)}`} onClick={() => void restore(0)}>
                Restore previous
              </button>
            )}
          </div>
          {error !== null && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
        </>
      ) : (
        <form className="space-topic-form" onSubmit={(event) => void submit(event)}>
          <input
            className="field"
            aria-label="Topic"
            value={draft}
            autoFocus
            maxLength={MAX_TOPIC}
            placeholder="What this project is for"
            readOnly={saving}
            aria-describedby={shown !== null ? `${id}-error` : undefined}
            onChange={(event) => {
              setDraft(event.target.value)
              clearError()
            }}
            onKeyDown={onKeyDown}
          />
          {shown !== null && (
            <p className="inline-error" id={`${id}-error`} role="alert">
              {shown}
            </p>
          )}
          <div className="space-panel-actions">
            <button type="submit" className="btn" disabled={saving || problem !== null}>
              {saving ? "Saving…" : "Save"}
            </button>
            <button type="button" className="btn" disabled={saving} onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <p className="muted small">New agents started here get your topic and links with their first message. Got6 may update the topic from PR states; earlier versions can be restored.</p>
    </section>
  )
}
