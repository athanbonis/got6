import { agentTarget, type NewDoneEntry } from "../../shared/leadDone.js"
import { LEAD_DEFAULT_NAME } from "../../shared/leadDesk.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { RunFresh } from "../engine/freshGuard.js"
import { droppedText, MAX_QUEUED_PER_AGENT, queuedFate, type LeadQueue, type QueuedTask } from "./leadQueue.js"
import { finishedText, leadTaskText, mineText, reviewText, sentLine, type AskReviewInput, type SendLimiter, type SendTaskInput } from "./leadTasks.js"
import { findAgent, PAUSED_TEXT } from "./leadTools.js"
import { LEAD_CANCEL_QUEUED_TOOL } from "../engine/toolNames.js"
import type { SendOutcome } from "../engine/sendPath.js"

// Lead desk, rollout step 3: the lead's send_task and ask_review. Each send is decided on a fresh snapshot under the
// shared guard and goes once through the normal send path, marked as from the lead. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]

export type LeadSendResult = { ok: true; text: string } | { ok: false; error: string }

export interface LeadSendDeps {
  // The lead's pane; it never sends to itself.
  leadPaneId: string
  active: () => "ok" | "paused" | "off"
  run: RunFresh
  deskWorkspaceId: () => string | null
  // Marked "mine" by the owner: read-only to the lead.
  isMine: (agent: SnapshotAgent) => boolean
  // Idle in every sense the send path knows: ask_review waits for this.
  isIdle: (agent: SnapshotAgent) => boolean
  // Takes a lead message now: idle, or in a turn when its kind queues typed input itself; never while it waits on
  // an Allow / Deny. isIdle when left out.
  takesNow?: (agent: SnapshotAgent) => boolean
  // The agent's effective permission mode: its job's when it has one, else its space's.
  permissionModeOf: (agent: SnapshotAgent, space: EngineSpace) => string
  // The space's "Let the lead message agents here" switch.
  leadMessagesIn: (space: EngineSpace) => boolean
  limiter: SendLimiter
  // The normal send path; leadName marks the stored prompt.
  send: (agent: SnapshotAgent, text: string, leadName: string) => Promise<SendOutcome>
  // The small line in the desk.
  deskNote: (source: { workspaceId: string; paneId: string; name: string }, text: string) => Promise<void>
  // Where an agent's work is, for a reviewer to read.
  workFolder: (agent: SnapshotAgent) => Promise<string>
  // Told of each send that may have arrived, so the agent's reply wakes the lead.
  tasked?: (paneId: string, at: string) => void
  // Messages held per agent, in order; without it an agent that can't take one now is refused.
  queue?: LeadQueue
  // A line for the lead's next nudge.
  notice?: (text: string) => void
  // The owner's answer waits for this agent: the lead's message goes after it.
  answerWaiting?: (paneId: string) => boolean
  // The Done feed; awaited in the same step as the send.
  done?: (entry: NewDoneEntry) => Promise<void>
  // The agent finished its last task (a final reply to it): new work goes to a fresh agent; send_task needs follow_up: true.
  finished?: (agent: SnapshotAgent) => boolean
}

type Composed = { ok: true; text: string } | { ok: false; error: string }

const SEND_ERRORS: Record<string, (name: string) => string> = {
  agent_blocked: (name) => `${name} is waiting for the owner. Not sent.`,
  not_found: (name) => `${name} is gone. Not sent.`,
  switch_pending: (name) => `${name} is switching model. Not sent; try again in a minute.`,
  setting_up: (name) => `${name}'s worktree is being set up. Not sent; try again in a minute.`,
  got6_command: () => "That text is a Got6 command; send a plain task instead. Not sent.",
}

// Refusals that pass once the agent is free again: a queued message keeps waiting.
export const PASSING: ReadonlySet<string> = new Set(["agent_blocked", "switch_pending", "setting_up", "handover_pending"])

const GUARD_ERRORS = { busy: "Got6 is busy. Try again in a moment.", engine_failed: "Got6 can't see the agents right now. Try again in a minute." }

export const AUTO_MODE_TEXT = "That agent runs in Auto mode in a space that opted out of lead messages; put it on Decisions instead."

