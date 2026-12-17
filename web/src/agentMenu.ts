import type { Agent } from "../../src/shared/types.js"
import { delegateMenuItems, mineMenuItems, switchMenuItems } from "./agentControls.js"
import { agentMenuItems, type AgentItemId, changeAvatarItems, changesItems, notebookItems, screenItems } from "./menuItems.js"
import type { AgentSwitches, MenuItem } from "./menuTypes.js"
import { handoverItems } from "./handover.js"

export interface AvatarActions {
  mention: (agent: Agent) => void
  end: (agent: Agent) => void
}

// The menu on a message avatar: the agent menu, minus rename (its field lives in the sidebar).
export function avatarMenuItems(agent: Agent | undefined, engineUp: boolean, switches: AgentSwitches, actions: AvatarActions): MenuItem[] {
  if (agent === undefined || agent.gone) return []
  if (agent.deskLead === true) return leadMenuItems(agent, engineUp, switches)
  const base: MenuItem[] = []
  for (const item of agentMenuItems(agent, engineUp)) {
    if (item.id === "mention") base.push({ ...item, onSelect: () => actions.mention(agent) })
    else if (item.id === "end") base.push({ ...item, onSelect: () => actions.end(agent) })
  }
  return [...base, ...agentSwitchItems(agent, engineUp, switches)]
}

// The menu on an agent's sidebar row: the agent menu with rename, then the switches. The lead gets its own four.
export function rowMenuItems(agent: Agent, engineUp: boolean, switches: AgentSwitches, actions: Record<AgentItemId, () => void>): MenuItem[] {
  if (agent.deskLead === true) return agent.gone ? [] : leadMenuItems(agent, engineUp, switches)
  return [...agentMenuItems(agent, engineUp).map((item): MenuItem => ({ ...item, onSelect: actions[item.id] })), ...agentSwitchItems(agent, engineUp, switches)]
}

// The delegate and "mine" switches, "Switch model…", "Change avatar…", Changes, the lead's Notebook and "See its screen" in an agent's menu.
export function agentSwitchItems(agent: Agent, engineUp: boolean, switches: AgentSwitches): MenuItem[] {
  return [
    ...delegateMenuItems(agent, engineUp).map((item): MenuItem => ({ ...item, onSelect: () => void switches.onDelegate(agent, !agent.delegate) })),
    ...(switches.onMine ? mineMenuItems(agent, engineUp).map((item): MenuItem => ({ ...item, onSelect: () => void switches.onMine?.(agent, agent.mine !== true) })) : []),
    ...switchMenuItems(agent, engineUp, switches.models, switches.efforts).map((item): MenuItem => ({ ...item, onSelect: () => switches.onSwitchModel(agent) })),
    ...(switches.onHandover ? handoverItems(agent, engineUp).map((item): MenuItem => ({ ...item, onSelect: () => switches.onHandover?.(agent) })) : []),
    ...changeAvatarItems(agent, engineUp).map((item): MenuItem => ({ ...item, onSelect: () => switches.onChangeAvatar(agent) })),
    ...changesItems(agent).map((item): MenuItem => ({ ...item, onSelect: () => switches.onShowChanges(agent) })),
    ...(switches.onShowNotebook ? notebookItems(agent).map((item): MenuItem => ({ ...item, onSelect: () => switches.onShowNotebook?.(agent) })) : []),
    ...screenItems(agent).map((item): MenuItem => ({ ...item, onSelect: () => switches.onShowScreen(agent) })),
  ]
}

// The lead's own menu: no Mention (you are talking to it), no End (a handover restarts it), no delegate (it hands work
// to agents) and no "See its screen" (each reply has its own).
export function leadMenuItems(agent: Agent, engineUp: boolean, switches: AgentSwitches): MenuItem[] {
  return [
    ...switchMenuItems(agent, engineUp, switches.models, switches.efforts).map((item): MenuItem => ({ ...item, onSelect: () => switches.onSwitchModel(agent) })),
    ...(switches.onHandover ? handoverItems(agent, engineUp).map((item): MenuItem => ({ ...item, onSelect: () => switches.onHandover?.(agent) })) : []),
    ...changeAvatarItems(agent, engineUp).map((item): MenuItem => ({ ...item, onSelect: () => switches.onChangeAvatar(agent) })),
    ...(switches.onShowNotebook ? notebookItems(agent).map((item): MenuItem => ({ ...item, onSelect: () => switches.onShowNotebook?.(agent) })) : []),
  ]
}
