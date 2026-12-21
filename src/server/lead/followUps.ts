import { FOLLOW_UP_KEEP_MS, LEAD_PAUSED_REASON, FOLLOW_UP_MAX_WAIT_MS, followUpDroppedNotice, followUpNotice, outcomeMatches, type FollowAgent, type LeadNotice, type FollowOutcome, type FollowResult, type FollowUp } from "../../shared/followUp.js"
import { prVerdict, type PrBase, type PrEvent, type PrFacts, type PrRef } from "../../shared/prWatch.js"
import { runOutcome, type RunView } from "./followUpWatch.js"
import type { FireResult } from "./scheduler.js"

// Follow-ups: the once-a-minute check. A follow-up fires once: it is marked done and saved before anything is sent.
// Agent-neutral.

// What a follow-up needs: how an agent or a run finished, and a way to message an agent. The lead gets its message through `fire`.
export interface FollowUpDeps {
  // The outcome of the agent's first done or failed reply after `since`; null while there is none.
  agentOutcome: (paneId: string, since: string) => FollowOutcome | null
  // One look at a GitHub run; null when gh can't answer (the follow-up keeps waiting). Without it a run can't be watched.
  runView?: (repo: string, runId: string) => Promise<RunView | null>
  // One look at a pull request; null when gh can't answer (the follow-up keeps waiting). Without it a PR can't be watched.
  prFacts?: (ref: PrRef) => Promise<PrFacts | null>
  // Through send_task's path: shared guard, fresh snapshot, same-agent check, held when it can't take it now.
  sendToAgent: (to: FollowAgent, text: string) => Promise<FireResult>
  // A paused lead holds follow-ups: they keep waiting (7-day drop included) and go once it is resumed.
  leadPaused?: () => boolean
}

export interface FollowUpHost {
  // The live list; entries are changed in place.
  list: () => FollowUp[]
  save: () => void
  now: () => number
  fire: (notice: LeadNotice) => Promise<FireResult>
  deps: FollowUpDeps
}

const iso = (ms: number): string => new Date(ms).toISOString()

function settle(host: FollowUpHost, f: FollowUp, result: FollowResult, note?: string): void {
  delete f.held
  f.finishedAt = iso(host.now())
  f.result = result
  if (note !== undefined) f.note = note
}

function hold(host: FollowUpHost, f: FollowUp): void {
  if (f.held === "lead_paused" && f.finishedAt === undefined) return
  f.held = "lead_paused"
  host.save()
}

async function fireOne(host: FollowUpHost, f: FollowUp, outcome: FollowOutcome, line?: string): Promise<void> {
  if (!outcomeMatches(f.when, outcome)) {
    settle(host, f, "dropped")
    host.save()
    return
  }
  // A paused lead: kept waiting, shown as held; the next check after the resume sends it.
  if (host.deps.leadPaused?.() === true) {
    hold(host, f)
    return
  }
  // Saved as done first, so a restart or the next tick never sends it again.
  settle(host, f, "sent")
  host.save()
  const sent =
    f.to.kind === "lead"
      ? await host.fire(followUpNotice(f, outcome, line)).catch((): FireResult => ({ ok: false, reason: "failed" }))
      : await host.deps.sendToAgent(f.to, f.message).catch((): FireResult => ({ ok: false, reason: "failed" }))
  if (sent.ok) return
  // Refused before anything went, only because the lead was paused meanwhile: back to waiting, held.
  if (sent.reason === LEAD_PAUSED_REASON) {
    delete f.finishedAt
    delete f.result
    hold(host, f)
    return
  }
  settle(host, f, "failed", sent.reason)
  host.save()
  if (f.to.kind === "agent") await host.fire(followUpDroppedNotice(f, `Could not send to ${f.to.name}: ${sent.reason}.`)).catch(() => undefined)
}

// What a run's state means now: an outcome to act on, or null to keep waiting.
async function runState(host: FollowUpHost, f: FollowUp, run: { repo: string; runId: string }): Promise<FollowOutcome | null> {
  const view = await host.deps.runView?.(run.repo, run.runId).catch(() => null)
  // gh failed: keep waiting.
  if (!view || !host.list().includes(f)) return null
  if (f.attempt !== view.attempt) {
    const first = f.attempt === undefined
    f.attempt = view.attempt
    host.save()
    // A rerun restarts the wait; the old attempt's result is never used.
    if (!first) return null
  }
  return runOutcome(view)
}

// A PR's state now: the coded line when a wanted event happened, else null to keep waiting.
async function prState(host: FollowUpHost, f: FollowUp, pr: { repo: string; pr: number; events: PrEvent[] }): Promise<string | null> {
  const facts = await host.deps.prFacts?.({ repo: pr.repo, number: pr.pr, inline: pr.events.includes("comments") }).catch(() => null)
  if (!facts || !host.list().includes(f)) return null
  // New means after the follow-up was made; it fires once, so a comment never wakes twice. The review requests at the first look are the old ones.
  if (f.requested === undefined) {
    f.requested = facts.requested
    host.save()
  }
  const base: PrBase = { since: Date.parse(f.createdAt), requested: f.requested }
  return prVerdict(facts, pr.events, base)
}

// Looks at each waiting follow-up once. Never throws.
export async function checkFollowUps(host: FollowUpHost): Promise<void> {
  const now = host.now()
  const list = host.list()
  const before = list.length
  const kept = list.filter((f) => f.finishedAt === undefined || now - Date.parse(f.finishedAt) < FOLLOW_UP_KEEP_MS)
  if (kept.length !== before) {
    list.splice(0, list.length, ...kept)
    host.save()
  }
  for (const f of [...list]) {
    if (f.finishedAt !== undefined || !host.list().includes(f)) continue
    try {
      if (now - Date.parse(f.createdAt) > FOLLOW_UP_MAX_WAIT_MS) {
        settle(host, f, "expired")
        host.save()
        await host.fire(followUpDroppedNotice(f, "It waited more than 7 days.")).catch(() => undefined)
        continue
      }
      let line: string | undefined
      let outcome: FollowOutcome | null
      if (f.after.kind === "agent") outcome = host.deps.agentOutcome(f.after.paneId, f.createdAt)
      else if (f.after.kind === "timer") outcome = now - Date.parse(f.createdAt) >= f.after.minutes * 60_000 ? "success" : null
      else if (f.after.kind === "pr") {
        line = (await prState(host, f, f.after)) ?? undefined
        outcome = line === undefined ? null : "success"
      } else outcome = await runState(host, f, f.after)
      if (outcome === null && f.held !== undefined) {
        delete f.held
        host.save()
      }
      if (outcome !== null && host.list().includes(f)) await fireOne(host, f, outcome, line)
    } catch {
      // The next check tries again.
    }
  }
}
