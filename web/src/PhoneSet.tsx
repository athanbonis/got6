import { useState } from "react"
import type { SetView } from "../../src/shared/cardSets.js"
import { leadDeskErrorText } from "./leadDesk.js"
import { sendSet } from "./leadDeskApi.js"
import { SetCard } from "./SetCard.js"

// A card set on the phone page: the same card as the desktop deck (its drafts come from the server, so a set begun on
// another device carries on here). Only the page around it differs.
export function PhoneSet({ set, leadName, onChanged, onSignedOut }: { set: SetView; leadName: string; onChanged: () => void; onSignedOut: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async (early: boolean): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await sendSet(set.id, early)
    setBusy(false)
    if (!result.ok && result.error === "signed_out") return onSignedOut()
    if (!result.ok) return setError(leadDeskErrorText(result.error, result.device))
    onChanged()
  }
  return (
    <div className="phone-set phone-deci">
      <div className="h">
        <span>Decision · needs you</span>
      </div>
      <SetCard
        item={{ kind: "set", id: set.id, set }}
        context={{ leadName, engineUp: true, now: Date.now(), agents: [], messages: [], onChanged, onOpenConversation: () => undefined, onOther: () => undefined }}
        focusRef={null}
        rising={false}
        busy={busy}
        error={error}
        top={null}
        onSend={(early) => void send(early)}
      />
    </div>
  )
}
