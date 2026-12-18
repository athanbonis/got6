import { useState } from "react"
import type { Agent } from "../../src/shared/types.js"
import { handoverDomId } from "./blockedOn.js"
import { chooseHandover } from "./agentApi.js"
import { handoverChoiceText, handoverErrorText } from "./handover.js"

// Handovers waiting for the owner after a late or empty notebook: hand over as it is, or cancel.
export function HandoverAsks({ members, onChosen }: { members: readonly Agent[]; onChosen: () => Promise<void> }) {
  const [sending, setSending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const waiting = members.filter((agent) => agent.handover?.phase === "choose")
  if (waiting.length === 0) return null
  const choose = async (agent: Agent, choice: "go" | "cancel"): Promise<void> => {
    setSending(agent.paneId)
    setError(null)
    const result = await chooseHandover(agent.paneId, choice)
    if (!result.ok) setError(handoverErrorText(agent.name, result.error))
    await onChosen()
    setSending(null)
  }
  return (
    <ul className="permission-asks" aria-label="Handovers waiting for you">
      {waiting.map((agent) => (
        <li key={agent.paneId} id={handoverDomId(agent.paneId)} tabIndex={-1} className="permission-ask">
          <p className="permission-ask-text">{agent.handover ? handoverChoiceText(agent.name, agent.handover) : ""}</p>
          <div className="permission-ask-actions">
            <button type="button" className="btn send" disabled={sending !== null} onClick={() => void choose(agent, "go")}>
              Hand over as it is
            </button>
            <button type="button" className="btn" disabled={sending !== null} onClick={() => void choose(agent, "cancel")}>
              Cancel
            </button>
          </div>
        </li>
      ))}
      {error !== null && (
        <li className="permission-asks-note" role="status">
          {error}
        </li>
      )}
    </ul>
  )
}
