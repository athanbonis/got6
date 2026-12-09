import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import { MAX_GROUP_NAME, type SpaceGroup } from "../../src/shared/spaceGroups.js"
import type { Space } from "../../src/shared/types.js"
import { STANDUP_BUSY_TEXT } from "./standup.js"
import type { MenuEntry } from "./menuItems.js"

export interface GroupSection {
  group: SpaceGroup
  // In the owner's order.
  spaces: Space[]
  // What the list shows: a collapsed group still shows the open space.
  shown: Space[]
  // Unread in all its spaces, shown on the header while collapsed.
  unread: number
}

export interface SidebarSections {
  ungrouped: Space[]
  groups: GroupSection[]
}

export type GroupItemId = "rename" | "emoji" | "moveUp" | "moveDown" | "delete"

export type GroupErrorCode = "bad_name" | "bad_emoji" | "name_taken" | "too_many" | "not_found" | "busy" | "standup" | "save_failed" | "network" | "signed_out" | "unknown"

const GROUP_ERRORS: Record<GroupErrorCode, string> = {
  bad_name: "Use 1 to 40 characters on one line.",
  name_taken: "A group with that name already exists.",
  bad_emoji: "Pick one emoji, or None.",
  too_many: "30 groups is the most there can be.",
  not_found: "That group or space is gone. Try again.",
  busy: "Something else is in progress. Try again in a moment.",
  standup: STANDUP_BUSY_TEXT,
  save_failed: "Got6 could not save the groups.",
  network: "Could not reach Got6. Try again.",
  signed_out: SIGNED_OUT_TEXT,
  unknown: "Something went wrong. Try again.",
}

// A count near and over the limit, so a long name is never cut without saying so.
export function groupNameCount(name: string): { text: string; over: boolean } | null {
  const length = name.trim().length
  if (length <= MAX_GROUP_NAME - 10) return null
  return { text: `${length}/${MAX_GROUP_NAME} characters`, over: length > MAX_GROUP_NAME }
}

// Groups in the owner's order; ungrouped spaces go last, under the usual "Spaces" heading.
export function sidebarSections(spaces: readonly Space[], groups: readonly SpaceGroup[], unread: ReadonlyMap<string, number>, openId: string | null): SidebarSections {
  const grouped = new Set(groups.flatMap((group) => group.spaceIds))
  return {
    ungrouped: spaces.filter((space) => !grouped.has(space.id)),
    groups: groups.map((group) => {
      const inGroup = spaces.filter((space) => group.spaceIds.includes(space.id))
      return {
        group,
        spaces: inGroup,
        shown: group.collapsed ? inGroup.filter((space) => space.id === openId) : inGroup,
        unread: inGroup.reduce((sum, space) => sum + (unread.get(space.id) ?? 0), 0),
      }
    }),
  }
}

// The order the sidebar lists spaces in, for stepping through them with the keyboard.
export function sidebarOrder(spaces: readonly Space[], groups: readonly SpaceGroup[]): Space[] {
  const sections = sidebarSections(spaces, groups, new Map(), null)
  return [...sections.groups.flatMap((section) => section.spaces), ...sections.ungrouped]
}

export function groupOf(spaceId: string, groups: readonly SpaceGroup[]): SpaceGroup | null {
  return groups.find((group) => group.spaceIds.includes(spaceId)) ?? null
}

// Spaces in the given id order; any not in it keep their place after.
export function arrangeSpaces(spaces: readonly Space[], order: readonly string[] | null): Space[] {
  if (order === null) return [...spaces]
  const rank = (space: Space): number => {
    const index = order.indexOf(space.id)
    return index === -1 ? order.length : index
  }
  return spaces.map((space, index) => ({ space, index })).sort((a, b) => rank(a.space) - rank(b.space) || a.index - b.index).map((item) => item.space)
}

export interface SidebarLayout {
  order: string[]
  groups: SpaceGroup[]
}

// What the server will show after a place, so a drop shows at once.
export function placeSpaceLocally(layout: SidebarLayout, spaceId: string, groupId: string | null, before: string | null): SidebarLayout {
  if (before === spaceId) return layout
  const rest = layout.order.filter((id) => id !== spaceId)
  const at = before === null ? rest.length : rest.indexOf(before)
  const order = at === -1 ? layout.order : [...rest.slice(0, at), spaceId, ...rest.slice(at)]
  const groups = layout.groups.map((group) => {
    const others = group.spaceIds.filter((id) => id !== spaceId)
    const spaceIds = group.id === groupId ? order.filter((id) => id === spaceId || others.includes(id)) : others
    return { ...group, spaceIds }
  })
  return { order, groups }
}

export function placeGroupLocally(groups: readonly SpaceGroup[], id: string, before: string | null): SpaceGroup[] {
  const group = groups.find((candidate) => candidate.id === id)
  if (!group || before === id) return [...groups]
  const rest = groups.filter((other) => other.id !== id)
  const at = before === null ? rest.length : rest.findIndex((other) => other.id === before)
  return at === -1 ? [...groups] : [...rest.slice(0, at), group, ...rest.slice(at)]
}

// The space a step moves it in front of (null: last); undefined when it cannot move that way.
export function spaceStepBefore(sectionIds: readonly string[], id: string, direction: "up" | "down"): string | null | undefined {
  const index = sectionIds.indexOf(id)
  if (index === -1) return undefined
  if (direction === "up") return index === 0 ? undefined : sectionIds[index - 1]
  return index === sectionIds.length - 1 ? undefined : (sectionIds[index + 2] ?? null)
}

export function groupMenuItems(index: number, count: number): MenuEntry<GroupItemId>[] {
  const items: MenuEntry<GroupItemId>[] = [
    { id: "rename", label: "Rename group", icon: "rename", danger: false },
    { id: "emoji", label: "Change emoji…", icon: "emoji", danger: false },
  ]
  if (index > 0) items.push({ id: "moveUp", label: "Move up", icon: "moveUp", danger: false })
  if (index < count - 1) items.push({ id: "moveDown", label: "Move down", icon: "moveDown", danger: false })
  items.push({ id: "delete", label: "Delete group", icon: "trash", danger: true })
  return items
}

// A pending collapse shows at once; the server's value wins once it agrees.
export function withCollapsed(groups: readonly SpaceGroup[], pending: ReadonlyMap<string, boolean>): SpaceGroup[] {
  return groups.map((group) => {
    const wanted = pending.get(group.id)
    return wanted === undefined ? group : { ...group, collapsed: wanted }
  })
}

export function settledCollapses(groups: readonly SpaceGroup[], pending: ReadonlyMap<string, boolean>): Map<string, boolean> {
  return new Map([...pending].filter(([id, wanted]) => groups.some((group) => group.id === id && group.collapsed !== wanted)))
}

export function groupErrorText(error: GroupErrorCode): string {
  return GROUP_ERRORS[error]
}

export function deleteGroupText(name: string, spaceCount: number): string {
  if (spaceCount === 0) return `Delete the group "${name}"? It has no spaces.`
  return `Delete the group "${name}"? Its ${spaceCount === 1 ? "space moves" : `${spaceCount} spaces move`} to Spaces.`
}
