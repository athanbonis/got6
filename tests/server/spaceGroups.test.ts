import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { MAX_GROUPS } from "../../src/shared/spaceGroups.js"
import { assignSpace, createGroup, orderSpaces, placeGroup, placeSpace, deleteGroup, EMPTY_GROUPS, groupsView, moveGroup, openSpaceGroups, parseGroups, pruneMembers, relabelSpace, editGroup, type GroupsData } from "../../src/server/spaces/spaceGroups.js"

const ALPHA = { id: "w1", label: "alpha" }
const BETA = { id: "w2", label: "beta" }
const GAMMA = { id: "w3", label: "gamma" }
const BOTH = [ALPHA, BETA]

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "standup-groups-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function data(...names: string[]): GroupsData {
  return { groups: names.map((name, index) => ({ id: `g${index + 1}`, name, emoji: "", collapsed: false })), members: [], order: [] }
}

test("a group is created with a checked, unique name and the count is capped", () => {
  expect(createGroup(EMPTY_GROUPS, "g1", "  Migration ").data?.groups).toEqual([{ id: "g1", name: "Migration", emoji: "", collapsed: false }])
  expect(createGroup(data("Migration"), "g2", "migration").result).toEqual({ ok: false, error: "name_taken" })
  expect(createGroup(EMPTY_GROUPS, "g1", "two\nlines").result).toEqual({ ok: false, error: "bad_name" })
  expect(createGroup(EMPTY_GROUPS, "g1", "x".repeat(41)).result).toEqual({ ok: false, error: "bad_name" })
  expect(createGroup(EMPTY_GROUPS, "g1", "   ").result).toEqual({ ok: false, error: "bad_name" })
  const full = data(...Array.from({ length: MAX_GROUPS }, (_, i) => `G${i}`))
  expect(createGroup(full, "gx", "One more").result).toEqual({ ok: false, error: "too_many" })
})

test("rename keeps the group's own name allowed and refuses another's", () => {
  expect(editGroup(data("A", "B"), "g1", { name: "a" }).data?.groups[0].name).toBe("a")
  expect(editGroup(data("A", "B"), "g1", { name: "b" }).result).toEqual({ ok: false, error: "name_taken" })
  expect(editGroup(data("A"), "g9", { name: "C" }).result).toEqual({ ok: false, error: "not_found" })
})

test("a group gets an emoji when created or edited, and a bad one is refused", () => {
  expect(createGroup(EMPTY_GROUPS, "g1", "Ship", " 🚀 ").data?.groups[0].emoji).toBe("🚀")
  expect(createGroup(EMPTY_GROUPS, "g1", "Ship", "rocket").result).toEqual({ ok: false, error: "bad_emoji" })
  const both = editGroup(data("A"), "g1", { name: "B", emoji: "🐛" }).data?.groups[0]
  expect(both).toEqual({ id: "g1", name: "B", emoji: "🐛", collapsed: false })
  const withEmoji = editGroup(data("A"), "g1", { emoji: "🐛" }).data ?? EMPTY_GROUPS
  expect(editGroup(withEmoji, "g1", { name: "C" }).data?.groups[0].emoji).toBe("🐛")
  expect(editGroup(withEmoji, "g1", { emoji: "" }).data?.groups[0].emoji).toBe("")
  expect(editGroup(withEmoji, "g1", { emoji: "🐛" }).data).toBeNull()
  expect(editGroup(data("A"), "g1", { name: "B", emoji: "🐛🐛" })).toEqual({ data: null, result: { ok: false, error: "bad_emoji" } })
})

test("move up and down swaps neighbours and stays put at the ends", () => {
  expect(moveGroup(data("A", "B", "C"), "g3", -1).data?.groups.map((group) => group.name)).toEqual(["A", "C", "B"])
  expect(moveGroup(data("A", "B", "C"), "g1", 1).data?.groups.map((group) => group.name)).toEqual(["B", "A", "C"])
  expect(moveGroup(data("A", "B"), "g1", -1)).toEqual({ data: null, result: { ok: true } })
  expect(moveGroup(data("A", "B"), "g2", 1)).toEqual({ data: null, result: { ok: true } })
})

