import type { Agent, Space } from "../../src/shared/types.js"

export type Command =
  | { kind: "none" }
  | { kind: "new"; name: string | null }
  | { kind: "end"; target: string | null }
  | { kind: "rename"; name: string | null }
  | { kind: "close" }
  | { kind: "standup"; text: string | null }
export type EndTarget = { agent: Agent } | { error: "say_who" } | { error: "unknown"; name: string }
export type RenameTarget = { kind: "space"; name: string } | { kind: "agent"; agent: Agent; name: string } | { kind: "agent_needs_name"; agent: Agent }
export interface CommandHint {
  word: string
  usage: string
  description: string
}

// Got6's own commands start with "$"; "/" is the agent's. The old "/" forms still work for one release.
export const GOT6_PREFIX = "$"

// Only these exact words, then the end or a space; any other text goes to the agent.
const COMMAND = /^[$/](new|end|rename|close|standup)(?:$| ([^\n\t]*)$)/
const OLD_FORM = /^\/(new|end|rename|close|standup|invite)(?:$|[ \t])/

export const COMMAND_HINTS: readonly CommandHint[] = [
  { word: "$new", usage: "$new [name]", description: "Start an agent here" },
  { word: "$end", usage: "$end [@name]", description: "End an agent" },
  { word: "$rename", usage: "$rename [@agent] <new name>", description: "Rename this space, or the agent named first with @" },
  { word: "$close", usage: "$close", description: "Close this space" },
  { word: "$standup", usage: "$standup [question]", description: "Ask every idle agent here for a status" },
]

// People; parsed by parseInviteCommand.
export const INVITE_HINT: CommandHint = { word: "$invite", usage: "$invite @name <task>", description: "Invite a person to this space for a job" }

// For an old "/" form of Got6's own command: its new "$" form.
export function oldCommandNote(text: string): string | null {
  const word = OLD_FORM.exec(text)?.[1]
  if (word === undefined) return null
  return `/${word} is now ${GOT6_PREFIX}${word}.`
}

// "$status" or "/status", the whole text: asks the lead where we stand. Only a box that is given a handler (Lead's) acts on it.
export function parseStatusCommand(text: string): boolean {
  return /^[$/]status\s*$/.test(text)
}

// "/brief", the whole text: the same ask as the Where we stand button. With anything after it, it is plain text for the lead.
export function parseBriefCommand(text: string): boolean {
  return /^\/brief\s*$/i.test(text)
}

// Runs the ask; true only when it was sent (not on a failure, nor while one was already going).
export async function briefDispatch(ask: () => Promise<{ ok: boolean } | null>): Promise<boolean> {
  try {
    return (await ask())?.ok === true
  } catch {
    return false
  }
}

export function parseCommand(text: string): Command {
  const match = COMMAND.exec(text)
  if (!match) return { kind: "none" }
  const rest = (match[2] ?? "").trim()
  const arg = rest === "" ? null : rest
  switch (match[1]) {
    case "new":
      return { kind: "new", name: arg }
    case "rename":
      return { kind: "rename", name: arg }
    case "close":
      // Only the bare word: "$close now" is text for an agent.
      return arg === null ? { kind: "close" } : { kind: "none" }
    case "standup":
      return { kind: "standup", text: arg }
    default:
      return { kind: "end", target: arg }
  }
}

export function resolveEndTarget(target: string | null, members: Agent[]): EndTarget {
  const live = members.filter((agent) => !agent.gone)
  if (target === null) return live.length === 1 ? { agent: live[0] } : { error: "say_who" }
  const name = target.replace(/^@/, "")
  if (name === "") return { error: "say_who" }
  const lower = name.toLowerCase()
  const agent = live.find((candidate) => candidate.name.toLowerCase() === lower)
  return agent ? { agent } : { error: "unknown", name }
}

// "@name" first means an agent only when a live agent here has that name; otherwise it is all the space's new name.
export function resolveRenameTarget(arg: string, members: Agent[]): RenameTarget {
  const match = /^@(\S+)(?:\s+(.*))?$/.exec(arg.trim())
  const lower = match?.[1].toLowerCase()
  const agent = members.find((candidate) => !candidate.gone && candidate.name.toLowerCase() === lower)
  if (!match || !agent) return { kind: "space", name: arg }
  const name = (match[2] ?? "").trim()
  return name === "" ? { kind: "agent_needs_name", agent } : { kind: "agent", agent, name }
}

// Shown while the text could still become a command, hidden once it is one, so Enter runs it.
export function commandHints(text: string, hints: readonly CommandHint[] = COMMAND_HINTS): CommandHint[] {
  if (!text.startsWith(GOT6_PREFIX)) return []
  return hints.filter((hint) => hint.word !== text && hint.word.startsWith(text))
}

export function startsInLabel(space: Space): string | null {
  if (space.homeFolder === null) return null
  return space.homeLabel ?? space.homeFolder
}

export type HintKeyAction = "next" | "previous" | "complete" | "close"

export function hintKeyAction(key: string, shiftKey: boolean): HintKeyAction | null {
  if (key === "ArrowDown") return "next"
  if (key === "ArrowUp") return "previous"
  if (key === "Tab" || (key === "Enter" && !shiftKey)) return "complete"
  return key === "Escape" ? "close" : null
}
