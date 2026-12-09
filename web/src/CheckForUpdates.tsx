import { useState } from "react"
import { checkForUpdate } from "./api.js"
import { checkResultText } from "./updateCheckText.js"

// The button and its result. onChecked refreshes the page state so the update notice can show.
export function CheckForUpdates({ onChecked }: { onChecked: () => void }) {
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState("")
  const check = (): void => {
    setBusy(true)
    setText("")
    void checkForUpdate().then((reply) => {
      setText(checkResultText(reply))
      setBusy(false)
      if (reply !== false) onChecked()
    })
  }
  return (
    <span className="check-updates">
      <button type="button" className="btn" disabled={busy} onClick={check}>
        {busy ? "Checking…" : "Check for updates"}
      </button>{" "}
      <span className="muted" role="status">
        {text}
      </span>
    </span>
  )
}
