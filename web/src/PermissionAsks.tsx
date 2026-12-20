import { useState } from "react"
import type { Agent, PendingPermission } from "../../src/shared/types.js"
import { answerPermission } from "./api.js"
import { askDomId } from "./blockedOn.js"
import { tap } from "./haptics.js"
import { HapticHit } from "./HapticHit.js"
import { AskCall } from "./AskCall.js"
import { dontAskAgainText } from "./deckCards.js"
import { permissionAnsweredText, permissionAskText, permissionBlockedText, type PermissionDecision } from "./permissionText.js"

function Ask({ ask, name, decision, onAnswer }: { ask: PendingPermission; name: string; decision: PermissionDecision | undefined; onAnswer: (decision: PermissionDecision) => void }) {
  const [unread, setUnread] = useState(false)
  const done = decision !== undefined
  const blocked = permissionBlockedText(ask)
  return (
    <li id={askDomId(ask.id)} tabIndex={-1} className={`permission-ask${done ? " answered" : ""}`}>
      <p className="permission-ask-text">{permissionAskText(name, ask)}</p>
      {blocked !== null && <p className="permission-ask-blocked">{blocked}</p>}
      <AskCall ask={ask} className="permission-call" onUnread={setUnread} />
      <div className="permission-ask-actions">
        {/* Equal and neutral, as on Lead: the owner decides. */}
        <button type="button" className="btn" disabled={done || unread} onClick={() => { tap(); onAnswer("allow") }}>
          Allow
          <HapticHit />
        </button>
        <button type="button" className="btn" disabled={done} onClick={() => { tap(); onAnswer("deny") }}>
          Deny
          <HapticHit />
        </button>
        {ask.rule !== undefined && (
          <button type="button" className="btn" disabled={done || unread} onClick={() => { tap(); onAnswer("always") }}>
            {dontAskAgainText(ask.rule)}
            <HapticHit />
          </button>
        )}
        {done && (
          <span className="permission-ask-status" role="status">
            {permissionAnsweredText(decision)}
          </span>
        )}
      </div>
    </li>
  )
}

// Tool calls waiting for the owner, each with Allow and Deny. Only agents Got6 runs itself ask here.
export function PermissionAsks({ asks, members }: { asks: readonly PendingPermission[]; members: readonly Agent[] }) {
  const [answered, setAnswered] = useState<ReadonlyMap<string, PermissionDecision>>(new Map())
  const [failed, setFailed] = useState<string | null>(null)
  if (asks.length === 0) return null
  const answer = async (id: string, decision: PermissionDecision): Promise<void> => {
    setAnswered((current) => new Map(current).set(id, decision))
    if (await answerPermission(id, decision)) return
    setFailed("That request is no longer waiting.")
  }
  return (
    <ul className="permission-asks" aria-label="Waiting for your permission">
      {asks.map((ask) => {
        const name = members.find((agent) => agent.paneId === ask.paneId)?.name ?? "An agent"
        return <Ask key={ask.id} ask={ask} name={name} decision={answered.get(ask.id)} onAnswer={(decision) => void answer(ask.id, decision)} />
      })}
      {failed !== null && (
        <li className="permission-asks-note" role="status">
          {failed}
        </li>
      )}
    </ul>
  )
}
