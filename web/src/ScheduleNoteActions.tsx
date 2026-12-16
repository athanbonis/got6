import { NoteDot } from "./NoteDot.js"
import { useState } from "react"
import { deleteJob, pauseJob } from "./schedulerApi.js"
import { DELETE_JOB_CONFIRM, jobNoteActions, jobNoteStatus, jobNoteStep, type NoteJobAction, type NoteJobState } from "./scheduleNote.js"

// Pause or Resume and Delete for the job a chat note is about.
export function ScheduleNoteActions({ jobId }: { jobId: string }) {
  const [state, setState] = useState<NoteJobState>("active")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const act = async (action: NoteJobAction): Promise<void> => {
    if (action === "delete" && !window.confirm(DELETE_JOB_CONFIRM)) return
    setBusy(true)
    const result = await (action === "delete" ? deleteJob(jobId) : pauseJob(jobId, action === "pause"))
    setBusy(false)
    const next = jobNoteStep(state, action, result)
    setState(next.state)
    setError(next.error)
  }
  const status = jobNoteStatus(state)
  return (
    <span className="note-acts">
      {status !== "" && (
        <span>
          <NoteDot />
          {status}
        </span>
      )}
      {jobNoteActions(state).map((action) => (
        <span key={action.id}>
          <NoteDot />
          <button type="button" className="link-button" disabled={busy} onClick={() => void act(action.id)}>
            {action.label}
          </button>
        </span>
      ))}
      {error !== "" && (
        <span role="alert">
          <NoteDot />
          {error}
        </span>
      )}
    </span>
  )
}
