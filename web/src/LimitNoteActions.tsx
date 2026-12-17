import { NoteDot } from "./NoteDot.js"
import { useContext, useState } from "react"
import { cancelLimitWait, LimitWaitsContext } from "./limitWait.js"

// Cancel for the wait a "Usage limit reached" line is about, while it lasts.
export function LimitNoteActions({ id }: { id: string }) {
  const waits = useContext(LimitWaitsContext)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  if (!waits.has(id)) return null
  const cancel = async (): Promise<void> => {
    setBusy(true)
    setError((await cancelLimitWait(id)) ?? "")
    setBusy(false)
  }
  return (
    <span className="note-acts">
      <NoteDot />
      <button type="button" className="link-button" disabled={busy} onClick={() => void cancel()}>
        Cancel
      </button>
      {error !== "" && (
        <span role="alert">
          <NoteDot />
          {error}
        </span>
      )}
    </span>
  )
}
