import { commandParts, type AgentCommand, type Got6Action } from "../../src/shared/agentCommand.js"
import type { Agent } from "../../src/shared/types.js"
import { COMMAND_HINTS, commandHints, GOT6_PREFIX, INVITE_HINT } from "./commands.js"

// The "/word" being typed, with any "@name " before it and the agent it would go to.
export interface SlashQuery {
  agent: Agent | null
  lead: string
  word: string
}

export interface SlashEntry {
  key: string
  // The box's text once this entry is picked.
  insert: string
  label: string
  argumentHint: string | null
  description: string
  // The heading it is listed under: Got6, or the agent's kind.
  group: string
  // Where the agent's own command comes from, such as "project skill".
  tag: string | null
  // A quiet word beside it, such as "may not work here".
  note: string | null
}

export interface SlashOptions {
  // The agent's kind as the owner reads it, heading its commands.
  agentGroup: string
}

const MAX_ENTRIES = 60
const APP_GROUP = "Got6"

export function slashQuery(text: string, agents: readonly Agent[]): SlashQuery | null {
  const match = /^(@(\S+) )?(\/\S*)$/.exec(text)
  if (!match) return null
  const live = agents.filter((agent) => !agent.gone)
  const word = match[3]
  if (match[1] === undefined) return { agent: live.length === 1 ? live[0] : null, lead: "", word }
  const lower = match[2].toLowerCase()
  const agent = live.find((candidate) => candidate.name.toLowerCase() === lower)
  return agent ? { agent, lead: match[1], word } : null
}

// Got6's own commands, for a "$word" being typed; invite: whether $invite is offered.
export function got6Entries(text: string, invite: boolean): SlashEntry[] {
  if (!text.startsWith(GOT6_PREFIX) || /\s/.test(text)) return []
  const hints = invite ? [...COMMAND_HINTS, INVITE_HINT] : COMMAND_HINTS
  return commandHints(text, hints).map((hint) => ({ key: `got6:${hint.word}`, insert: `${hint.word} `, label: hint.usage, argumentHint: null, description: hint.description, group: APP_GROUP, tag: null, note: null }))
}

// The agent's commands, every one listed: names starting with the typed text, then names containing it.
export function slashEntries(query: SlashQuery, commands: readonly AgentCommand[], options: SlashOptions): SlashEntry[] {
  const needle = query.word.slice(1).toLowerCase()
  const usable = commands.filter((command) => `/${command.name}`.toLowerCase() !== query.word.toLowerCase())
  const starting = usable.filter((command) => command.name.toLowerCase().startsWith(needle))
  const containing = needle === "" ? [] : usable.filter((command) => !command.name.toLowerCase().startsWith(needle) && command.name.toLowerCase().includes(needle))
  return [...starting, ...containing].slice(0, MAX_ENTRIES).map((command) => ({
    key: `agent:${command.name}`,
    insert: `${query.lead}/${command.name} `,
    label: `/${command.name}`,
    argumentHint: command.argumentHint ?? null,
    description: command.description,
    group: options.agentGroup,
    tag: command.source,
    note: command.note ?? null,
  }))
}

// A command Got6 answers itself in the Lead box; never sent to the agent.
export interface OwnCommand {
  word: string
  description: string
}

export const LEAD_OWN_COMMANDS: readonly OwnCommand[] = [
  { word: "/artifacts", description: "List design pages" },
  { word: "/brief", description: "Ask the lead where we stand" },
]

// Whether the text is exactly one of Got6's own commands.
export function ownCommandOf(text: string, own: readonly OwnCommand[]): OwnCommand | null {
  const word = text.trim().toLowerCase()
  return own.find((command) => command.word === word) ?? null
}

// The "/" menu: Got6's own commands first under their heading, then the agent's. none: something was typed after the "/"
// and nothing fits it, which is not a command typed in full.
export function slashMenu(query: SlashQuery, commands: readonly AgentCommand[], options: SlashOptions, own: readonly OwnCommand[]): { entries: SlashEntry[]; none: boolean } {
  const needle = query.word.slice(1).toLowerCase()
  const word = query.word.toLowerCase()
  const mine = query.lead === "" ? own.filter((command) => command.word !== word) : []
  const starting = mine.filter((command) => command.word.slice(1).startsWith(needle))
  const containing = needle === "" ? [] : mine.filter((command) => !command.word.slice(1).startsWith(needle) && command.word.includes(needle))
  const got6 = [...starting, ...containing].map((command): SlashEntry => ({ key: `own:${command.word}`, insert: `${command.word} `, label: command.word, argumentHint: null, description: command.description, group: APP_GROUP, tag: null, note: null }))
  const entries = [...got6, ...slashEntries(query, commands, options)]
  const typedInFull = own.some((command) => command.word === word) || commands.some((command) => `/${command.name}`.toLowerCase() === word)
  return { entries, none: entries.length === 0 && needle !== "" && !typedInFull }
}

// Indexes of the entries that start a new group, where a heading goes.
export function groupStarts(entries: readonly SlashEntry[]): number[] {
  return entries.flatMap((entry, index) => (index === 0 || entries[index - 1].group !== entry.group ? [index] : []))
}

function listedCommand(body: string, commands: readonly AgentCommand[]): AgentCommand | null {
  const parts = commandParts(body)
  if (parts === null) return null
  const lower = parts.name.toLowerCase()
  return commands.find((command) => command.name.toLowerCase() === lower) ?? null
}

// The listed command a message starts with, when running it needs a yes first.
export function commandWarning(body: string, commands: readonly AgentCommand[]): AgentCommand | null {
  const command = listedCommand(body, commands)
  return command?.warning !== undefined ? command : null
}

// The agent's command Got6 does itself instead of sending it, with what follows the word.
export function got6Action(body: string, commands: readonly AgentCommand[]): { action: Got6Action; arg: string | null; command: AgentCommand } | null {
  const command = listedCommand(body, commands)
  if (command?.got6 === undefined) return null
  return { action: command.got6, arg: commandParts(body)?.arg ?? null, command }
}
