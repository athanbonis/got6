import { expect, test } from "vitest"
import type { Agent } from "../../src/shared/types.js"
import { agentMenuItems, clampMenuPosition, isMenuKey, messageMenuItems, spaceMenuItems, wantsNativeMenu } from "../../web/src/menuItems.js"

function agent(extra: Partial<Agent> = {}): Agent {
  return {
    paneId: "w1:p1",
    tabId: "w1:t1",
    workspaceId: "w1",
    name: "fixer",
    agentType: "claude",
    status: "idle",
    sessionId: null,
    cwd: "C:/work",
    managed: true,
    gone: false,
    subagents: [],
    usage: null,
    delegate: false,
    model: null,
    avatar: null,
    ...extra,
  }
}

const ids = (items: readonly { id: string }[]): string[] => items.map((item) => item.id)

test("a project gets rename, move to group, emoji, new agent and delete while the engine is up, nothing otherwise", () => {
  expect(spaceMenuItems(true)).toEqual([
    { id: "rename", label: "Rename project", icon: "rename", danger: false },
    { id: "group", label: "Move to group", icon: "folder", danger: false },
    { id: "emoji", label: "Change emoji…", icon: "emoji", danger: false },
    { id: "newAgent", label: "New agent", icon: "newAgent", danger: false },
    { id: "close", label: "Delete project", icon: "trash", danger: true },
  ])
  expect(spaceMenuItems(false)).toEqual([])
  expect(ids(spaceMenuItems(true, { up: true, down: false }))).toEqual(["rename", "group", "emoji", "newAgent", "moveUp", "close"])
  expect(ids(spaceMenuItems(true, { up: true, down: true })).slice(-3)).toEqual(["moveUp", "moveDown", "close"])
  expect(spaceMenuItems(false, { up: true, down: true })).toEqual([])
})

test("a live agent gets mention, rename and end; a closed one nothing; the engine down leaves mention", () => {
  expect(agentMenuItems(agent(), true)).toEqual([
    { id: "mention", label: "Mention", icon: "mention", danger: false },
    { id: "rename", label: "Rename agent", icon: "rename", danger: false },
    { id: "end", label: "End agent", icon: "end", danger: true },
  ])
  expect(agentMenuItems(agent({ gone: true }), true)).toEqual([])
  expect(ids(agentMenuItems(agent(), false))).toEqual(["mention"])
})

test("an agent reply offers what its buttons offer today, then copy", () => {
  const all = { latest: true, usable: true, reactions: [], details: true }
  expect(ids(messageMenuItems("reply", all))).toEqual(["reply", "goAhead", "gotIt", "details", "copy"])
  expect(ids(messageMenuItems("reply", { ...all, latest: false }))).toEqual(["reply", "gotIt", "details", "copy"])
  expect(ids(messageMenuItems("reply", { ...all, reactions: ["👍", "✅"], details: false }))).toEqual(["reply", "copy"])
  expect(ids(messageMenuItems("reply", { ...all, usable: false }))).toEqual(["gotIt", "details", "copy"])
})

test("my own message only copies; a blocked note offers nothing", () => {
  const all = { latest: true, usable: true, reactions: [], details: true }
  expect(ids(messageMenuItems("prompt", all))).toEqual(["copy"])
  expect(ids(messageMenuItems("blocked", all))).toEqual([])
  expect(ids(messageMenuItems("blocked", { ...all, usable: false }))).toEqual([])
})

test("the menu stays inside the viewport", () => {
  const viewport = { width: 1000, height: 800 }
  const menu = { width: 200, height: 150 }
  expect(clampMenuPosition({ x: 100, y: 100 }, menu, viewport)).toEqual({ left: 100, top: 100 })
  expect(clampMenuPosition({ x: 950, y: 780 }, menu, viewport)).toEqual({ left: 796, top: 646 })
  expect(clampMenuPosition({ x: -20, y: -5 }, menu, viewport)).toEqual({ left: 4, top: 4 })
  expect(clampMenuPosition({ x: 10, y: 10 }, { width: 2000, height: 2000 }, viewport)).toEqual({ left: 4, top: 4 })
})

test("Shift+F10 and the Menu key open the menu from the keyboard", () => {
  expect(isMenuKey("ContextMenu", false)).toBe(true)
  expect(isMenuKey("F10", true)).toBe(true)
  expect(isMenuKey("F10", false)).toBe(false)
  expect(isMenuKey("Enter", true)).toBe(false)
})

test("the browser's own menu wins on selected text, links, fields and with Shift", () => {
  const plain = { shiftKey: false, onLinkOrField: false, onSelectedText: false }
  expect(wantsNativeMenu(plain)).toBe(false)
  expect(wantsNativeMenu({ ...plain, shiftKey: true })).toBe(true)
  expect(wantsNativeMenu({ ...plain, onLinkOrField: true })).toBe(true)
  expect(wantsNativeMenu({ ...plain, onSelectedText: true })).toBe(true)
})

test("every space, agent and message item has an icon", () => {
  const all = { latest: true, usable: true, reactions: [], details: true }
  const items = [
    ...spaceMenuItems(true, { up: true, down: true }),
    ...agentMenuItems(agent(), true),
    ...messageMenuItems("reply", all),
    ...messageMenuItems("prompt", all),
    ...messageMenuItems("blocked", all),
  ]
  expect(items.filter((item) => !item.icon)).toEqual([])
})
