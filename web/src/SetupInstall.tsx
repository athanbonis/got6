import { useEffect, useState, type ReactNode } from "react"
import type { InstallTool } from "../../src/shared/install.js"
import { openSignIn } from "./installApi.js"
import { elapsed, lastLines, type InstallUi } from "./installView.js"
import { CopyCommand, Spinner } from "./SetupParts.js"

function Output({ text }: { text: string }) {
  if (text.trim() === "") return null
  return (
    <details className="setup-output">
      <summary>Show output</summary>
      <pre>{text}</pre>
    </details>
  )
}

function Running({ name, ui, onCancel }: { name: string; ui: Extract<InstallUi, { kind: "running" }>; onCancel: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const tail = lastLines(ui.output, 2)
  return (
    <div className="setup-install" role="status">
      <p className="setup-install-line">
        <Spinner />
        <span>
          Installing {name}… <span className="muted">{elapsed(ui.startedAt, now)}</span>
        </span>
        <button type="button" className="btn small" onClick={onCancel}>
          Cancel
        </button>
      </p>
      {tail !== "" && <pre className="setup-tail">{tail}</pre>}
    </div>
  )
}

// Opens the tool's own sign-in in a terminal window on the PC. text: what it says first. children: more buttons beside it.
export function SignIn({ tool, text, onOpened, children }: { tool: InstallTool; text: string; onOpened: (tool: InstallTool) => void; children?: ReactNode }) {
  const [say, setSay] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const press = (): void => {
    if (busy) return
    setBusy(true)
    void openSignIn(tool).then((answer) => {
      setSay(answer ?? "A terminal window opened. Sign in there, then come back here.")
      if (answer === null) onOpened(tool)
      setBusy(false)
    })
  }
  return (
    <>
      <p>{text}</p>
      <div className="ag-acts">
        <button type="button" className="btn small primary" aria-disabled={busy || undefined} onClick={press}>
          Sign in
        </button>
        {children}
      </div>
      {say !== null && (
        <p className="muted" role="status">
          {say}
        </p>
      )}
    </>
  )
}

type Offer = Extract<InstallUi, { kind: "offer" }>

// The Install button. While another install runs it stays greyed, the reason in title and read out, not printed.
function InstallButton({ tool, name, ui, onStart }: { tool: InstallTool; name: string; ui: Offer; onStart: () => void }) {
  const why = `install-why-${tool}`
  return (
    <>
      <button type="button" className="btn small primary" aria-label={`Install ${name}`} aria-disabled={ui.blocked !== null || undefined} aria-describedby={ui.blocked !== null ? why : undefined} title={ui.blocked ?? undefined} onClick={() => ui.blocked === null && onStart()}>
        Install
      </button>
      {ui.blocked !== null && (
        <span id={why} className="visually-hidden">
          {ui.blocked}
        </span>
      )}
    </>
  )
}

const Problem = ({ text }: { text: string | null }) =>
  text === null ? null : (
    <p className="setup-failed" role="alert">
      {text}
    </p>
  )

// Install for one tool: the exact command, one click, then progress and a plain result. Only on the PC.
// text: the line above an offer. children: more buttons beside it.
export function InstallControl({ tool, name, ui, text, problem, onStart, onCancel, children }: { tool: InstallTool; name: string; ui: InstallUi; text: ReactNode; problem: string | null; onStart: () => void; onCancel: () => void; children?: ReactNode }) {
  // "Done" shows as the sign-in step, in the row itself.
  if (ui.kind === "none" || ui.kind === "done") return null
  if (ui.kind === "running") return <Running name={name} ui={ui} onCancel={onCancel} />
  if (ui.kind === "link") {
    return (
      <>
        <p>{ui.why}</p>
        <div className="ag-acts">
          <a className="link-button" href={ui.link} target="_blank" rel="noopener noreferrer">
            {name} install page
          </a>
          {children}
        </div>
      </>
    )
  }
  if (ui.kind === "copy") {
    return (
      <>
        <p>{ui.why}</p>
        <div className="ag-acts">
          <CopyCommand command={ui.command} />
          {children}
        </div>
        {ui.edits !== null && <p className="muted">{ui.edits}</p>}
      </>
    )
  }
  if (ui.kind === "ended") {
    return (
      <>
        <p className="setup-failed" role="alert">
          {ui.how === "cancelled" ? "Install stopped." : "Install failed."} {ui.reason}
        </p>
        <div className="ag-acts">
          <button type="button" className="btn small" onClick={onStart}>
            Try again
          </button>
          {ui.command !== null && <CopyCommand command={ui.command} />}
          {children}
        </div>
        <Problem text={problem} />
        <Output text={ui.output} />
      </>
    )
  }
  return (
    <>
      <p>{ui.note ?? text}</p>
      <div className="ag-acts">
        <InstallButton tool={tool} name={name} ui={ui} onStart={onStart} />
        <CopyCommand command={ui.command} />
        {children}
      </div>
      <Problem text={problem} />
      {ui.edits !== null && <p className="muted">{ui.edits}</p>}
    </>
  )
}
