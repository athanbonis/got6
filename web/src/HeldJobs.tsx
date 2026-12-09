import { useState } from "react"
import type { LeadDeskView } from "../../src/shared/leadDesk.js"
import type { Agent } from "../../src/shared/types.js"
import { heldAction, heldJobText, leadDeskErrorText } from "./leadDesk.js"
import { pauseLead, removeHeldJob, type LeadDeskResult } from "./leadDeskApi.js"

interface HeldJobsProps {
  view: LeadDeskView
  lead: Agent | undefined
  engineUp: boolean
  // Starts the lead, as opening the desk does; held jobs then go to it.
  onStart: () => void
  starting: boolean
  onChanged: () => void
}

// Jobs the owner gave the lead that haven't reached it yet, with what would send them and a × to take one back.
export function HeldJobs({ view, lead, engineUp, onStart, starting, onChanged }: HeldJobsProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (view.held.length === 0) return null
  const leadName = lead?.name ?? "the lead"
  const action = heldAction(view, lead)
  const act = async (run: () => Promise<LeadDeskResult>): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await run()
    setBusy(false)
    if (!result.ok) setError(leadDeskErrorText(result.error))
    onChanged()
  }
  const resume = (): Promise<void> => act(() => pauseLead(false))
  const remove = (id: string): Promise<void> => act(() => removeHeldJob(id))
  return (
    <section className="held-jobs small" aria-label="Held for the lead">
      <ul>
        {view.held.map((job) => (
          <li key={job.id}>
            {heldJobText(job, leadName)}{" "}
            <button type="button" className="icon-btn held-remove" aria-label={`Remove held job: ${heldJobText(job, leadName)}`} title="Remove" disabled={busy} onClick={() => void remove(job.id)}>
              ×
            </button>
          </li>
        ))}
      </ul>
      {action === "resume" && (
        <button type="button" className="btn" disabled={busy || !engineUp} onClick={() => void resume()}>
          Resume lead
        </button>
      )}
      {action === "start" && (
        <button type="button" className="btn" disabled={starting || !engineUp} onClick={onStart}>
          {starting ? "Starting…" : "Start lead"}
        </button>
      )}
      {action === null && <p className="muted">Goes to {leadName} once it is idle.</p>}
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
