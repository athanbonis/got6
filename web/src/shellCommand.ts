import { isRecord } from "../../src/shared/guards.js"
import { ACCESS_TEXT, accessErrorOf, type AccessError } from "./access.js"
import { endText, MAX_SHELL_COMMAND, type ShellRun } from "../../src/shared/shellRun.js"
import type { Agent } from "../../src/shared/types.js"
import { startsWithMention } from "./derive.js"

// "!command" in the message box runs one terminal command; "@name !command" runs it in that agent's folder.

// paneId: the agent whose folder it runs in; null for the space's folder.
export type ShellAsk = { paneId: string | null; command: string } | { error: "empty" | "too_long"; paneId: string | null } | { error: "agent_gone" }

export type ShellError = "empty" | "agent_gone" | "too_long" | "bad_command" | "no_folder" | "too_many" | "not_found" | "running" | "already_sent" | "busy" | "agent_blocked" | "failed" | "network" | AccessError

const AFTER_NAME = /^[,:;]?\s*!/

function ask(paneId: string | null, rest: string): ShellAsk {
  const command = rest.replace(/^\s*!/, "").trim()
  if (command === "") return { error: "empty", paneId }
  return command.length > MAX_SHELL_COMMAND ? { error: "too_long", paneId } : { paneId, command }
}

// Null when the text is not a terminal command, so it goes on as a message.
export function parseShellText(text: string, agents: readonly Agent[]): ShellAsk | null {
  const trimmed = text.trim()
  if (trimmed.startsWith("!")) return ask(null, trimmed)
  if (!trimmed.startsWith("@")) return null
  let best: Agent | null = null
  for (const agent of agents) {
    if (startsWithMention(trimmed, agent.name) && (best === null || agent.name.length > best.name.length)) best = agent
  }
  if (best === null) return null
  const rest = trimmed.slice(best.name.length + 1)
  if (!AFTER_NAME.test(rest)) return null
  if (best.gone) return { error: "agent_gone" }
  return ask(best.paneId, rest.replace(/^[,:;]/, ""))
}

// The pane whose folder the box would run it in, null for the space's; undefined when the text is not a command.
export function shellPaneOf(ask: ShellAsk | null): string | null | undefined {
  return ask === null || !("paneId" in ask) ? undefined : ask.paneId
}

export function runStatusText(run: ShellRun): string {
  return endText(run) ?? "Running…"
}

// Live agents of the run's space it was not sent to yet; preferred: the run's own agent, else the only one.
export function sendTargets(run: ShellRun, agents: readonly Agent[]): { agents: Agent[]; preferred: string | null } {
  const live = agents.filter((agent) => !agent.gone && agent.workspaceId === run.workspaceId && !run.sentTo.includes(agent.paneId))
  const own = live.find((agent) => agent.paneId === run.paneId)
  return { agents: live, preferred: own?.paneId ?? (live.length === 1 ? live[0].paneId : null) }
}

export function shellErrorText(error: ShellError): string {
  switch (error) {
    case "empty":
      return "Type a command after !"
    case "too_long":
    case "bad_command":
      return `Use a command of at most ${MAX_SHELL_COMMAND} characters.`
    case "agent_gone":
      return "That agent's tab is closed."
    case "no_folder":
      return "No folder to run it in: this project has none, or it is gone."
    case "too_many":
      return "Three commands are running here already. Wait for one or stop it."
    case "not_found":
      return "That project or agent is gone."
    case "running":
      return "It is still running."
    case "already_sent":
      return "Already sent to that agent."
    case "busy":
      return "Got6 is busy. Try again in a moment."
    case "agent_blocked":
      return "The agent is blocked. Answer its question first."
    case "network":
      return "Could not reach Got6. Try again."
    case "signed_out":
    case "refused":
      return ACCESS_TEXT[error]
    case "failed":
      return "That did not work. Try again."
  }
}

const KNOWN: readonly ShellError[] = ["bad_command", "no_folder", "too_many", "not_found", "running", "already_sent", "busy", "agent_blocked"]

export function shellErrorFrom(status: number, body: unknown): ShellError {
  const access = accessErrorOf(status)
  if (access !== null) return access
  const code = isRecord(body) ? body.error : undefined
  const known = KNOWN.find((error) => error === code)
  if (known !== undefined) return known
  if (status === 409) return "busy"
  return status === 404 ? "not_found" : "failed"
}
