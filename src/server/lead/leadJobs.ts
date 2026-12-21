import type { Got6Tag } from "../../shared/got6Notes.js"
import { leadJobText, type HeldJob } from "../../shared/leadDesk.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { RunFresh } from "../engine/freshGuard.js"
import type { SendOutcome } from "../engine/sendPath.js"

// Lead desk: the owner's jobs (Today's job box, New job) go to the lead. Each is saved as held first, then sent once
// through the normal send path when the lead is there, idle and not paused. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface LeadJobDeps {
  run: RunFresh
  held: () => readonly HeldJob[]
  take: (id: string) => Promise<HeldJob | null>
  putBack: (job: HeldJob) => Promise<void>
  lead: () => { paneId: string | null; workspaceId: string | null; paused: boolean }
  isIdle: (agent: SnapshotAgent) => boolean
  // The normal send path to the lead; stored as Got6's note with the owner's own text, or a scheduled one's short line.
  send: (lead: SnapshotAgent, text: string, tag: Got6Tag) => Promise<SendOutcome>
  // Told which job is being sent now, and null once done.
  delivering?: (id: string | null) => void
}

export type JobDelivery = "sent" | "waiting" | "none"

export type RemoveHeld = { ok: true } | { ok: false; error: "delivering" | "not_found" }

// The owner takes a held job back: never one being sent right now; one already sent or gone is not found.
export async function removeHeldJob(id: string, delivering: string | null, take: (id: string) => Promise<HeldJob | null>): Promise<RemoveHeld> {
  if (delivering === id) return { ok: false, error: "delivering" }
  return (await take(id)) === null ? { ok: false, error: "not_found" } : { ok: true }
}

function leadIn(snapshot: EngineSnapshot, lead: ReturnType<LeadJobDeps["lead"]>): SnapshotAgent | undefined {
  return snapshot.agents.find((agent) => agent.paneId === lead.paneId && agent.workspaceId === lead.workspaceId)
}

// One job at a time, oldest first: the next waits until the lead is idle again.
// seen: the poll's snapshot, so a busy lead doesn't take the guard on every poll.
export async function deliverHeldJob(deps: LeadJobDeps, seen?: EngineSnapshot): Promise<JobDelivery> {
  if (deps.held().length === 0) return "none"
  const before = deps.lead()
  if (before.paused) return "waiting"
  if (seen) {
    const lead = leadIn(seen, before)
    if (!lead || !deps.isIdle(lead)) return "waiting"
  }
  const ran = await deps.run(async (fresh): Promise<JobDelivery> => {
    const now = deps.lead()
    const lead = leadIn(fresh, now)
    if (now.paused || !lead || !deps.isIdle(lead)) return "waiting"
    const first = deps.held()[0]
    if (!first) return "none"
    // Marked before it is taken, so the owner's remove can't race it.
    deps.delivering?.(first.id)
    try {
      const job = await deps.take(first.id)
      if (job === null) return "none"
      const sent = await deps.send(lead, leadJobText(job), job.line === undefined ? { kind: "held_job", ownerText: job.text } : { kind: "notice", line: job.line })
      // A plain failure may still have reached the lead, so it is never typed again.
      if (!sent.ok && sent.status !== 502) {
        await deps.putBack(job)
        return "waiting"
      }
      return "sent"
    } finally {
      deps.delivering?.(null)
    }
  })
  return ran.ok ? ran.value : "waiting"
}
