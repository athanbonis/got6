import { isRecord } from "../../shared/guards.js"
import { ASK_WINDOW_MS, ASKS_PER_AGENT, checkAskOwnerInput, isOpenDecision, MAX_OPEN_PER_AGENT, MAX_OPTIONS, MAX_TITLE, MIN_OPTIONS, type Decision, type AddDecision, type NewDecision } from "../../shared/leadDesk.js"
import { checkSetArg, duplicateText, MAX_SET_CARDS, MAX_SET_TITLE, type AddSet, type NewCardSet, type SetDuplicate, type SetRecipient } from "../../shared/cardSets.js"
import { interimAsks, openQuestionOf } from "../../shared/openQuestion.js"
import type { Message } from "../../shared/types.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { ASK_OWNER_TOOL } from "../engine/toolNames.js"

// Lead desk: agents put cards with options on the owner's Decisions list themselves, with ask_owner. A question with
// no options (ask_owner without options, or, for kinds without Got6's tools, an open question in a reply)
// goes to the lead instead, which answers it or asks the owner with decide. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]


// ask_owner calls per agent in the window, in memory.
export interface AskLimiter {
  check(paneId: string): boolean
  record(paneId: string): void
}

export function createAskLimiter(now: () => number = Date.now): AskLimiter {
  const calls = new Map<string, number[]>()
  const recent = (paneId: string): number[] => (calls.get(paneId) ?? []).filter((at) => now() - at < ASK_WINDOW_MS)
  return {
    check: (paneId) => recent(paneId).length < ASKS_PER_AGENT,
    record: (paneId) => calls.set(paneId, [...recent(paneId), now()]),
  }
}

// The card an agent raises about itself; the lead may annotate it.
export function agentCard(agent: SnapshotAgent, space: string, card: { title: string; options: string[]; why: string; priority: Decision["priority"]; sourceId?: string; context?: string }): NewDecision {
  return {
    title: card.title,
    options: card.options,
    pick: null,
    why: card.why,
    assumed: [],
    priority: card.priority,
    about: { workspaceId: agent.workspaceId, space, paneId: agent.paneId, agent: agent.name, sessionId: agent.sessionId, pr: null },
    raisedBy: { paneId: agent.paneId, name: agent.name },
    ...(card.sourceId === undefined ? {} : { sourceId: card.sourceId }),
    ...(card.context === undefined || card.context === "" ? {} : { context: card.context }),
  }
}

export interface AskOwnerDeps {
  paneId: string
  snapshot: () => EngineSnapshot | null
  deskWorkspaceId: () => string | null
  limiter: AskLimiter
  addDecision: (card: NewDecision, perAgent: number) => Promise<AddDecision>
  // A question with no options: kept for the lead, never on the owner's list.
  handToLead: (card: NewDecision, perAgent: number) => Promise<AddDecision>
  // A set of related questions as one card on the list; without it a set is refused.
  addSet?: (set: NewCardSet, cards: NewDecision[], perAgent: number) => Promise<AddSet>
  // A question that repeats one in an open set of the same space: the match; the asker joins its recipients.
  refuseDuplicate?: (questions: readonly string[], workspaceId: string | null, raiser: SetRecipient) => Promise<SetDuplicate | null>
  // Told once a card is new, for the lead's notice and a note in the space.
  added: (decision: Decision) => Promise<void>
  // Told once a question for the lead is new, for a note in the space.
  handed: (decision: Decision) => Promise<void>
}

const ADD_REFUSALS: Record<Exclude<AddDecision, { ok: true }>["error"], string> = {
  too_many: "The owner's Decisions list is full. Carry on, or ask in your reply.",
  too_many_for_agent: `You have ${MAX_OPEN_PER_AGENT} open cards already. Wait for the owner to answer one.`,
}

const LEAD_REFUSALS: Record<Exclude<AddDecision, { ok: true }>["error"], string> = {
  too_many: "The lead has too many questions waiting. Carry on, or ask in your reply.",
  too_many_for_agent: `You have ${MAX_OPEN_PER_AGENT} questions waiting for the lead already. Wait for an answer.`,
}