test("a space is in one group at most; deleting a group ungroups its spaces", () => {
  let current = assignSpace(data("A", "B"), ALPHA, "g1", BOTH).data ?? EMPTY_GROUPS
  current = assignSpace(current, ALPHA, "g2", BOTH).data ?? EMPTY_GROUPS
  current = assignSpace(current, BETA, "g1", BOTH).data ?? EMPTY_GROUPS
  expect(groupsView(current, [ALPHA, BETA]).map((group) => group.spaceIds)).toEqual([["w2"], ["w1"]])
  expect(assignSpace(current, ALPHA, "g9", BOTH).result).toEqual({ ok: false, error: "not_found" })
  const ungrouped = assignSpace(current, ALPHA, null, BOTH).data ?? EMPTY_GROUPS
  expect(groupsView(ungrouped, [ALPHA, BETA]).map((group) => group.spaceIds)).toEqual([["w2"], []])
  const deleted = deleteGroup(current, "g1").data ?? EMPTY_GROUPS
  expect(deleted.members).toEqual([{ workspaceId: "w1", label: "alpha", groupId: "g2" }])
})

test("membership follows a rename and ends for a reused id or a closed space", () => {
  const current = assignSpace(data("A"), ALPHA, "g1", [ALPHA]).data ?? EMPTY_GROUPS
  expect(groupsView(current, [{ id: "w1", label: "other" }])[0].spaceIds).toEqual([])
  const renamed = relabelSpace(current, ALPHA, "alpha two") ?? EMPTY_GROUPS
  expect(groupsView(renamed, [{ id: "w1", label: "alpha two" }])[0].spaceIds).toEqual(["w1"])
  expect(relabelSpace(current, BETA, "x")).toBeNull()
  expect(pruneMembers(current, [ALPHA])).toBeNull()
  expect(pruneMembers(current, [BETA])?.members).toEqual([])
})

test("a hand-edited file keeps what still passes the checks", () => {
  const raw = JSON.stringify({
    groups: [{ id: "g1", name: "A", collapsed: true }, { id: "g1", name: "dup", collapsed: false }, { id: "g2", name: "bad\nname", collapsed: false }, { id: "g3", name: "a", collapsed: false }, { id: "g4", name: "B", emoji: "🚀", collapsed: false }, { id: "g5", name: "C", emoji: "no", collapsed: false }, "junk"],
    members: [{ workspaceId: "w1", label: "alpha", groupId: "g1" }, { workspaceId: "w2", label: "beta", groupId: "gone" }, { workspaceId: "w1", label: "alpha", groupId: "g1" }],
  })
  expect(parseGroups(raw)).toEqual({
    groups: [{ id: "g1", name: "A", emoji: "", collapsed: true }, { id: "g4", name: "B", emoji: "🚀", collapsed: false }, { id: "g5", name: "C", emoji: "", collapsed: false }],
    members: [{ workspaceId: "w1", label: "alpha", groupId: "g1" }],
    order: [],
  })
  expect(parseGroups("not json")).toEqual(EMPTY_GROUPS)
  expect(parseGroups(null)).toEqual(EMPTY_GROUPS)
})

test("groups, order, collapsed state and members survive a restart", async () => {
  let n = 0
  const groups = await openSpaceGroups(dir, () => `id${++n}`)
  expect(await groups.create("Reviews", "👀")).toEqual({ ok: true, id: "id1" })
  await groups.create("Migration")
  await groups.move("id2", -1)
  await groups.collapse("id1", true)
  await groups.assign(ALPHA, "id1", BOTH)
  await groups.place(BETA, null, "w1", BOTH)
  const again = await openSpaceGroups(dir)
  expect(again.view([ALPHA, BETA])).toEqual([
    { id: "id2", name: "Migration", emoji: "", collapsed: false, spaceIds: [] },
    { id: "id1", name: "Reviews", emoji: "👀", collapsed: true, spaceIds: ["w1"] },
  ])
  expect(JSON.parse(await readFile(path.join(dir, "groups.json"), "utf8")).members).toHaveLength(1)
  expect(again.order([ALPHA, BETA]).map((space) => space.id)).toEqual(["w2", "w1"])
})

test("a failed write leaves the groups as they were", async () => {
  const groups = await openSpaceGroups(dir, () => "id1")
  await writeFile(path.join(dir, "groups.json.tmp"), "")
  await rm(dir, { recursive: true, force: true })
  await expect(groups.create("Reviews")).rejects.toThrow()
  expect(groups.view([])).toEqual([])
})

