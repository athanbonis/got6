import { useEffect, useState } from "react"
import type { InstallTool } from "../../src/shared/install.js"
import { openSignIn } from "./installApi.js"
import { elapsed, lastLines, type InstallUi } from "./installView.js"
import { CopyCommand, Spinner } from "./SetupParts.js"
import { copyText } from "./clipboard.js"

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

export function SignIn({ tool, name, onOpened }: { tool: InstallTool; name: string; onOpened: (tool: InstallTool) => void }) {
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
    <p className="setup-install-line">
      <span>{name} is installed. Sign in next.</span>
      <button type="button" className="btn small primary" aria-disabled={busy || undefined} onClick={press}>
        Sign in
      </button>
      {say !== null && (
        <span className="muted small" role="status">
          {say}
        </span>
      )}
    </p>
  )
}

type Offer = Extract<InstallUi, { kind: "offer" }>

// The Install button. While another install runs it stays greyed, the reason in title and read out, not printed.
export function InstallButton({ tool, name, ui, onStart }: { tool: InstallTool; name: string; ui: Offer; onStart: () => void }) {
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

// A short command line with a small Copy, for the pick block.
function CommandLine({ command }: { command: string }) {
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <span className="setup-pick-cmd">
      <code>{command}</code>
      <button type="button" className="btn small" onClick={() => void copyText(command).then(setCopied)}>
        {copied === true ? "Copied" : copied === false ? "Copy failed" : "Copy"}
      </button>
    </span>
  )
}

// Install for one tool: the exact command, one click, then progress and a plain result. Only on the PC.
// slim: in the pick block the Install button sits in the row's head (InstallButton), so only the rest is here.
export function InstallControl({ tool, name, ui, problem, slim = false, onStart, onCancel }: { tool: InstallTool; name: string; ui: InstallUi; problem: string | null; slim?: boolean; onStart: () => void; onCancel: () => void }) {
  if (ui.kind === "none") return null
  if (ui.kind === "running") return <Running name={name} ui={ui} onCancel={onCancel} />
  // "Done" has its own place in the main view (SignInCard); never inside a row.
  if (ui.kind === "done") return null
  if (ui.kind === "link") {
    return (
      <div className="setup-install">
        <p className="small">{ui.why}</p>
        <a className="link-button" href={ui.link} target="_blank" rel="noopener noreferrer">
          {name} install page
        </a>
      </div>
    )
  }
  if (ui.kind === "copy") {
    return (
      <div className="setup-install">
        <p className="small">{ui.why}</p>
        {slim ? <CommandLine command={ui.command} /> : <CopyCommand command={ui.command} />}
        {ui.edits !== null && <p className="muted small">{ui.edits}</p>}
      </div>
    )
  }
  if (ui.kind === "ended") {
    return (
      <div className="setup-install">
        <p className="small setup-failed" role="alert">
          {ui.how === "cancelled" ? "Install stopped." : "Install failed."} {ui.reason}
        </p>
        {slim ? (
          ui.command !== null && <CommandLine command={ui.command} />
        ) : (
          <div className="setup-card-row">
            <button type="button" className="btn small" onClick={onStart}>
              Try again
            </button>
            {ui.command !== null && <CopyCommand command={ui.command} />}
          </div>
        )}
        {problem !== null && <p className="small setup-failed" role="alert">{problem}</p>}
        <Output text={ui.output} />
      </div>
    )
  }
  return (
    <div className="setup-install">
      {ui.note !== null && <p className="small">{ui.note}</p>}
      {slim ? (
        <CommandLine command={ui.command} />
      ) : (
        <div className="setup-card-row">
          <CopyCommand command={ui.command} />
          <InstallButton tool={tool} name={name} ui={ui} onStart={onStart} />
        </div>
      )}
      {problem !== null && <p className="small setup-failed" role="alert">{problem}</p>}
      {ui.edits !== null && <p className="muted small">{ui.edits}</p>}
    </div>
  )
}
