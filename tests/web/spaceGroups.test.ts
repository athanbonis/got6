import { expect, test } from "vitest"
import type { SpaceGroup } from "../../src/shared/spaceGroups.js"
import type { Space } from "../../src/shared/types.js"
import { groupErrorFrom } from "../../web/src/groupApi.js"
import {
  arrangeSpaces,
  deleteGroupText,
  groupMenuItems,
  groupNameCount,
  groupOf,
  placeGroupLocally,
  placeSpaceLocally,
  settledCollapses,
  sidebarOrder,
  sidebarSections,
  spaceStepBefore,
  withCollapsed,
} from "../../web/src/spaceGroups.js"

function space(id: string): Space {
  return { id, label: id, homeFolder: null, homeLabel: null, topic: "", links: [] }
}

function group(id: string, spaceIds: string[], collapsed = false): SpaceGroup {
  return { id, name: id.toUpperCase(), emoji: "", collapsed, spaceIds }
}

const SPACES = ["a", "b", "c", "d"].map(space)

test("groups keep their order and their order inside; ungrouped projects come last", () => {
  const sections = sidebarSections(SPACES, [group("g2", ["d", "b"]), group("g1", ["c"])], new Map(), null)
  expect(sections.ungrouped.map((s) => s.id)).toEqual(["a"])
  expect(sections.groups.map((section) => [section.group.id, section.spaces.map((s) => s.id)])).toEqual([["g2", ["b", "d"]], ["g1", ["c"]]])
  expect(sidebarOrder(SPACES, [group("g2", ["d", "b"]), group("g1", ["c"])]).map((s) => s.id)).toEqual(["b", "d", "c", "a"])
})

test("a collapsed group sums its unread and still shows the open project", () => {
  const unread = new Map([["b", 2], ["d", 3], ["a", 9]])
  const [collapsed] = sidebarSections(SPACES, [group("g", ["b", "d"], true)], unread, "d").groups
  expect(collapsed.unread).toBe(5)
  expect(collapsed.shown.map((s) => s.id)).toEqual(["d"])
  expect(sidebarSections(SPACES, [group("g", ["b", "d"], true)], unread, "a").groups[0].shown).toEqual([])
  expect(sidebarSections(SPACES, [group("g", ["b", "d"])], unread, null).groups[0].shown.map((s) => s.id)).toEqual(["b", "d"])
})

test("the group menu offers moves only where there is room", () => {
  const ids = (index: number, count: number) => groupMenuItems(index, count).map((item) => item.id)
  expect(ids(0, 1)).toEqual(["rename", "emoji", "delete"])
  expect(ids(0, 3)).toEqual(["rename", "emoji", "moveDown", "delete"])
  expect(ids(1, 3)).toEqual(["rename", "emoji", "moveUp", "moveDown", "delete"])
  expect(ids(2, 3)).toEqual(["rename", "emoji", "moveUp", "delete"])
  expect(groupMenuItems(0, 1).find((item) => item.id === "emoji")?.label).toBe("Change emoji…")
  expect(groupMenuItems(0, 1).find((item) => item.id === "delete")?.danger).toBe(true)
})

test("a pending collapse shows at once and is dropped once the server agrees", () => {
  const groups = [group("g1", []), group("g2", [], true)]
  const pending = new Map([["g1", true]])
  expect(withCollapsed(groups, pending).map((g) => g.collapsed)).toEqual([true, true])
  expect(settledCollapses(groups, pending).size).toBe(1)
  expect(settledCollapses([group("g1", [], true)], pending).size).toBe(0)
  expect(settledCollapses([], pending).size).toBe(0)
})

test("a project's group, the delete text and server errors", () => {
  expect(groupOf("b", [group("g1", ["a"]), group("g2", ["b"])])?.id).toBe("g2")
  expect(groupOf("z", [group("g1", ["a"])])).toBeNull()
  expect(deleteGroupText("Reviews", 0)).toContain("no spaces")
  expect(deleteGroupText("Reviews", 1)).toContain("Its project moves to Projects")
  expect(deleteGroupText("Reviews", 3)).toContain("Its 3 projects move to Projects")
  expect(groupErrorFrom(409, { error: "too_many" })).toBe("too_many")
  expect(groupErrorFrom(409, { error: "busy", reason: "standup" })).toBe("standup")
  expect(groupErrorFrom(500, { error: "weird" })).toBe("unknown")
})

const ids = (spaces: readonly { id: string }[]): string[] => spaces.map((s) => s.id)

test("projects follow a pending order; any it does not name keep their place after", () => {
  expect(ids(arrangeSpaces(SPACES, ["c", "a"]))).toEqual(["c", "a", "b", "d"])
  expect(ids(arrangeSpaces(SPACES, null))).toEqual(["a", "b", "c", "d"])
})

test("a drop shows at once: the project moves in the order and between groups", () => {
  const layout = { order: ["a", "b", "c", "d"], groups: [group("g1", ["c", "d"]), group("g2", [])] }
  const intoGroup = placeSpaceLocally(layout, "a", "g1", "d")
  expect(intoGroup.order).toEqual(["b", "c", "a", "d"])
  expect(intoGroup.groups.map((g) => g.spaceIds)).toEqual([["c", "a", "d"], []])
  const out = placeSpaceLocally(layout, "d", null, null)
  expect(out.order).toEqual(["a", "b", "c", "d"])
  expect(out.groups[0].spaceIds).toEqual(["c"])
  expect(placeSpaceLocally(layout, "c", "g2", null).groups.map((g) => g.spaceIds)).toEqual([["d"], ["c"]])
  expect(placeSpaceLocally(layout, "a", null, "a")).toBe(layout)
  expect(placeGroupLocally(layout.groups, "g2", "g1").map((g) => g.id)).toEqual(["g2", "g1"])
  expect(placeGroupLocally(layout.groups, "g1", null).map((g) => g.id)).toEqual(["g2", "g1"])
  expect(placeGroupLocally(layout.groups, "g1", "nope").map((g) => g.id)).toEqual(["g1", "g2"])
})

test("move up and down for a project name the project it goes in front of", () => {
  const section = ["a", "b", "c"]
  expect(spaceStepBefore(section, "b", "up")).toBe("a")
  expect(spaceStepBefore(section, "a", "up")).toBeUndefined()
  expect(spaceStepBefore(section, "a", "down")).toBe("c")
  expect(spaceStepBefore(section, "b", "down")).toBeNull()
  expect(spaceStepBefore(section, "c", "down")).toBeUndefined()
  expect(spaceStepBefore(section, "z", "up")).toBeUndefined()
})

test("every group menu item has an icon", () => {
  expect(groupMenuItems(1, 3).filter((item) => !item.icon)).toEqual([])
})

test("groupNameCount: quiet for short names, counts near the limit, flags a name that is too long", () => {
  expect(groupNameCount("Backend")).toBeNull()
  expect(groupNameCount("x".repeat(35))).toEqual({ text: "35/40 characters", over: false })
  expect(groupNameCount("Backend team with a fairly long group name")).toEqual({ text: "42/40 characters", over: true })
  expect(groupNameCount(`  ${"x".repeat(30)}  `)).toBeNull()
})