const ids = (spaces: readonly { id: string }[]): string[] => spaces.map((space) => space.id)

test("a space is placed in a section before another space or last, and keeps that order", () => {
  const three = [ALPHA, BETA, GAMMA]
  const first = placeSpace(data("A"), GAMMA, null, "w1", three).data ?? EMPTY_GROUPS
  expect(ids(orderSpaces(first, three))).toEqual(["w3", "w1", "w2"])
  const grouped = placeSpace(first, ALPHA, "g1", null, three).data ?? EMPTY_GROUPS
  expect(ids(orderSpaces(grouped, three))).toEqual(["w3", "w2", "w1"])
  expect(groupsView(grouped, three)[0].spaceIds).toEqual(["w1"])
  const back = placeSpace(grouped, ALPHA, null, "w2", three).data ?? EMPTY_GROUPS
  expect(groupsView(back, three)[0].spaceIds).toEqual([])
  expect(ids(orderSpaces(back, three))).toEqual(["w3", "w1", "w2"])
  expect(placeSpace(first, ALPHA, "g9", null, three).result).toEqual({ ok: false, error: "not_found" })
  expect(placeSpace(first, ALPHA, null, "w9", three).result).toEqual({ ok: false, error: "not_found" })
  expect(placeSpace(first, ALPHA, null, "w1", three)).toEqual({ data: null, result: { ok: true } })
})

test("a new space goes last; the order follows a rename and drops closed spaces", () => {
  const placed = placeSpace(data("A"), BETA, null, "w1", BOTH).data ?? EMPTY_GROUPS
  expect(ids(orderSpaces(placed, [ALPHA, GAMMA, BETA]))).toEqual(["w2", "w1", "w3"])
  const renamed = relabelSpace(placed, BETA, "beta two") ?? EMPTY_GROUPS
  expect(ids(orderSpaces(renamed, [ALPHA, { id: "w2", label: "beta two" }]))).toEqual(["w2", "w1"])
  // A reused id under another label is a new space.
  expect(ids(orderSpaces(placed, [ALPHA, { id: "w2", label: "other" }]))).toEqual(["w1", "w2"])
  expect(pruneMembers(placed, [ALPHA])?.order).toEqual([{ workspaceId: "w1", label: "alpha" }])
  expect(pruneMembers(placed, BOTH)).toBeNull()
})

test("moving a space to another group puts it last there; to its own group changes nothing", () => {
  const three = [ALPHA, BETA, GAMMA]
  let current = assignSpace(data("A"), BETA, "g1", three).data ?? EMPTY_GROUPS
  current = assignSpace(current, ALPHA, "g1", three).data ?? EMPTY_GROUPS
  expect(groupsView(current, three)[0].spaceIds).toEqual(["w2", "w1"])
  expect(assignSpace(current, BETA, "g1", three)).toEqual({ data: null, result: { ok: true } })
})

test("a group is placed before another or last", () => {
  const names = (change: ReturnType<typeof placeGroup>) => change.data?.groups.map((group) => group.name)
  expect(names(placeGroup(data("A", "B", "C"), "g3", "g1"))).toEqual(["C", "A", "B"])
  expect(names(placeGroup(data("A", "B", "C"), "g1", null))).toEqual(["B", "C", "A"])
  expect(placeGroup(data("A", "B"), "g1", "g2")).toEqual({ data: null, result: { ok: true } })
  expect(placeGroup(data("A", "B"), "g1", "g1")).toEqual({ data: null, result: { ok: true } })
  expect(placeGroup(data("A"), "g1", "g9").result).toEqual({ ok: false, error: "not_found" })
  expect(placeGroup(data("A"), "g9", null).result).toEqual({ ok: false, error: "not_found" })
})

test("an old file without an order still loads, and a bad order is cleaned", () => {
  expect(parseGroups(JSON.stringify({ groups: [], members: [] }))).toEqual(EMPTY_GROUPS)
  const raw = JSON.stringify({ groups: [], members: [], order: [{ workspaceId: "w1", label: "a" }, { workspaceId: "w1", label: "b" }, { workspaceId: 5 }, "x"] })
  expect(parseGroups(raw).order).toEqual([{ workspaceId: "w1", label: "a" }])
})
