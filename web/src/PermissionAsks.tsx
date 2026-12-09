import { useState } from "react"
import type { Agent, PendingPermission } from "../../src/shared/types.js"
import { answerPermission } from "./api.js"
import { CodeBlock } from "./CodeBlock.js"
import { permissionAnsweredText, permissionAskText, permissionDetails, type PermissionDecision } from "./permissionText.js"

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
        const decision = answered.get(ask.id)
        const done = decision !== undefined
        return (
          <li key={ask.id} className={`permission-ask${done ? " answered" : ""}`}>
            <p className="permission-ask-text">{permissionAskText(name, ask)}</p>
            <CodeBlock text={permissionDetails(ask)} className="permission-call" boxClassName="permission-call-box" />
            <div className="permission-ask-actions">
              {/* Equal and neutral, as on Lead: the owner decides. */}
              <button type="button" className="btn" disabled={done} onClick={() => void answer(ask.id, "allow")}>
                Allow
              </button>
              <button type="button" className="btn" disabled={done} onClick={() => void answer(ask.id, "deny")}>
                Deny
              </button>
              {done && (
                <span className="permission-ask-status" role="status">
                  {permissionAnsweredText(decision)}
                </span>
              )}
            </div>
          </li>
        )
      })}
      {failed !== null && (
        <li className="permission-asks-note" role="status">
          {failed}
        </li>
      )}
    </ul>
  )
}
