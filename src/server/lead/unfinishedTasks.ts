import type { Message } from "../../shared/types.js"

// After a restart: agents whose last task from the lead or the owner has no final reply yet. Agent-neutral, pure.

export interface UnfinishedTask {
  paneId: string
  // The task prompt's message id, to note it once.
  id: string
  at: string
  from: "lead" | "owner"
}

// The last real task per agent: not the agent's own command, Got6's prompt, a watchdog nudge or a queued (unsent) one.
// A final reply (no interim) after it finishes it. Only agents in `paneIds`.
export function unfinishedTasks(messages: readonly Message[], paneIds: ReadonlySet<string>): UnfinishedTask[] {
  const open = new Map<string, UnfinishedTask>()
  for (const message of messages) {
    if (!paneIds.has(message.paneId)) continue
    if (message.kind === "prompt") {
      if (message.command === true || message.system === true || message.watchdog === true || message.source !== undefined || message.queued) continue
      open.set(message.paneId, { paneId: message.paneId, id: message.id, at: message.at, from: message.lead !== undefined ? "lead" : "owner" })
    } else if (message.kind === "reply" && message.interim !== true) {
      open.delete(message.paneId)
    }
  }
  return [...open.values()]
}

// Its last real task has a final reply: the agent finished that task. An agent that was never tasked has not finished one.
// Same task rules as unfinishedTasks.
export function taskFinished(messages: readonly Message[], paneId: string): boolean {
  let tasked = false
  let finished = false
  for (const message of messages) {
    if (message.paneId !== paneId) continue
    if (message.kind === "prompt") {
      if (message.command === true || message.system === true || message.watchdog === true || message.source !== undefined || message.queued) continue
      tasked = true
      finished = false
    } else if (message.kind === "reply" && message.interim !== true && tasked) {
      finished = true
    }
  }
  return finished
}

// Local HH:MM, as the app shows times elsewhere.
export function clockTime(iso: string): string {
  const at = new Date(iso)
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`
}

export function restartNoteText(name: string, task: UnfinishedTask): string {
  return `@${name} had an unfinished task from the ${task.from} (${clockTime(task.at)}) when the app restarted.`
}
