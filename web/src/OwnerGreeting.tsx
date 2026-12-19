import { useCallback, useEffect, useState } from "react"
import { OWNER_GREETING, showOwnerGreeting } from "../../src/shared/ownerGreeting.js"
import { fetchOwnerProfile, markGreetingSeen, type OwnerView } from "./ownerProfileApi.js"

// The lead's first-run greeting: fixed text, no model call. Shown until the owner writes, or dismisses it.
export function useOwnerGreeting(engineUp: boolean, leadMessages: number, sending: boolean) {
  const [owner, setOwner] = useState<OwnerView | null>(null)
  const [closed, setClosed] = useState(false)
  useEffect(() => {
    let live = true
    void fetchOwnerProfile().then((view) => live && setOwner(view))
    return () => {
      live = false
    }
  }, [])
  const show = !closed && showOwnerGreeting({ loaded: owner !== null, engineUp, leadMessages, profileEmpty: owner?.empty ?? false, seen: owner?.greetingSeen ?? true })
  const dismiss = useCallback((): void => {
    setClosed(true)
    void markGreetingSeen()
  }, [])
  // A first message sent, here or to the job route, ends it for good.
  useEffect(() => {
    if (show && (sending || leadMessages > 0)) dismiss()
  }, [show, sending, leadMessages, dismiss])
  return { show, dismiss }
}

export function OwnerGreeting({ onSettings, onDismiss }: { onSettings: () => void; onDismiss: () => void }) {
  return (
    <section className="owner-greeting" aria-label="Greeting">
      {OWNER_GREETING.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <p className="owner-greeting-links">
        <button type="button" className="link small" onClick={onSettings}>
          Fill in Settings instead
        </button>
        <button type="button" className="link small" onClick={onDismiss}>
          Dismiss
        </button>
      </p>
    </section>
  )
}
