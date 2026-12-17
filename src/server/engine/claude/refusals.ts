import { isRecord } from "../../../shared/guards.js"
import type { DeniedBy } from "../deniedNote.js"
import type { HeadlessEvent } from "../headless.js"

// Who refused a tool call, from Claude Code's own lines. A refused call's result line carries tool_result_meta with
// non_execution_kind and refused_by (seen in 2.1.348; not in the docs). Claude reports Got6's answers and hooks by
// their text only, so Got6 remembers the texts it gave.

// The guard hook's own answer when Got6 is not running (src/hook/guard-hook.mjs).
export const GUARD_UNREACHABLE = "Got6 is not reachable; try again."

const MAX_ID = 200
const MAX_REASONS = 200
// The hooks cut a reason at this length.
const MAX_REASON = 2000
const reasons = new Map<string, DeniedBy>()

function keyOf(text: string): string {
  return text.slice(0, MAX_REASON).trim()
}

export function rememberRefusal(reason: string, by: DeniedBy | undefined): void {
  const key = keyOf(reason)
  if (key === "" || by === undefined) return
  reasons.delete(key)
  reasons.set(key, by)
  for (const oldest of reasons.keys()) {
    if (reasons.size <= MAX_REASONS) break
    reasons.delete(oldest)
  }
}

const HOOK_PREFIX = /^PreToolUse:\S+ hook error: /

function rememberedBy(text: string): DeniedBy | undefined {
  const reason = keyOf(text.replace(HOOK_PREFIX, ""))
  return reason === GUARD_UNREACHABLE ? "got6" : reasons.get(reason)
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content.map((block) => (isRecord(block) && typeof block.text === "string" ? block.text : "")).join("")
}

function refusedBy(meta: Record<string, unknown>, text: string): DeniedBy | undefined {
  if (meta.refused_by === "rule" || meta.refused_by === "auto_mode" || isAutoMode(meta.non_execution_kind)) return "agent"
  if (meta.refused_by === "hook") return rememberedBy(text) ?? "hook"
  return rememberedBy(text)
}

function isAutoMode(kind: unknown): boolean {
  return typeof kind === "string" && kind.startsWith("automode-")
}

// Only evidence: a refusal counts when the turn's end lists the call as denied.
export function refusalEvents(line: Record<string, unknown>): HeadlessEvent[] {
  if (!isRecord(line.message) || !Array.isArray(line.message.content)) return []
  const metas = Array.isArray(line.tool_result_meta) ? line.tool_result_meta.filter(isRecord) : []
  return line.message.content.flatMap((block): HeadlessEvent[] => {
    if (!isRecord(block) || block.type !== "tool_result" || block.is_error !== true) return []
    const toolUseId = block.tool_use_id
    if (typeof toolUseId !== "string" || toolUseId === "" || toolUseId.length > MAX_ID) return []
    const meta = metas.find((entry) => entry.id === toolUseId) ?? {}
    const by = refusedBy(meta, resultText(block.content))
    const kind = meta.non_execution_kind
    const nothingRan = isAutoMode(kind) || kind === "permission-rule" || kind === "user-rejected"
    return by === undefined && !nothingRan ? [] : [{ kind: "refused", toolUseId, ...(by === undefined ? {} : { by }), nothingRan }]
  })
}

// The owner's answer on the card for a call Claude Code's Auto check blocked (the PermissionDenied hook), by the call's id.
// allowed: it was let through and Claude retries it, so the blocked call is not a denial. owner or timeout: it stays
// blocked, and the chat line says both who blocked it and the answer.
export type AutoAnswer = "allowed" | "owner" | "timeout"
const autoAnswers = new Map<string, AutoAnswer>()

export function rememberAutoAnswer(toolUseId: string, answer: AutoAnswer): void {
  if (toolUseId === "" || toolUseId.length > MAX_ID) return
  autoAnswers.delete(toolUseId)
  autoAnswers.set(toolUseId, answer)
  for (const oldest of autoAnswers.keys()) {
    if (autoAnswers.size <= MAX_REASONS) break
    autoAnswers.delete(oldest)
  }
}

// A turn's denials with the owner's answers applied: an allowed call is left out, a refused one names both.
export function withAutoAnswers(events: HeadlessEvent[]): HeadlessEvent[] {
  if (autoAnswers.size === 0) return events
  return events.flatMap((event): HeadlessEvent[] => {
    if (event.kind === "denied" || event.kind === "refused") {
      const answer = autoAnswers.get(event.toolUseId)
      if (answer === undefined) return [event]
      return answer === "allowed" ? [] : [{ ...event, by: answer, ...(event.kind === "denied" ? { auto: true } : {}) }]
    }
    if (event.kind !== "turnEnd") return [event]
    const denied = event.denied.flatMap((call) => {
      const answer = autoAnswers.get(call.toolUseId)
      if (answer === undefined) return [call]
      return answer === "allowed" ? [] : [{ ...call, by: answer, auto: true }]
    })
    return [{ ...event, denied }]
  })
}
