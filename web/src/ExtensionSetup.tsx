import { useState } from "react"
import { extensionErrorText, withConfirmed } from "./extensions.js"
import { runExtensionSetup } from "./extensionsApi.js"

type SetupState = { step: "idle" } | { step: "running" } | { step: "confirm"; id: string; title: string; steps: string[]; confirmed: string[] } | { step: "done"; text: string } | { step: "failed"; text: string }

// An extension's setup: runs only on a click; steps it says need a yes are shown first and run only after "Yes, run".
export function ExtensionSetup({ name, label, onDone }: { name: string; label: string; onDone: () => void }) {
  const [state, setState] = useState<SetupState>({ step: "idle" })
  const run = async (confirmed: string[]): Promise<void> => {
    setState({ step: "running" })
    const result = await runExtensionSetup(name, confirmed)
    if (!result.ok) return setState({ step: "failed", text: extensionErrorText(result) })
    if (result.state === "confirm") return setState({ step: "confirm", id: result.id, title: result.title, steps: result.steps, confirmed })
    setState({ step: "done", text: result.message })
    onDone()
  }
  if (state.step === "confirm") {
    return (
      <div className="ext-setup" role="group" aria-label={state.title}>
        <p className="small">
          <b>{state.title}</b>. This will run:
        </p>
        <ul className="ext-commands">
          {state.steps.map((step, index) => (
            <li key={index}>
              <code>{step}</code>
            </li>
          ))}
        </ul>
        <div className="dialog-actions">
          <button type="button" className="btn small" onClick={() => void run(withConfirmed(state.confirmed, state.id))}>
            Yes, run
          </button>
          <button type="button" className="btn small" onClick={() => setState({ step: "idle" })}>
            Cancel
          </button>
        </div>
      </div>
    )
  }
  return (
    <span className="ext-setup">
      <button type="button" className="btn small" disabled={state.step === "running"} onClick={() => void run([])}>
        {state.step === "running" ? "Setting up… (finish any sign-in in your browser)" : label}
      </button>
      {state.step === "done" && (
        <span className="small panel-notes" role="status">
          {state.text}
        </span>
      )}
      {state.step === "failed" && (
        <span className="small panel-notes inline-error" role="alert">
          {state.text}
        </span>
      )}
    </span>
  )
}
