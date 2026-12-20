import { cardTargets, type NewDoneEntry } from "../../shared/leadDone.js"
import type { CardSet, SetRecipient } from "../../shared/cardSets.js"
import { agentDeliveryText, deliveryLine, type Decision, type DecisionAbout, type DecisionDelivery } from "../../shared/leadDesk.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { RunFresh } from "../engine/freshGuard.js"
import type { LeadDesk } from "./leadDesk.js"
import { PASSING } from "./leadSend.js"
import type { SendOutcome } from "../engine/sendPath.js"

// Lead desk: the owner's answer to a card that names an agent goes to that agent as the owner's words, once.
// So does a dismissal or withdrawal of a card an agent raised.
// Busy, it waits on the card in lead-desk.json and goes when the agent takes messages. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]

export type AnswerFate = { act: "send" } | { act: "wait" } | { act: "drop"; why: string }

// The same agent in the same space (a new session is fine); free to take a message, or waiting.
export function answerFate(about: Pick<DecisionAbout, "workspaceId" | "sessionId" | "agent">, agent: SnapshotAgent | undefined, takes: boolean): AnswerFate {
  if (!agent || agent.workspaceId !== about.workspaceId) return { act: "drop", why: "it ended" }
  // A reused pane holds another agent: never type into it.
  if (about.agent !== null && agent.name.toLowerCase() !== about.agent.toLowerCase()) return { act: "drop", why: "it ended" }
  // A new session of the same named agent still gets it, in order. Without a name we can't tell it is the same agent.
  if (about.agent === null && about.sessionId !== null && agent.sessionId !== about.sessionId) return { act: "drop", why: "it started a new session" }
  return takes ? { act: "send" } : { act: "wait" }
}

export function fateDelivery(fate: AnswerFate, at: string): DecisionDelivery {
  if (fate.act === "send") return { state: "sending", at }
  if (fate.act === "wait") return { state: "queued", at }
  return { state: "dropped", why: fate.why, at }
}

const REFUSALS: Readonly<Record<string, string>> = {
  not_found: "it ended",
  unsupported_agent: "Got6 can't type into it",
  got6_command: "it reads as a Got6 command",
}

// After a send: a 502 may have arrived, so it is never typed again; a refusal that passes waits again.
export function deliveryAfter(sent: SendOutcome, at: string): DecisionDelivery {
  if (sent.ok) return { state: "sent", at }
  if (sent.status === 502) return { state: "unsure", at }
  if (PASSING.has(sent.error)) return { state: "queued", at }
  return { state: "dropped", why: REFUSALS[sent.error] ?? `the send was refused (${sent.error})`, at }
}

export interface AnswerDeliveryDeps {
  desk: Pick<LeadDesk, "data" | "setDelivery" | "setSetDelivery">
  run: RunFresh
  takesMessage: (agent: SnapshotAgent) => boolean
  // The normal send path, as the owner's own message.
  send: (agent: SnapshotAgent, text: string) => Promise<SendOutcome>
  // A line for the lead's next nudge.
  notice?: (text: string) => void
  now: () => number
  // The Done feed; awaited in the same step as the send.
  done?: (entry: NewDoneEntry) => Promise<void>
}

export interface AnswerDelivery {
  // Types a card's answer now, its delivery already saved as "sending"; saves what happened.
  send(decision: Decision, agent: SnapshotAgent): Promise<DecisionDelivery>
  // Types a sent set's recap to one recipient now, its delivery already saved as "sending"; saves what happened.
  sendSet(set: CardSet, recipient: SetRecipient, agent: SnapshotAgent): Promise<DecisionDelivery>
  // Each poll: sends waiting answers to agents now free, one per agent.
  deliver(snapshot: EngineSnapshot): Promise<void>
  // An answer waits for this agent, or just went: the lead's messages go after it.
  waiting(paneId: string): boolean
  // What to do now with an answer for this card's agent, on a fresh snapshot.
  fate(about: Pick<DecisionAbout, "workspaceId" | "sessionId" | "agent">, agent: SnapshotAgent | undefined): AnswerFate
}

