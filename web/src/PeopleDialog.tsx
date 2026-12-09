import { useEffect, useId, useState } from "react"
import { AVATAR_IDS, INITIALS_CHOICE, isAvatarChoice } from "../../src/shared/avatars.js"
import { isPermissionMode } from "../../src/shared/permissionMode.js"
import type { PeopleView, Person, PersonInput, SpaceAccess } from "../../src/shared/people.js"
import type { Space } from "../../src/shared/types.js"
import { Dialog } from "./Dialog.js"
import { accessIn, blankPerson, peopleErrorText, withSpaceAccess } from "./people.js"
import { fetchMemory, fetchPeople, removePerson, saveMemory, savePerson } from "./peopleApi.js"
import { modeLabel, PERMISSION_MODE_OPTIONS } from "./permissionMode.js"

interface PeopleDialogProps {
  spaces: Space[]
  // After the switch or a person changed, so the app reloads its state.
  onChanged: () => void
  onClose: () => void
}

type Editing = { id: string | null; draft: PersonInput }

// People: the people and each one's memory.
export function PeopleDialog({ spaces, onChanged, onClose }: PeopleDialogProps) {
  const id = useId()
  const [view, setView] = useState<PeopleView | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [memory, setMemory] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  // Remove asks once more, since the person's memory goes with them.
  const [confirmRemove, setConfirmRemove] = useState(false)
  useEffect(() => setConfirmRemove(false), [editing?.id])

  const load = async (): Promise<void> => {
    const result = await fetchPeople()
    if (result.ok) setView(result.view)
    else setError(peopleErrorText(result))
  }
  useEffect(() => {
    void load()
  }, [])

  const run = async (action: () => Promise<string | null>, done: string | null = null): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    setSaved(null)
    const failed = await action()
    setBusy(false)
    if (failed !== null) return setError(failed)
    setSaved(done)
    await load()
    onChanged()
  }

  const open = async (person: Person | null): Promise<void> => {
    setError(null)
    setSaved(null)
    setMemory(null)
    setEditing(person === null ? { id: null, draft: blankPerson() } : { id: person.id, draft: { name: person.name, role: person.role, avatar: person.avatar, spaces: person.spaces, mode: person.mode } })
    if (person === null) return
    const result = await fetchMemory(person.id)
    if (result.ok) setMemory(result.text)
    else setError(peopleErrorText(result))
  }

  const save = (): Promise<void> => run(async () => {
    if (!editing) return null
    const result = await savePerson(editing.id, editing.draft)
    if (!result.ok) return peopleErrorText(result)
    setEditing({ id: result.person.id, draft: editing.draft })
    if (editing.id === null) setMemory("")
    return null
  }, "Saved.")

  const remove = (): Promise<void> => run(async () => {
    if (!editing || editing.id === null) return null
    const result = await removePerson(editing.id)
    if (!result.ok) return peopleErrorText(result)
    setEditing(null)
    return null
  })

  const storeMemory = (): Promise<void> => run(async () => {
    if (!editing || editing.id === null || memory === null) return null
    const result = await saveMemory(editing.id, memory)
    return result.ok ? null : peopleErrorText(result)
  }, "Memory saved.")

  const draft = editing?.draft
  const change = (edit: Partial<PersonInput>): void => setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...edit } } : current))
  const status = (
    <>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="muted small" role="status">
          {saved}
        </p>
      )}
    </>
  )

  return (
    <Dialog label="People" size="large" onClose={() => !busy && onClose()}>
      <h2 className="dialog-title">People</h2>
      <p className="muted small">Reusable people you invite into a space for a job. Each job starts fresh with the person's memory.</p>
      {view !== null && draft === undefined && (
        <>
          <ul className="people-list">
            {view.people.map((person) => (
              <li key={person.id}>
                <button type="button" className="link" onClick={() => void open(person)}>
                  {person.name}
                </button>
                {person.role !== "" && <span className="muted small"> · {person.role}</span>}
              </li>
            ))}
          </ul>
          {view.people.length === 0 && <p className="muted small">No people yet.</p>}
          {status}
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={() => void open(null)}>
              Add person
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      )}
      {view !== null && draft !== undefined && (
        <form
          className="manage-form"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <label htmlFor={`${id}-name`}>Name</label>
          <input id={`${id}-name`} className="field" value={draft.name} autoComplete="off" spellCheck={false} onChange={(event) => change({ name: event.target.value })} />
          <label htmlFor={`${id}-role`}>Role</label>
          <input id={`${id}-role`} className="field" value={draft.role} placeholder="e.g. reviewer, frontend" onChange={(event) => change({ role: event.target.value })} />
          <label htmlFor={`${id}-avatar`}>Avatar</label>
          <select id={`${id}-avatar`} className="field" value={draft.avatar ?? ""} onChange={(event) => change({ avatar: isAvatarChoice(event.target.value) ? event.target.value : null })}>
            <option value="">Default</option>
            <option value={INITIALS_CHOICE}>Initials</option>
            {AVATAR_IDS.map((avatar) => (
              <option key={avatar} value={avatar}>
                {avatar}
              </option>
            ))}
          </select>
          <label htmlFor={`${id}-mode`}>Permission mode</label>
          {view?.lead !== undefined && editing?.id === view.lead.personId ? (
            <p id={`${id}-mode`} className="muted">
              {modeLabel(view.lead.mode)}. Set in{" "}
              <a href="#/settings" onClick={onClose}>
                Settings
              </a>
              .
            </p>
          ) : (
            <select id={`${id}-mode`} className="field" value={draft.mode} onChange={(event) => isPermissionMode(event.target.value) && change({ mode: event.target.value })}>
              {PERMISSION_MODE_OPTIONS.map((option) => (
                <option key={option.mode} value={option.mode}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
          <fieldset className="people-spaces">
            <legend>Spaces</legend>
            {spaces.map((space) => (
              <label key={space.id} className="people-space">
                <span className="truncate">{space.label}</span>
                <select className="field" value={accessIn(draft, space.id) ?? ""} onChange={(event) => change({ spaces: withSpaceAccess(draft.spaces, space, event.target.value === "" ? null : (event.target.value as SpaceAccess)) })}>
                  <option value="">Not allowed</option>
                  <option value="read">Read-only</option>
                  <option value="edit">Can edit</option>
                </select>
              </label>
            ))}
            <p className="muted small">Read-only takes away the agent's edit tools; its shell can still change files. Not a sandbox.</p>
          </fieldset>
          {editing?.id !== null && memory !== null && (
            <>
              <label htmlFor={`${id}-memory`}>Memory</label>
              <textarea id={`${id}-memory`} className="field people-memory" rows={10} value={memory} spellCheck={false} onChange={(event) => setMemory(event.target.value)} />
              <p className="muted small">Each job's handoff is added at the end. Trim or edit it any time; only the newest part goes into a job's first message.</p>
              <button type="button" className="btn" disabled={busy} onClick={() => void storeMemory()}>
                Save memory
              </button>
            </>
          )}
          {status}
          <div className="dialog-actions">
            <button type="submit" className="btn" disabled={busy}>
              {editing?.id === null ? "Add" : "Save"}
            </button>
            {editing?.id !== null && !confirmRemove && (
              <button type="button" className="btn danger" disabled={busy} onClick={() => setConfirmRemove(true)}>
                Remove
              </button>
            )}
            {editing?.id !== null && confirmRemove && (
              <>
                <span className="small">Their memory is deleted too.</span>
                <button type="button" className="btn danger" disabled={busy} onClick={() => void remove()}>
                  Yes, remove
                </button>
                <button type="button" className="btn" disabled={busy} onClick={() => setConfirmRemove(false)}>
                  Keep
                </button>
              </>
            )}
            <button type="button" className="btn" disabled={busy} onClick={() => setEditing(null)}>
              Back
            </button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
