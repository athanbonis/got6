import type { Agent, Message, ReactionEmoji } from "../../src/shared/types.js"
import type { ActionIconName } from "./actionIcons.js"

export type SpaceItemId = "rename" | "emoji" | "close" | "newAgent" | "group" | "moveUp" | "moveDown"
export type AgentItemId = "mention" | "rename" | "end"
export type MessageItemId = "reply" | "goAhead" | "gotIt" | "details" | "copy"
export interface MenuEntry<Id extends string> {
  id: Id
  label: string
  icon: ActionIconName
  danger: boolean
}
export interface MessageMenuState {
  // The newest message to or from its pane: only then is a 👍 offered.
  latest: boolean
  // The agent is live and the engine is up.
  usable: boolean
  reactions: readonly ReactionEmoji[]
  details: boolean
}
type Point = { x: number; y: number }
type Size = { width: number; height: number }

const MARGIN = 4

function entry<Id extends string>(id: Id, label: string, icon: ActionIconName, danger = false): MenuEntry<Id> {
  return { id, label, icon, danger }
}

// moves: where the project has room to move within its section. Rename and Move to group go through the lead.
export function spaceMenuItems(engineUp: boolean, moves: { up: boolean; down: boolean } = { up: false, down: false }): MenuEntry<SpaceItemId>[] {
  if (!engineUp) return []
  const items = [entry<SpaceItemId>("rename", "Rename project", "rename"), entry("group", "Move to group", "folder"), entry("emoji", "Change emoji…", "emoji"), entry("newAgent", "New agent", "newAgent")]
  if (moves.up) items.push(entry("moveUp", "Move up", "moveUp"))
  if (moves.down) items.push(entry("moveDown", "Move down", "moveDown"))
  items.push(entry("close", "Delete project", "trash", true))
  return items
}

export function agentMenuItems(agent: Agent, engineUp: boolean): MenuEntry<AgentItemId>[] {
  if (agent.gone) return []
  const items = [entry<AgentItemId>("mention", "Mention", "mention")]
  if (!engineUp) return items
  items.push(entry("rename", "Rename agent", "rename"), entry("end", "End agent", "end", true))
  return items
}

// The route checks a fresh snapshot, so it needs the engine and a live agent.
export function changeAvatarItems(agent: Agent, engineUp: boolean): MenuEntry<"avatar">[] {
  return engineUp && !agent.gone ? [entry("avatar", "Change avatar…", "avatar")] : []
}

// Read-only, so it needs only a live agent in a known git checkout, not the engine.
export function canShowChanges(agent: Agent): boolean {
  return !agent.gone && agent.folder !== undefined && agent.folder !== null
}

export function changesItems(agent: Agent): MenuEntry<"changes">[] {
  return canShowChanges(agent) ? [entry("changes", "Changes", "changes")] : []
}

// Read-only, so it needs neither the engine nor a checkout.
export function screenItems(agent: Agent): MenuEntry<"screen">[] {
  return agent.gone ? [] : [entry("screen", "See its screen", "screen")]
}

// The lead's notebook; the other agents' is in their Details and on their handover lines. Read-only.
export function notebookItems(agent: Agent): MenuEntry<"notebook">[] {
  return agent.gone || agent.deskLead !== true ? [] : [entry("notebook", "Notebook", "fileRead")]
}

// The same rules as the message's own buttons.
export function messageMenuItems(kind: Message["kind"], state: MessageMenuState): MenuEntry<MessageItemId>[] {
  if (kind === "prompt") return [entry("copy", "Copy text", "copy")]
  if (kind === "blocked") return []
  const items: MenuEntry<MessageItemId>[] = []
  if (state.usable) items.push(entry("reply", "Reply", "reply"))
  if (state.latest && state.usable && !state.reactions.includes("👍")) items.push(entry("goAhead", "Go ahead", "thumbsUp"))
  if (!state.reactions.includes("✅")) items.push(entry("gotIt", "Got it", "check"))
  if (state.details) items.push(entry("details", "Details", "details"))
  items.push(entry("copy", "Copy text", "copy"))
  return items
}

export function clampMenuPosition(at: Point, menu: Size, viewport: Size): { left: number; top: number } {
  const clamp = (value: number, size: number, room: number): number => Math.max(MARGIN, Math.min(value, room - size - MARGIN))
  return { left: clamp(at.x, menu.width, viewport.width), top: clamp(at.y, menu.height, viewport.height) }
}

export function isMenuKey(key: string, shiftKey: boolean): boolean {
  return key === "ContextMenu" || (key === "F10" && shiftKey)
}

export function wantsNativeMenu(input: { shiftKey: boolean; onLinkOrField: boolean; onSelectedText: boolean }): boolean {
  return input.shiftKey || input.onLinkOrField || input.onSelectedText
}