export function createAnswerDelivery(deps: AnswerDeliveryDeps): AnswerDelivery {
  // Panes that got an answer on this poll: nothing else goes to them until the next.
  let sentNow = new Set<string>()
  const iso = (): string => new Date(deps.now()).toISOString()
  const queued = (): Decision[] => deps.desk.data().decisions.filter((decision) => decision.delivery?.state === "queued" && decision.about.paneId !== null)
  // A recap waiting for an agent: one entry per set and recipient.
  const queuedSets = (): { set: CardSet; recipient: SetRecipient }[] =>
    deps.desk.data().sets.flatMap((set) => set.recipients.filter((recipient) => recipient.delivery?.state === "queued" && recipient.about.paneId !== null).map((recipient) => ({ set, recipient })))

  const logged = (decision: Decision, delivery: DecisionDelivery): Promise<void> =>
    deps.done?.({ tool: decision.answer === null ? "closing_delivery" : "answer_delivery", targets: cardTargets(decision), summary: `To ${decision.about.agent ?? "the agent"}: ${agentDeliveryText(decision)}`, result: delivery.state }) ?? Promise.resolve()

  const send = async (decision: Decision, agent: SnapshotAgent): Promise<DecisionDelivery> => {
    sentNow.add(agent.paneId)
    // A throw may have typed it too: never again.
    const sent = await deps.send(agent, agentDeliveryText(decision)).catch((): SendOutcome => ({ ok: false, status: 502, error: "send_failed" }))
    const after = deliveryAfter(sent, iso())
    await deps.desk.setDelivery(decision.id, after, ["sending"]).catch(() => false)
    if (after.state !== "queued") await logged(decision, after)
    return after
  }

  const loggedSet = (set: CardSet, recipient: SetRecipient, delivery: DecisionDelivery): Promise<void> =>
    deps.done?.({ tool: "answer_delivery", targets: cardTargets({ id: set.id, title: set.title, about: recipient.about }), summary: `To ${recipient.name}: ${set.recap ?? set.title}`.split("\n")[0] ?? set.title, result: delivery.state }) ?? Promise.resolve()

  const sendSet = async (set: CardSet, recipient: SetRecipient, agent: SnapshotAgent): Promise<DecisionDelivery> => {
    sentNow.add(agent.paneId)
    // A throw may have typed it too: never again.
    const sent = await deps.send(agent, set.recap ?? "").catch((): SendOutcome => ({ ok: false, status: 502, error: "send_failed" }))
    const after = deliveryAfter(sent, iso())
    await deps.desk.setSetDelivery(set.id, agent.paneId, after, ["sending"]).catch(() => false)
    if (after.state !== "queued") await loggedSet(set, recipient, after)
    return after
  }

  const tellSet = (set: CardSet, recipient: SetRecipient, delivery: DecisionDelivery): void => {
    if (delivery.state === "queued") return
    deps.notice?.(`Answers to "${set.title}": ${deliveryLine(recipient.name, delivery)}`)
  }

  const deliverSet = async (fresh: EngineSnapshot, setId: string, paneId: string): Promise<void> => {
    const set = deps.desk.data().sets.find((one) => one.id === setId)
    const recipient = set?.recipients.find((one) => one.about.paneId === paneId)
    if (!set || !recipient || recipient.delivery?.state !== "queued" || sentNow.has(paneId)) return
    const agent = fresh.agents.find((candidate) => candidate.paneId === paneId)
    const fate = answerFate(recipient.about, agent, agent !== undefined && deps.takesMessage(agent))
    if (fate.act === "wait" || (fate.act === "send" && !agent)) return
    const next = fateDelivery(fate, iso())
    const saved = await deps.desk.setSetDelivery(setId, paneId, next, ["queued"]).catch(() => false)
    if (!saved) return
    if (fate.act === "drop" || !agent) {
      await loggedSet(set, recipient, next)
      return tellSet(set, recipient, next)
    }
    tellSet(set, recipient, await sendSet(set, recipient, agent))
  }

  const tell = (decision: Decision, delivery: DecisionDelivery): void => {
    if (delivery.state === "queued") return
    deps.notice?.(`${decision.answer === null ? "Closing" : "Answer to"} "${decision.title}": ${deliveryLine(decision.about.agent ?? "the agent", delivery)}`)
  }

  // Decided on the fresh snapshot under the guard; "sending" is saved before it is typed, so never twice.
  const deliverOne = async (fresh: EngineSnapshot, id: string): Promise<void> => {
    const decision = deps.desk.data().decisions.find((candidate) => candidate.id === id)
    if (!decision || decision.delivery?.state !== "queued" || sentNow.has(decision.about.paneId ?? "")) return
    const agent = fresh.agents.find((candidate) => candidate.paneId === decision.about.paneId)
    const fate = answerFate(decision.about, agent, agent !== undefined && deps.takesMessage(agent))
    if (fate.act === "wait" || (fate.act === "send" && !agent)) return
    const next = fateDelivery(fate, iso())
    const saved = await deps.desk.setDelivery(id, next, ["queued"]).catch(() => false)
    if (!saved) return
    if (fate.act === "drop" || !agent) {
      await logged(decision, next)
      return tell(decision, next)
    }
    tell(decision, await send(decision, agent))
  }

  return {
    send,
    sendSet,
    deliver: async (snapshot) => {
      sentNow = new Set()
      for (const decision of queued()) {
        // Still busy on this poll: it waits without taking the guard.
        const seen = snapshot.agents.find((candidate) => candidate.paneId === decision.about.paneId)
        if (seen && seen.sessionId === (decision.about.sessionId ?? seen.sessionId) && !deps.takesMessage(seen)) continue
        await deps.run((fresh) => deliverOne(fresh, decision.id))
      }
      for (const { set, recipient } of queuedSets()) {
        const paneId = recipient.about.paneId ?? ""
        const seen = snapshot.agents.find((candidate) => candidate.paneId === paneId)
        if (seen && seen.sessionId === (recipient.about.sessionId ?? seen.sessionId) && !deps.takesMessage(seen)) continue
        await deps.run((fresh) => deliverSet(fresh, set.id, paneId))
      }
    },
    waiting: (paneId) => sentNow.has(paneId) || queued().some((decision) => decision.about.paneId === paneId) || queuedSets().some(({ recipient }) => recipient.about.paneId === paneId),
    fate: (about, agent) => answerFate(about, agent, agent !== undefined && deps.takesMessage(agent)),
  }
}
