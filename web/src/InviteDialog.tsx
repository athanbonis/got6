import { useEffect, useId, useState, type FormEvent } from "react"
import type { Person } from "../../src/shared/people.js"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { defaultAgentKind } from "./agentKind.js"
import { sendMessage } from "./api.js"
import { Dialog } from "./Dialog.js"
import { inviteBox } from "./keptText.js"
import { accessIn, inviteJob, inviteResultText, peopleErrorText } from "./people.js"
import { fetchPeople, startJob } from "./peopleApi.js"
import { useKeptBox } from "./useKeptBox.js"
import { readOwnWorktree, worktreeMode } from "./worktree.js"

interface InviteDialogProps {
  space: Space
  members: Agent[]
  messages: Message[]
  onBusy: (busy: boolean) => void
  onInvited: (name: string) => void
  onClose: () => void
}

// Invites a person into this space with a task: a fresh agent, the person's limits, the task as its first message.
export function InviteDialog({ space, members, messages, onBusy, onInvited, onClose }: InviteDialogProps) {
  const id = useId()
  const [people, setPeople] = useState<Person[] | null>(null)
  const [personId, setPersonId] = useState("")
  const [task, setTask] = useKeptBox(inviteBox(space.id))
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void fetchPeople().then((result) => {
      if (!result.ok) return setError(peopleErrorText(result))
      setPeople(result.view.people)
      setPersonId(result.view.people[0]?.id ?? "")
    })
  }, [])

  const person = people?.find((candidate) => candidate.id === personId)
  const access = person ? accessIn(person, space.id) : null
  const close = (): void => {
    if (starting) return
    setTask("")
    onClose()
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (starting || !person) return
    if (task.trim() === "") return setError("Say the task.")
    const kind = defaultAgentKind(space.id, messages)
    const mode = worktreeMode(space, kind)
    setStarting(true)
    onBusy(true)
    const result = await inviteJob(
      { person, spaceId: space.id, task: task.trim(), takenNames: members.map((agent) => agent.name), kind, worktree: mode === "always" || (mode === "optional" && readOwnWorktree()) },
      { start: startJob, send: (paneId, text) => sendMessage(paneId, text, null) },
    )
    setStarting(false)
    onBusy(false)
    const text = inviteResultText(result)
    if (text !== null) return setError(text)
    if (!result.ok) return
    setTask("")
    onInvited(result.name)
  }

  return (
    <Dialog label={`Invite into ${space.label}`} size="wide" onClose={close}>
      <form className="manage-form" onSubmit={(event) => void submit(event)}>
        <h2 className="dialog-title">Invite into {space.label}</h2>
        {people !== null && people.length === 0 && <p className="muted small">No people yet. Add them in People in the profile menu.</p>}
        {people !== null && people.length > 0 && (
          <>
            <label htmlFor={`${id}-person`}>Person</label>
            <select id={`${id}-person`} className="field" value={personId} disabled={starting} onChange={(event) => { setPersonId(event.target.value); setError(null) }}>
              {people.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.role === "" ? candidate.name : `${candidate.name} · ${candidate.role}`}
                </option>
              ))}
            </select>
            <p className="muted small">{access === null ? "Not allowed in this space." : access === "read" ? "Read-only here: its edit tools are off." : "Can edit here."}</p>
            <label htmlFor={`${id}-task`}>Task</label>
            <textarea id={`${id}-task`} className="field" rows={4} value={task} autoFocus disabled={starting} onChange={(event) => { setTask(event.target.value); setError(null) }} />
          </>
        )}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="submit" className="btn" disabled={starting || !person}>
            {starting ? "Starting…" : "Invite"}
          </button>
          <button type="button" className="btn" disabled={starting} onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  )
}
