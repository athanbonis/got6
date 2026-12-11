import { randomUUID } from "node:crypto"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { checkEmoji, type EmojiCheck } from "../../shared/emoji.js"
import { isRecord } from "../../shared/guards.js"
import { checkGroupName, MAX_GROUPS, type GroupNameCheck, type SpaceGroup } from "../../shared/spaceGroups.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import type { EngineSpace } from "../engine/engine.js"

type Group = Omit<SpaceGroup, "spaceIds">
// A member counts only while the label still matches, like the space homes.
type Member = { workspaceId: string; label: string; groupId: string }
type Ranked = { workspaceId: string; label: string }

export interface GroupsData {
  groups: Group[]
  members: Member[]
  // Sidebar order of spaces; spaces not listed come after, in the engine's order.
  order: Ranked[]
}

export type GroupError = "not_found" | "bad_name" | "name_taken" | "too_many" | "bad_emoji"
// Fields left out stay as they are.
export type GroupEdit = { name?: unknown; emoji?: unknown }
export type GroupResult<T = object> = ({ ok: true } & T) | { ok: false; error: GroupError }
type Change<T> = { data: GroupsData | null; result: GroupResult<T> }

export const MAX_GROUP_MEMBERS = 500
const GROUPS_FILE = "groups.json"
export const EMPTY_GROUPS: GroupsData = { groups: [], members: [], order: [] }

function sameLabel(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function isMemberOf(member: Ranked, space: EngineSpace): boolean {
  return member.workspaceId === space.id && sameLabel(member.label, space.label)
}

function parseOrder(raw: unknown): Ranked[] {
  if (!Array.isArray(raw)) return []
  const order: Ranked[] = []
  for (const value of raw) {
    if (!isRecord(value) || typeof value.workspaceId !== "string" || typeof value.label !== "string") continue
    if (!order.some((entry) => entry.workspaceId === value.workspaceId)) order.push({ workspaceId: value.workspaceId, label: value.label })
  }
  return order.slice(0, MAX_GROUP_MEMBERS)
}

export function parseGroups(raw: string | null): GroupsData {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw ?? "")
  } catch {
    return EMPTY_GROUPS
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.groups) || !Array.isArray(parsed.members)) return EMPTY_GROUPS
  const groups: Group[] = []
  for (const value of parsed.groups) {
    if (!isRecord(value) || typeof value.id !== "string" || typeof value.collapsed !== "boolean") continue
    if (groups.some((group) => group.id === value.id)) continue
    const name = checkGroupName(value.name, groups.map((group) => group.name))
    // Older files have no emoji; a bad one is dropped, not the group.
    const emoji = checkEmoji(value.emoji ?? "")
    if (name.ok) groups.push({ id: value.id, name: name.name, emoji: emoji.ok ? emoji.emoji : "", collapsed: value.collapsed })
  }
  const kept = groups.slice(0, MAX_GROUPS)
  const members = parsed.members.flatMap((value): Member[] =>
    isRecord(value) && typeof value.workspaceId === "string" && typeof value.label === "string" && typeof value.groupId === "string" && kept.some((group) => group.id === value.groupId)
      ? [{ workspaceId: value.workspaceId, label: value.label, groupId: value.groupId }]
      : [],
  )
  // One group per space: the last entry wins.
  const unique = members.filter((member, index) => !members.slice(index + 1).some((later) => later.workspaceId === member.workspaceId))
  return { groups: kept, members: unique.slice(-MAX_GROUP_MEMBERS), order: parseOrder(parsed.order) }
}