const WAIT_TEXT = "Carry on with other work meanwhile, or end your turn."

export function askOwnerTool(deps: AskOwnerDeps): McpTool {
  return {
    name: ASK_OWNER_TOOL,
    description: `Asks the owner to pick: puts a question on the owner's Decisions list. One-line title (up to ${MAX_TITLE} characters); ${MIN_OPTIONS} to ${MAX_OPTIONS} short options; why, optional; priority. With no options the question goes to the lead instead, which answers it or asks the owner. Several related questions go as one set (set.more); the owner answers all, then sends once, and you get one message. The answer comes to you as a message. Not for permission asks.`,
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "The question, one line." },
        options: { type: "array", items: { type: "string" }, maxItems: MAX_OPTIONS, description: "Leave out to ask the lead instead." },
        why: { type: "string", description: "One line of context, optional." },
        priority: { type: "string", enum: ["blocking", "today", "whenever"], description: "blocking: you wait for it." },
        set: {
          type: "object",
          description: `Optional: more related questions asked together. This call's own title and options are question 1; more holds questions 2 to ${MAX_SET_CARDS}, each { title, options, why? } with options.`,
          properties: { title: { type: "string", maxLength: MAX_SET_TITLE, description: "Names the set." }, more: { type: "array", maxItems: MAX_SET_CARDS - 1, items: { type: "object" } } },
          required: ["title", "more"],
        },
        distinct: { type: "boolean", description: "Only after Got6 refused this as a repeat of an open question that yours really differs from." },
      },
      required: ["title", "priority"],
    },
    call: async (args) => {
      const checked = checkAskOwnerInput(args)
      if (!checked.ok) return { text: checked.error, isError: true }
      const snapshot = deps.snapshot()
      const agent = snapshot?.agents.find((candidate) => candidate.paneId === deps.paneId)
      if (!snapshot || !agent || agent.workspaceId === deps.deskWorkspaceId()) return { text: "Got6 can't see you right now. Ask in your reply instead.", isError: true }
      if (!deps.limiter.check(agent.paneId)) return { text: `At most ${ASKS_PER_AGENT} asks per 10 minutes. Wait, or ask in your reply.`, isError: true }
      const space = snapshot.spaces.find((candidate) => candidate.id === agent.workspaceId)?.label ?? ""
      const card = agentCard(agent, space, checked.input)
      const raw = isRecord(args) ? args : {}
      const setArg = checkSetArg(raw, checkAskOwnerInput, { priority: raw.priority })
      if (!setArg.ok) return { text: setArg.error, isError: true }
      const inputs = [checked.input, ...(setArg.set?.more ?? [])]
      if (setArg.set !== null && inputs.some((one) => one.options.length === 0)) return { text: "Every question in a set needs options.", isError: true }
      const raiser: SetRecipient = { about: card.about, name: agent.name }
      if (raw.distinct !== true && deps.refuseDuplicate && inputs.every((one) => one.options.length > 0)) {
        const duplicate = await deps.refuseDuplicate(inputs.map((one) => one.title), card.about.workspaceId, raiser)
        if (duplicate !== null) return { text: duplicateText(duplicate, "agent"), isError: true }
      }
      if (setArg.set !== null) {
        if (!deps.addSet) return { text: "Sets are not available here. Ask each question on its own.", isError: true }
        const cards = inputs.map((one) => agentCard(agent, space, one))
        const set: NewCardSet = { title: setArg.set.title, raisedBy: { paneId: agent.paneId, name: agent.name }, about: card.about, recipients: [raiser] }
        const made = await deps.addSet(set, cards, MAX_OPEN_PER_AGENT)
        if (!made.ok) return { text: ADD_REFUSALS[made.error], isError: true }
        deps.limiter.record(agent.paneId)
        const [first] = made.decisions
        if (first) await deps.added({ ...first, title: `${set.title} (${cards.length} questions)` }).catch(() => undefined)
        return { text: `Set ${made.set.id} with ${cards.length} questions is on the owner's Decisions list. You get one message with every answer once the owner sends them. ${WAIT_TEXT}`, isError: false }
      }
      if (checked.input.options.length === 0) {
        const handed = await deps.handToLead(card, MAX_OPEN_PER_AGENT)
        if (!handed.ok) return { text: LEAD_REFUSALS[handed.error], isError: true }
        deps.limiter.record(agent.paneId)
        if (!handed.bumped) await deps.handed(handed.decision).catch(() => undefined)
        return { text: `${handed.bumped ? "Already sent to the lead" : "Sent to the lead"}; it will answer or ask the owner. The answer comes to you as a message. ${WAIT_TEXT}`, isError: false }
      }
      const added = await deps.addDecision(card, MAX_OPEN_PER_AGENT)
      if (!added.ok) return { text: ADD_REFUSALS[added.error], isError: true }
      deps.limiter.record(agent.paneId)
      if (!added.bumped) await deps.added(added.decision).catch(() => undefined)
      const id = added.decision.id
      return { text: `${added.bumped ? `Card ${id} was already open; it is moved up.` : `Card ${id} is on the owner's Decisions list.`} The answer comes to you as a message from the owner. ${WAIT_TEXT}`, isError: false }
    },
  }
}

