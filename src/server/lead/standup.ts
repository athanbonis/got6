import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { startsSpecialInput } from "../../shared/standupText.js"
import { STANDUP_PROMPT } from "../../shared/types.js"
import { adapterFor } from "../engine/adapters.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { stringParam } from "../core/requestParams.js"

// A second standup this soon in one space would ask the same agents the same thing again.
export const STANDUP_REPEAT_MS = 60_000
// Each send can take the engine's whole timeout, and the shared guard is held meanwhile.
export const MAX_STANDUP_AGENTS = 12

type SnapshotAgent = EngineSnapshot["agents"][number]
export type StandupSkipReason = "busy" | "blocked" | "unsupported" | "failed" | "unconfirmed" | "limit"
export type StandupSendOutcome = { ok: true } | { ok: false; error: string }

export interface StandupLimiter {
  tooSoon(workspaceId: string): boolean
  asked(workspaceId: string): void
}

export function createStandupLimiter(now: () => number = Date.now): StandupLimiter {
  const last = new Map<string, number>()
  return {
    tooSoon(workspaceId) {
      const at = last.get(workspaceId)
      return at !== undefined && now() - at < STANDUP_REPEAT_MS
    },
    asked(workspaceId) {
      last.set(workspaceId, now())
    },
  }
}

export interface StandupRouteDeps {
  // The shared one-at-a-time guard, marked as held by a standup.
  withFreshSnapshot: WithFreshSnapshot
  poller: { tick(): Promise<EngineSnapshot | null> }
  limiter: StandupLimiter
  // The same idle rule the model switch uses.
  isIdle: (agent: SnapshotAgent) => boolean
  // Any prompt stored for the pane at or after the given ISO time.
  promptedSince: (paneId: string, since: string) => boolean
  send: (agent: SnapshotAgent, text: string) => Promise<StandupSendOutcome>
  maxTextLength: number
}

type ParsedText = { ok: true; text: string } | { ok: false; error: "invalid_body" | "bad_text" }

function parseStandupText(body: unknown, maxLength: number): ParsedText {
  if (body === undefined || body === null) return { ok: true, text: STANDUP_PROMPT }
  if (!isRecord(body)) return { ok: false, error: "invalid_body" }
  if (body.text === undefined) return { ok: true, text: STANDUP_PROMPT }
  if (typeof body.text !== "string" || !body.text.trim() || body.text.length > maxLength) return { ok: false, error: "invalid_body" }
  if (startsSpecialInput(body.text)) return { ok: false, error: "bad_text" }
  return { ok: true, text: body.text }
}

function skipReason(agent: SnapshotAgent, isIdle: (agent: SnapshotAgent) => boolean): StandupSkipReason | null {
  if (agent.status === "blocked") return "blocked"
  return isIdle(agent) ? null : "busy"
}

// Only a definite refusal means the text never reached the agent.
function failedReason(error: string): StandupSkipReason {
  if (error === "agent_blocked") return "blocked"
  if (error === "not_found") return "failed"
  if (error === "unsupported_agent") return "unsupported"
  return "unconfirmed"
}

export function registerStandupRoute(app: FastifyInstance, deps: StandupRouteDeps): void {
  const { withFreshSnapshot, poller, limiter, isIdle, promptedSince, send, maxTextLength } = deps

  // One agent after another, each re-read and sent through the normal send path; one failure never stops the rest.
  app.post("/api/spaces/:workspaceId/standup", async (request, reply) => {
    const parsed = parseStandupText(request.body, maxTextLength)
    if (!parsed.ok) return reply.code(400).send({ error: parsed.error })
    const { text } = parsed
    return withFreshSnapshot(reply, async (fresh) => {
      const workspaceId = stringParam(request, "workspaceId")
      if (!fresh.spaces.some((space) => space.id === workspaceId)) return reply.code(404).send({ error: "not_found" })
      if (limiter.tooSoon(workspaceId)) return reply.code(409).send({ error: "too_soon" })
      const started = new Date().toISOString()
      const asked: string[] = []
      const skipped: Array<{ name: string; reason: StandupSkipReason }> = []
      let attempts = 0
      let maybeSent = false
      let engineDown = false
      for (const listed of fresh.agents.filter((candidate) => candidate.workspaceId === workspaceId)) {
        const skip = (reason: StandupSkipReason): void => {
          skipped.push({ name: listed.name, reason })
        }
        if (!adapterFor(listed.agentType)) {
          skip("unsupported")
          continue
        }
        if (attempts >= MAX_STANDUP_AGENTS) {
          skip("limit")
          continue
        }
        // The engine stopped answering; asking it again per agent would hold the guard for minutes.
        if (engineDown) {
          skip("failed")
          continue
        }
        // Earlier sends can take seconds; decide on this agent as it is now.
        const current = await poller.tick().catch(() => null)
        if (current === null) engineDown = true
        const agent = current?.agents.find((candidate) => candidate.paneId === listed.paneId && candidate.name === listed.name)
        if (!agent) {
          skip("failed")
          continue
        }
        const reason = skipReason(agent, isIdle) ?? (promptedSince(agent.paneId, started) ? "busy" : null)
        if (reason !== null) {
          skip(reason)
          continue
        }
        attempts++
        const sent = await send(agent, text).catch((): StandupSendOutcome => ({ ok: false, error: "thrown" }))
        if (sent.ok) {
          asked.push(agent.name)
          continue
        }
        const failed = failedReason(sent.error)
        if (failed === "unconfirmed") maybeSent = true
        skip(failed)
      }
      if (asked.length > 0 || maybeSent) limiter.asked(workspaceId)
      return reply.code(200).send({ asked, skipped })
    })
  })
}
