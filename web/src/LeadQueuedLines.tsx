import type { Agent } from "../../src/shared/types.js"
import { leadQueuedText } from "./leadDesk.js"

// The lead's messages waiting for busy agents here, until they are sent.
export function LeadQueuedLines({ members }: { members: readonly Agent[] }) {
  const lines = members.flatMap((agent) => {
    const text = leadQueuedText(agent)
    return text === null ? [] : [{ paneId: agent.paneId, text }]
  })
  if (lines.length === 0) return null
  return (
    <ul className="muted small lead-queued" aria-label="Queued from lead">
      {lines.map((line) => (
        <li key={line.paneId}>{line.text}</li>
      ))}
    </ul>
  )
}