export interface QuestionCardInput {
  snapshot: EngineSnapshot
  messages: readonly Message[]
  acknowledged: ReadonlySet<string>
  decisions: readonly Decision[]
  deskWorkspaceId: string | null
  // Kinds that have Got6's tools use ask_owner instead.
  hasTools: (agent: SnapshotAgent) => boolean
  // A lead message queued for the agent settles its question, as a prompt would.
  queuedAt: (paneId: string) => string | null
}

export interface QuestionCardChanges {
  add: NewDecision[]
  settle: { id: string; reason: string }[]
}

// For agents without Got6's tools: a question for the lead per open question in a finished or asking interim reply, once per reply
// (add goes to handToLead, never the owner's list). One still open or not yet typed into the lead settles once its
// question settles or its agent is gone; one sent to the lead settles too, so it is kept until then and never asked twice.
export function questionCardChanges(input: QuestionCardInput): QuestionCardChanges {
  const byPane = new Map<string, Message[]>()
  for (const message of input.messages) {
    // An interim reply counts only when it asks; otherwise helpers still running may answer it.
    if (message.kind === "reply" && message.interim === true && !interimAsks(message.text)) continue
    const list = byPane.get(message.paneId)
    if (list) list.push(message)
    else byPane.set(message.paneId, [message])
  }
  const seen = new Set(input.decisions.flatMap((decision) => (decision.sourceId === undefined ? [] : [decision.sourceId])))
  const open = new Map<string, string>()
  const add: NewDecision[] = []
  for (const agent of input.snapshot.agents) {
    if (agent.workspaceId === input.deskWorkspaceId || input.hasTools(agent)) continue
    const question = openQuestionOf(byPane.get(agent.paneId) ?? [], agent.paneId, input.acknowledged, input.queuedAt(agent.paneId))
    if (question === null) continue
    open.set(agent.paneId, question.messageId)
    if (seen.has(question.messageId)) continue
    const space = input.snapshot.spaces.find((candidate) => candidate.id === agent.workspaceId)?.label ?? ""
    add.push(agentCard(agent, space, { title: question.full, options: [], why: "", priority: "blocking", sourceId: question.messageId, context: question.context }))
  }
  const settle = input.decisions
    .filter((decision) => (decision.sourceId !== undefined && isOpenDecision(decision)) || (decision.raisedBy !== undefined && decision.closed?.how === "to_lead"))
    .flatMap((decision) => {
      const paneId = decision.about.paneId ?? ""
      const agent = input.snapshot.agents.find((candidate) => candidate.paneId === paneId && candidate.workspaceId === decision.about.workspaceId)
      if (!agent) return [{ id: decision.id, reason: "the agent ended" }]
      // An ask_owner question has no reply to settle it.
      if (decision.sourceId === undefined) return []
      return open.get(paneId) === decision.sourceId ? [] : [{ id: decision.id, reason: "answered in the space" }]
    })
  return { add, settle }
}
