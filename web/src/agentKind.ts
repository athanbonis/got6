import { SUPPORTED_AGENT_TYPES, type Message } from "../../src/shared/types.js"

function latestPrompt(messages: Message[], accept: (message: Message) => boolean): Message | undefined {
  let latest: Message | undefined
  for (const message of messages) {
    if (message.kind === "prompt" && accept(message) && (!latest || message.at >= latest.at)) latest = message
  }
  return latest
}

export function defaultAgentKind(workspaceId: string, messages: Message[], supported: readonly string[] = SUPPORTED_AGENT_TYPES): string {
  const last = latestPrompt(messages, (message) => message.workspaceId === workspaceId && supported.includes(message.agentType))
  return last?.agentType ?? supported[0] ?? ""
}

// The kind as the New agent choice shows it: its label, else its id.
export function kindOptionLabel(kinds: Readonly<Record<string, string>>, kind: string): string {
  const label: unknown = kinds[kind]
  return typeof label === "string" && label !== "" ? label : kind
}

// Where the New agent dialog sends someone whose agent's program is not found.
export const INSTALL_HELP_URL = "https://github.com/athanbonis/got6/blob/main/docs/testing-other-agents.md"

export interface KindChoice {
  kind: string
  label: string
  // Its program is found, so it can start here.
  installed: boolean
  beta: boolean
}

// Every supported kind, then any other installed one; only installed ones can be picked.
export function kindChoices(kinds: Readonly<Record<string, string>>, installed: readonly string[], beta: readonly string[], supported: readonly string[] = SUPPORTED_AGENT_TYPES): KindChoice[] {
  const all = [...new Set([...supported, ...installed])]
  return all.map((kind) => ({ kind, label: kindOptionLabel(kinds, kind), installed: installed.includes(kind), beta: beta.includes(kind) }))
}
