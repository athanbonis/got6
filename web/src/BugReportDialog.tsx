import { useId, useState, type FormEvent } from "react"
import { fileReport, previewReport } from "./bugReportApi.js"
import { failureText, reportAsText, SCREENSHOT_NOTE, type PreviewView } from "./bugReportText.js"
import { copyText } from "./clipboard.js"
import { Dialog } from "./Dialog.js"
import { BUG_EXPECTED_BOX, BUG_WHAT_BOX } from "./keptText.js"
import { useKeptBox } from "./useKeptBox.js"

type Step = { kind: "form" } | { kind: "preview"; view: PreviewView } | { kind: "done"; url: string }

// Report a bug: the owner's words and Got6's facts, redacted on the server, shown before anything is sent.
// The text stays in the form until the report is filed.
export function BugReportDialog({ onClose }: { onClose: () => void }) {
  const id = useId()
  const [what, setWhat] = useKeptBox(BUG_WHAT_BOX)
  const [expected, setExpected] = useKeptBox(BUG_EXPECTED_BOX)
  const [step, setStep] = useState<Step>({ kind: "form" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const fields = { what, expected }

  const close = (): void => {
    if (busy) return
    setWhat("")
    setExpected("")
    onClose()
  }

  const preview = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy) return
    if (what.trim() === "") return setError(failureText("bad_report", null))
    setBusy(true)
    const result = await previewReport(fields)
    setBusy(false)
    if (!result.ok) return setError(failureText(result.error, null))
    setError(null)
    setStep({ kind: "preview", view: result.view })
  }

  const send = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    const result = await fileReport(fields)
    setBusy(false)
    if (!result.ok) return setError(failureText(result.error, result.message))
    setError(null)
    setWhat("")
    setExpected("")
    setStep({ kind: "done", url: result.url })
  }

  const copy = async (view: PreviewView): Promise<void> => {
    setCopied(await copyText(reportAsText(view)))
  }

  return (
    <Dialog label="Report a bug" size="wide" onClose={close}>
      {step.kind === "form" && (
        <form className="manage-form" onSubmit={(event) => void preview(event)}>
          <h2 className="dialog-title">Report a bug</h2>
          <label htmlFor={`${id}-what`}>What happened</label>
          <textarea id={`${id}-what`} className="field" rows={4} value={what} autoFocus disabled={busy} onChange={(event) => { setWhat(event.target.value); setError(null) }} />
          <label htmlFor={`${id}-expected`}>What you expected</label>
          <textarea id={`${id}-expected`} className="field" rows={3} value={expected} disabled={busy} onChange={(event) => { setExpected(event.target.value); setError(null) }} />
          <p className="muted small">{SCREENSHOT_NOTE}</p>
          <p className="muted small">Got6 adds its version, update channel, your OS and the last 30 lines of its own log. You see the report before it is sent.</p>
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <button type="submit" className="btn" disabled={busy}>
              {busy ? "Preparing…" : "Preview"}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {step.kind === "preview" && (
        <div className="manage-form">
          <h2 className="dialog-title">Check the report</h2>
          <p className="muted small">
            Goes to {step.view.repo} as a GitHub issue, from your own gh login. Secrets, emails and home folders are already taken out.
          </p>
          <p>
            <strong>{step.view.title}</strong>
          </p>
          <pre className="bug-preview" tabIndex={0} aria-label="Report text">
            {step.view.body}
          </pre>
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="btn primary" disabled={busy} onClick={() => void send()}>
              {busy ? "Sending…" : "Send"}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void copy(step.view)}>
              {copied ? "Copied" : "Copy report"}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => { setStep({ kind: "form" }); setError(null); setCopied(false) }}>
              Edit
            </button>
          </div>
        </div>
      )}
      {step.kind === "done" && (
        <div className="manage-form">
          <h2 className="dialog-title">Report sent</h2>
          <p>
            <a href={step.url} target="_blank" rel="noopener noreferrer">
              {step.url}
            </a>
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={onClose} autoFocus>
              Close
            </button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
