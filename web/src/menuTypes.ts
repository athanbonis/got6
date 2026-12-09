import type { Agent, ModelOption } from "../../src/shared/types.js"
import type { ActionIconName } from "./actionIcons.js"
import type { SwitchResult } from "./agentControls.js"

export interface MenuItem {
  label: string
  icon: ActionIconName
  danger?: boolean
  // Shown but not chosen; hint says why.
  disabled?: boolean
  hint?: string | null
  onSelect: () => void
}

export interface AgentSwitches {
  onDelegate: (agent: Agent, on: boolean) => Promise<SwitchResult>
  // "Mine": read only to the lead; not offered without it.
  onMine?: (agent: Agent, on: boolean) => Promise<SwitchResult>
  // Each agent type's models; a switch is offered where there are some.
  models: Readonly<Record<string, readonly ModelOption[]>>
  // Each agent type's effort levels; the same switch is offered where there are some.
  efforts?: Readonly<Record<string, readonly ModelOption[]>>
  // Opens the switch dialog; it acts only on its own button.
  onSwitchModel: (agent: Agent) => void
  // Opens the avatar picker.
  onChangeAvatar: (agent: Agent) => void
  // Opens the read-only Changes panel.
  onShowChanges: (agent: Agent) => void
  // Opens the PR checks card; not offered without it.
  onShowGate?: (agent: Agent) => void
  // The agent's code-health badge text, loud only on a drop; null when not scored.
  healthOf?: (agent: Agent) => { text: string; loud: boolean } | null
  // Opens the read-only "See its screen" view; from a reply, at that reply's turn.
  onShowScreen: (agent: Pick<Agent, "paneId" | "name">, messageId?: string) => void
  // Starts "Hand over to a fresh session"; not offered without it.
  onHandover?: (agent: Agent) => void
  // Opens the agent's read-only notebook.
  onShowNotebook?: (agent: Pick<Agent, "paneId" | "name">) => void
}