// Ask and edits modes are fine; auto only with the space's switch on; anything else (a skip or bypass mode) never.
function mayMessage(deps: Pick<LeadSendDeps, "permissionModeOf" | "leadMessagesIn">, agent: SnapshotAgent, fresh: EngineSnapshot): boolean {
  const space = fresh.spaces.find((candidate) => candidate.id === agent.workspaceId)
  if (!space) return false
  const mode = deps.permissionModeOf(agent, space)
  if (mode === "ask" || mode === "edits") return true
  return mode === "auto" && deps.leadMessagesIn(space)
}

export interface LeadSender {
  // An agent that can't take it now gets it held, after any held before.
  sendTask(input: SendTaskInput): Promise<LeadSendResult>
  askReview(input: AskReviewInput): Promise<LeadSendResult>
  // index: one held message by its place (1 the oldest); null cancels all.
  cancelQueued(target: { agent: string; space: string | null; index: number | null }): Promise<LeadSendResult>
  // Each poll: sends each agent's oldest held message once it takes one.
  deliver(snapshot: EngineSnapshot): Promise<void>
}

// landed: sent, or may have arrived; never typed again either way.
type Sent = { result: LeadSendResult; landed: boolean; error: string | null }

export function createLeadSender(deps: LeadSendDeps): LeadSender {
  const takesNow = deps.takesNow ?? deps.isIdle
  const leadNameIn = (fresh: EngineSnapshot): string => fresh.agents.find((candidate) => candidate.paneId === deps.leadPaneId)?.name ?? LEAD_DEFAULT_NAME

  // Who the lead may never message, whatever its state.
  const refusal = (agent: SnapshotAgent, fresh: EngineSnapshot): string | null => {
    if (agent.paneId === deps.leadPaneId) return "That is you. Not sent."
    if (deps.isMine(agent)) return mineText(agent.name)
    if (!mayMessage(deps, agent, fresh)) return AUTO_MODE_TEXT
    return null
  }

  const sendNow = async (fresh: EngineSnapshot, agent: SnapshotAgent, space: string, text: string, tool: string): Promise<Sent> => {
    const leadName = leadNameIn(fresh)
    const sent = await deps.send(agent, leadTaskText(leadName, text), leadName)
    // A plain failure may still have reached the agent, so it counts and is never sent again from here.
    if (sent.ok || sent.status === 502) {
      deps.limiter.record(agent.paneId)
      deps.tasked?.(agent.paneId, sent.ok ? sent.message.at : new Date().toISOString())
      await deps.done?.({ tool, targets: [agentTarget(agent)], summary: sentLine(agent.name, space, text), result: sent.ok ? "sent" : "unsure" })
    }
    if (!sent.ok) {
      if (sent.status === 502) return { result: { ok: false, error: `Got6 could not confirm the send to ${agent.name}. Don't send it again; check read_reply later.` }, landed: true, error: sent.error }
      // A resume its account cannot take: the plain reason, not "gone".
      if (sent.note !== undefined) return { result: { ok: false, error: `${agent.name}: ${sent.note} Not sent.` }, landed: false, error: sent.error }
      return { result: { ok: false, error: (SEND_ERRORS[sent.error] ?? ((name: string) => `${name}: not sent (${sent.error}).`))(agent.name) }, landed: false, error: sent.error }
    }
    const desk = deps.deskWorkspaceId()
    if (desk !== null) await deps.deskNote({ workspaceId: desk, paneId: deps.leadPaneId, name: leadName }, sentLine(agent.name, space, text)).catch(() => undefined)
    return { result: { ok: true, text: `Sent to ${agent.name} in ${space}; it shows in that chat as from you. Got6 tells you here when it replies, with its digest.` }, landed: true, error: null }
  }

  const busyText = (name: string): string => `${name} is busy or waiting for the owner. Not sent; try again after its reply.`

  // Held after any held before, so they go in order, each once.
  const queueFor = async (fresh: EngineSnapshot, agent: SnapshotAgent, space: string, text: string): Promise<LeadSendResult> => {
    const queue = deps.queue
    if (!queue) return { ok: false, error: busyText(agent.name) }
    const held = queue.put({ paneId: agent.paneId, workspaceId: agent.workspaceId, sessionId: agent.sessionId, name: agent.name, space, text, at: new Date().toISOString(), leadPaneId: deps.leadPaneId })
    if (!held) return { ok: false, error: `${MAX_QUEUED_PER_AGENT} messages are already held for ${agent.name}. Not sent; wait, or ${LEAD_CANCEL_QUEUED_TOOL} one.` }
    const place = queue.of(agent.paneId).length
    await deps.done?.({ tool: "send_task", targets: [agentTarget(agent)], summary: `Held #${place} for ${agent.name} in ${space}: ${text}`, result: "queued", undo: `${LEAD_CANCEL_QUEUED_TOOL} ${agent.name} index ${place}` })
    const desk = deps.deskWorkspaceId()
    if (desk !== null) await deps.deskNote({ workspaceId: desk, paneId: deps.leadPaneId, name: leadNameIn(fresh) }, `Queued for ${agent.name} in ${space} (#${place}).`).catch(() => undefined)
    return { ok: true, text: `${agent.name} can't take it now, so it is held as #${place} and goes in order once ${agent.name} takes messages. ${LEAD_CANCEL_QUEUED_TOOL} cancels it.` }
  }

  const sendTo = async (target: { agent: string; space: string | null; workspaceId?: string }, compose: (fresh: EngineSnapshot, agent: SnapshotAgent) => Promise<Composed>, queueWhenBusy: boolean, tool: string, followUp?: boolean): Promise<LeadSendResult> => {
    const ran = await deps.run(async (fresh): Promise<LeadSendResult> => {
      const active = deps.active()
      if (active === "paused") return { ok: false, error: PAUSED_TEXT }
      if (active === "off") return { ok: false, error: "You are not the lead any more." }
      const found = findAgent(fresh, deps.deskWorkspaceId(), target.agent, target.space ?? undefined)
      if (!found.ok) return found
      const { agent, space } = found
      if (target.workspaceId !== undefined && agent.workspaceId !== target.workspaceId) return { ok: false, error: `${agent.name} is not the agent it was set for. Not sent.` }
      const refused = refusal(agent, fresh)
      if (refused !== null) return { ok: false, error: refused }
      // Only send_task: a finished agent takes new work from a fresh agent, or a follow-up the lead names as one.
      if (followUp !== undefined && deps.finished?.(agent) === true) {
        if (!followUp) return { ok: false, error: finishedText(agent.name) }
        await deps.done?.({ tool: "send_task", targets: [agentTarget(agent)], summary: `Follow-up to ${agent.name} in ${space}, which had finished its task`, result: "follow_up" })
      }
      // Behind an answer waiting for it, or messages held before: it waits its turn.
      const behind = deps.answerWaiting?.(agent.paneId) === true || (deps.queue?.of(agent.paneId).length ?? 0) > 0
      if (!(queueWhenBusy ? takesNow(agent) : deps.isIdle(agent)) || behind) {
        if (!queueWhenBusy) return { ok: false, error: busyText(agent.name) }
        const composed = await compose(fresh, agent)
        return composed.ok ? queueFor(fresh, agent, space, composed.text) : composed
      }
      const limit = deps.limiter.check(agent.paneId)
      if (!limit.ok) return limit
      const composed = await compose(fresh, agent)
      if (!composed.ok) return composed
      return (await sendNow(fresh, agent, space, composed.text, tool)).result
    })
    return ran.ok ? ran.value : { ok: false, error: GUARD_ERRORS[ran.error] }
  }

  const drop = (task: QueuedTask, why: string): void => {
    deps.queue?.take(task)
    deps.notice?.(droppedText(task.name, why))
  }

  // Only the agent's oldest, decided on the fresh snapshot under the guard and taken off before it is typed, so never twice.
  const deliverOne = async (fresh: EngineSnapshot, task: QueuedTask): Promise<void> => {
    const queue = deps.queue
    if (!queue || queue.get(task.paneId) !== task || deps.active() !== "ok") return
    const agent = fresh.agents.find((candidate) => candidate.paneId === task.paneId)
    const fate = queuedFate(task, agent, agent !== undefined && takesNow(agent))
    if (fate.act === "drop") return drop(task, fate.why)
    if (fate.act === "wait" || !agent || deps.answerWaiting?.(agent.paneId) === true) return
    const refused = refusal(agent, fresh)
    if (refused !== null) return drop(task, refused === AUTO_MODE_TEXT ? "it runs in Auto mode now" : "the owner marked it as theirs")
    // Over the limit it waits; the window moves on.
    if (!deps.limiter.check(agent.paneId).ok) return
    if (!queue.take(task)) return
    // On disk before it is typed, so a restart never sends it again.
    await queue.saved()
    const sent = await sendNow(fresh, agent, task.space, task.text, "queued_delivery")
    if (sent.landed) {
      if (!sent.result.ok) deps.notice?.(`Queued message to ${task.name}: ${sent.result.error}`)
      return
    }
    // Surely not typed: first in line again.
    if (sent.error !== null && PASSING.has(sent.error)) return queue.putBack(task)
    deps.notice?.(droppedText(task.name, `the send was refused (${sent.error ?? "unknown"})`))
  }

  return {
    sendTask: (input) => sendTo(input, async () => ({ ok: true, text: input.text }), true, "send_task", input.followUp === true),
    askReview: (input) =>
      sendTo(
        input,
        async (fresh, reviewer) => {
          if ("pr" in input.about) return { ok: true, text: reviewText({ pr: input.about.pr }, input) }
          const work = findAgent(fresh, deps.deskWorkspaceId(), input.about.agent, undefined)
          if (!work.ok) return work
          if (work.agent.paneId === reviewer.paneId) return { ok: false, error: "The reviewer can't review its own work. Pick another agent." }
          return { ok: true, text: reviewText({ agent: work.agent.name, space: work.space, folder: await deps.workFolder(work.agent) }, input) }
        },
        false,
        "ask_review",
      ),
    // Under the guard, so it never lands in the middle of a delivery.
    cancelQueued: async (target) => {
      const ran = await deps.run(async (fresh): Promise<LeadSendResult> => {
        const active = deps.active()
        if (active === "paused") return { ok: false, error: PAUSED_TEXT }
        if (active === "off") return { ok: false, error: "You are not the lead any more." }
        const found = findAgent(fresh, deps.deskWorkspaceId(), target.agent, target.space ?? undefined)
        if (!found.ok) return found
        const name = found.agent.name
        const held = deps.queue?.of(found.agent.paneId).length ?? 0
        if (held === 0) return { ok: false, error: `Nothing is queued for ${name}.` }
        if (target.index !== null && target.index > held) return { ok: false, error: `Only ${held} held for ${name}; index 1 is the oldest.` }
        const gone = deps.queue?.remove(found.agent.paneId, target.index) ?? []
        const what = target.index === null ? `all ${gone.length} held for ${name}` : `#${target.index} held for ${name}`
        await deps.done?.({ tool: LEAD_CANCEL_QUEUED_TOOL, targets: [agentTarget(found.agent)], summary: `Cancelled ${what}: ${gone.map((task) => task.text).join(" | ")}`, result: "cancelled" })
        return { ok: true, text: `Cancelled ${what}. Nothing of it was sent.` }
      })
      return ran.ok ? ran.value : { ok: false, error: GUARD_ERRORS[ran.error] }
    },
    deliver: async (snapshot) => {
      // Paused, everything waits.
      if (deps.active() !== "ok") return
      for (const task of deps.queue?.list() ?? []) if (task.leadPaneId !== deps.leadPaneId) drop(task, "the lead was restarted")
      // Each agent's oldest, one per poll: the next waits until the agent shows it took this one.
      const oldest = (deps.queue?.list() ?? []).filter((task) => deps.queue?.get(task.paneId) === task)
      for (const task of oldest) {
        // Still can't take it on this poll: it waits without taking the guard.
        const seen = snapshot.agents.find((candidate) => candidate.paneId === task.paneId)
        if (seen && seen.sessionId === task.sessionId && (!takesNow(seen) || !deps.limiter.check(seen.paneId).ok || deps.answerWaiting?.(seen.paneId) === true)) continue
        await deps.run((fresh) => deliverOne(fresh, task))
      }
    },
  }
}
