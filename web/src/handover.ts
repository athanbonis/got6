import { isRecord } from "../../src/shared/guards.js"
import type { Agent, AgentHandover } from "../../src/shared/types.js"
import { modelErrorFrom, type ModelError } from "./agentControls.js"
import type { MenuEntry } from "./menuItems.js"

export const HANDOVER_LABEL = "Hand over to a fresh session"
export const AUTO_HANDOVER_LABEL = "Hand over at 85% context"
export const AUTO_HANDOVER_NOTE = "Between turns, an agent that is 85% full writes its notebook and carries on in a fresh session. Once per session."

// Needs the engine and a live agent that is not already handing over.
export function handoverItems(agent: Agent, engineUp: boolean): MenuEntry<"handover">[] {
  return engineUp && !agent.gone && agent.handover === undefined ? [{ id: "handover", label: HANDOVER_LABEL, icon: "messages", danger: false }] : []
}

export type HandoverError = ModelError | "already" | "not_waiting"

export function handoverErrorFrom(status: number, body: unknown): HandoverError {
  const code = isRecord(body) ? body.error : undefined
  if (code === "already") return "already"
  if (code === "not_waiting") return "not_waiting"
  return modelErrorFrom(status, body)
}

export function handoverErrorText(name: string, error: HandoverError): string {
  if (error === "busy") return `${name} is working. Hand over when it's idle.`
  if (error === "already") return `${name} is already handing over.`
  if (error === "not_waiting") return `${name}'s handover is no longer waiting for you.`
  if (error === "unsupported") return "This agent type cannot start fresh here."
  if (error === "changed") return "That agent changed. Check the list and try again."
  if (error === "not_found") return "That agent has ended."
  if (error === "network") return "Could not reach Got6. Try again."
  if (error === "app_busy" || error === "standup") return "Something else is in progress. Try again in a moment."
  return "Got6 could not start the handover. Try again."
}

export function handoverStartedText(name: string): string {
  return `Asked ${name} for its notebook. The fresh session starts when it replies.`
}

// The owner's choice after a late or empty notebook.
export function handoverChoiceText(name: string, handover: AgentHandover): string {
  const what = handover.reason === "empty" ? `${name} replied with an empty notebook.` : `${name} did not reply with its notebook in time.`
  return `${what} Hand over with the notebook as it is, or cancel?`
}