// Open spaces in the owner's order; new ones go last.
export function orderSpaces<T extends EngineSpace>(data: GroupsData, spaces: readonly T[]): T[] {
  const rank = (space: T): number => {
    const index = data.order.findIndex((entry) => isMemberOf(entry, space))
    return index === -1 ? data.order.length : index
  }
  return spaces
    .map((space, index) => ({ space, index, rank: rank(space) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((item) => item.space)
}

function groupIdOf(data: GroupsData, space: EngineSpace): string | null {
  return data.members.find((member) => isMemberOf(member, space))?.groupId ?? null
}

// The groups in order, each with the open spaces in it, in the owner's order.
export function groupsView(data: GroupsData, spaces: readonly EngineSpace[]): SpaceGroup[] {
  const ordered = orderSpaces(data, spaces)
  return data.groups.map((group) => ({
    ...group,
    spaceIds: ordered.filter((space) => data.members.some((member) => member.groupId === group.id && isMemberOf(member, space))).map((space) => space.id),
  }))
}

function findGroup<T>(data: GroupsData, id: string, change: (group: Group) => Change<T>): Change<T> {
  const group = data.groups.find((candidate) => candidate.id === id)
  return group ? change(group) : { data: null, result: { ok: false, error: "not_found" } }
}

function replaceGroup(data: GroupsData, next: Group): GroupsData {
  return { ...data, groups: data.groups.map((group) => (group.id === next.id ? next : group)) }
}

export function createGroup(data: GroupsData, id: string, rawName: unknown, rawEmoji: unknown = ""): Change<{ id: string }> {
  if (data.groups.length >= MAX_GROUPS) return { data: null, result: { ok: false, error: "too_many" } }
  const checked = checkGroupName(rawName, data.groups.map((group) => group.name))
  if (!checked.ok) return { data: null, result: checked }
  const emoji = checkEmoji(rawEmoji)
  if (!emoji.ok) return { data: null, result: emoji }
  return { data: { ...data, groups: [...data.groups, { id, name: checked.name, emoji: emoji.emoji, collapsed: false }] }, result: { ok: true, id } }
}

// Renames it, changes its emoji, or both.
export function editGroup(data: GroupsData, id: string, edit: GroupEdit): Change<object> {
  return findGroup<object>(data, id, (group) => {
    const name: GroupNameCheck = edit.name === undefined ? { ok: true, name: group.name } : checkGroupName(edit.name, data.groups.filter((other) => other.id !== id).map((other) => other.name))
    if (!name.ok) return { data: null, result: name }
    const emoji: EmojiCheck = edit.emoji === undefined ? { ok: true, emoji: group.emoji } : checkEmoji(edit.emoji)
    if (!emoji.ok) return { data: null, result: emoji }
    const same = name.name === group.name && emoji.emoji === group.emoji
    return { data: same ? null : replaceGroup(data, { ...group, name: name.name, emoji: emoji.emoji }), result: { ok: true } }
  })
}

export function collapseGroup(data: GroupsData, id: string, collapsed: boolean): Change<object> {
  return findGroup<object>(data, id, (group) => ({ data: group.collapsed === collapsed ? null : replaceGroup(data, { ...group, collapsed }), result: { ok: true } }))
}

// Puts the group before another, or last when before is null.
export function placeGroup(data: GroupsData, id: string, before: string | null): Change<object> {
  return findGroup<object>(data, id, (group) => {
    if (before === id) return { data: null, result: { ok: true } }
    const rest = data.groups.filter((other) => other.id !== id)
    const at = before === null ? rest.length : rest.findIndex((other) => other.id === before)
    if (at === -1) return { data: null, result: { ok: false, error: "not_found" } }
    const groups = [...rest.slice(0, at), group, ...rest.slice(at)]
    return { data: groups.every((other, index) => other === data.groups[index]) ? null : { ...data, groups }, result: { ok: true } }
  })
}

// step -1 moves it up one place, 1 down; at either end it stays.
export function moveGroup(data: GroupsData, id: string, step: -1 | 1): Change<object> {
  return findGroup<object>(data, id, (group) => {
    const from = data.groups.indexOf(group)
    const to = from + step
    if (to < 0 || to >= data.groups.length) return { data: null, result: { ok: true } }
    const groups = [...data.groups]
    groups.splice(from, 1)
    groups.splice(to, 0, group)
    return { data: { ...data, groups }, result: { ok: true } }
  })
}

// Its spaces go back to ungrouped.
export function deleteGroup(data: GroupsData, id: string): Change<object> {
  return findGroup<object>(data, id, () => ({
    data: { ...data, groups: data.groups.filter((group) => group.id !== id), members: data.members.filter((member) => member.groupId !== id) },
    result: { ok: true },
  }))
}

// Puts the space in a section (groupId null is ungrouped), before another open space or last when before is null.
export function placeSpace(data: GroupsData, space: EngineSpace, groupId: string | null, before: string | null, spaces: readonly EngineSpace[]): Change<object> {
  if (groupId !== null && !data.groups.some((group) => group.id === groupId)) return { data: null, result: { ok: false, error: "not_found" } }
  if (before === space.id) return { data: null, result: { ok: true } }
  const rest = orderSpaces(data, spaces).filter((other) => other.id !== space.id)
  const at = before === null ? rest.length : rest.findIndex((other) => other.id === before)
  if (at === -1) return { data: null, result: { ok: false, error: "not_found" } }
  const ordered = [...rest.slice(0, at), space, ...rest.slice(at)]
  const others = data.members.filter((member) => member.workspaceId !== space.id)
  const members = groupId === null ? others : [...others, { workspaceId: space.id, label: space.label, groupId }].slice(-MAX_GROUP_MEMBERS)
  const order = ordered.slice(0, MAX_GROUP_MEMBERS).map((other) => ({ workspaceId: other.id, label: other.label }))
  return { data: { ...data, members, order }, result: { ok: true } }
}

// A space that changes group goes last in it; one already there stays put.
export function assignSpace(data: GroupsData, space: EngineSpace, groupId: string | null, spaces: readonly EngineSpace[]): Change<object> {
  if (groupId !== null && !data.groups.some((group) => group.id === groupId)) return { data: null, result: { ok: false, error: "not_found" } }
  if (groupIdOf(data, space) === groupId) return { data: null, result: { ok: true } }
  return placeSpace(data, space, groupId, null, spaces)
}

// space.label is the old label.
export function relabelSpace(data: GroupsData, space: EngineSpace, label: string): GroupsData | null {
  if (![...data.members, ...data.order].some((entry) => isMemberOf(entry, space))) return null
  const relabel = <T extends Ranked>(entry: T): T => (isMemberOf(entry, space) ? { ...entry, label } : entry)
  return { ...data, members: data.members.map(relabel), order: data.order.map(relabel) }
}

// Drops members and order entries whose space is no longer open under that label.
export function pruneMembers(data: GroupsData, spaces: readonly EngineSpace[]): GroupsData | null {
  const open = (entry: Ranked): boolean => spaces.some((space) => isMemberOf(entry, space))
  const members = data.members.filter(open)
  const order = data.order.filter(open)
  return members.length === data.members.length && order.length === data.order.length ? null : { ...data, members, order }
}

export interface SpaceGroups {
  view(spaces: readonly EngineSpace[]): SpaceGroup[]
  order<T extends EngineSpace>(spaces: readonly T[]): T[]
  create(name: unknown, emoji?: unknown): Promise<GroupResult<{ id: string }>>
  edit(id: string, edit: GroupEdit): Promise<GroupResult>
  collapse(id: string, collapsed: boolean): Promise<GroupResult>
  move(id: string, step: -1 | 1): Promise<GroupResult>
  placeGroup(id: string, before: string | null): Promise<GroupResult>
  remove(id: string): Promise<GroupResult>
  assign(space: EngineSpace, groupId: string | null, spaces: readonly EngineSpace[]): Promise<GroupResult>
  place(space: EngineSpace, groupId: string | null, before: string | null, spaces: readonly EngineSpace[]): Promise<GroupResult>
  relabel(space: EngineSpace, label: string): Promise<void>
  prune(spaces: readonly EngineSpace[]): Promise<void>
}

function createGroups(initial: GroupsData, save: (data: GroupsData) => Promise<void>, newId: () => string): SpaceGroups {
  let data = initial
  let queue: Promise<unknown> = Promise.resolve()
  const update = <T>(change: (current: GroupsData) => Change<T>): Promise<GroupResult<T>> => {
    const write = async (): Promise<GroupResult<T>> => {
      const next = change(data)
      if (next.data !== null) {
        await save(next.data)
        data = next.data
      }
      return next.result
    }
    const result = queue.then(write)
    queue = result.catch(() => undefined)
    return result
  }
  const quietly = async (change: (current: GroupsData) => GroupsData | null): Promise<void> => {
    await update((current) => ({ data: change(current), result: { ok: true } }))
  }
  return {
    view: (spaces) => groupsView(data, spaces),
    order: (spaces) => orderSpaces(data, spaces),
    create: (name, emoji) => update((current) => createGroup(current, newId(), name, emoji)),
    edit: (id, edit) => update((current) => editGroup(current, id, edit)),
    collapse: (id, collapsed) => update((current) => collapseGroup(current, id, collapsed)),
    move: (id, step) => update((current) => moveGroup(current, id, step)),
    placeGroup: (id, before) => update((current) => placeGroup(current, id, before)),
    remove: (id) => update((current) => deleteGroup(current, id)),
    assign: (space, groupId, spaces) => update((current) => assignSpace(current, space, groupId, spaces)),
    place: (space, groupId, before, spaces) => update((current) => placeSpace(current, space, groupId, before, spaces)),
    relabel: (space, label) => quietly((current) => relabelSpace(current, space, label)),
    prune: (spaces) => quietly((current) => pruneMembers(current, spaces)),
  }
}

export function createMemorySpaceGroups(newId: () => string = randomUUID): SpaceGroups {
  return createGroups(EMPTY_GROUPS, async () => undefined, newId)
}

export async function openSpaceGroups(dir: string, newId: () => string = randomUUID): Promise<SpaceGroups> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, GROUPS_FILE)
  return createGroups(parseGroups(await readOptional(file)), (data) => writeAtomically(file, JSON.stringify(data)), newId)
}
