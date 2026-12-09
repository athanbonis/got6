import { apiFetch } from "./apiFetch.js"

// The owner cancels the heavy command an agent waits to run; it is told it was refused. Best effort: the card updates on the next poll.
export async function cancelQueued(paneId: string): Promise<boolean> {
  try {
    return (await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/queue/cancel`, { method: "POST" })).ok
  } catch {
    return false
  }
}
