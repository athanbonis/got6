import { expect, test, vi } from "vitest"
import type { Agent } from "../../src/shared/types.js"
import { avatarMenuItems, rowMenuItems } from "../../web/src/agentMenu.js"
import { changeAvatarItems } from "../../web/src/menuItems.js"
import type { AgentSwitches } from "../../web/src/menuTypes.js"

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
    model: "Sonnet",
    avatar: null,
    ...extra,
  }
}

function switches(): AgentSwitches {
  return {
    onDelegate: vi.fn(async () => ({ ok: true as const })),
    models: { claude: [{ id: "opus", label: "Opus" }] },
    onSwitchModel: vi.fn(),
    onChangeAvatar: vi.fn(),
    onShowChanges: vi.fn(),
    onShowScreen: vi.fn(),
  }
}

test("Changes shows for a live agent in a git checkout, even with the engine down, and opens the panel", () => {
  const s = switches()
  const inRepo = agent({ folder: { repo: "shop", branch: "worktree-fixer", isWorktree: true } })
  const item = avatarMenuItems(inRepo, false, s, actions).find((entry) => entry.label === "Changes")
  item?.onSelect()
  expect(s.onShowChanges).toHaveBeenCalledWith(inRepo)
  expect(avatarMenuItems(agent({ folder: null }), true, s, actions).some((entry) => entry.label === "Changes")).toBe(false)
  expect(avatarMenuItems(agent(), true, s, actions).some((entry) => entry.label === "Changes")).toBe(false)
  expect(avatarMenuItems({ ...inRepo, gone: true }, true, s, actions)).toEqual([])
})

test("the lead's menu opens its notebook, also with the engine down; other agents' menus don't have it", () => {
  const s = { ...switches(), onShowNotebook: vi.fn() }
  const lead = agent({ deskLead: true })
  avatarMenuItems(lead, false, s, actions).find((entry) => entry.label === "Notebook")?.onSelect()
  expect(s.onShowNotebook).toHaveBeenCalledWith(lead)
  expect(avatarMenuItems(agent(), true, s, actions).some((entry) => entry.label === "Notebook")).toBe(false)
  expect(avatarMenuItems(lead, true, switches(), actions).some((entry) => entry.label === "Notebook")).toBe(false)
})

const actions = { mention: vi.fn(), end: vi.fn() }

test("a live agent's avatar menu offers Switch model and the agent menu's other items except rename", () => {
  const items = avatarMenuItems(agent(), true, switches(), actions)
  expect(items.map((item) => item.label)).toEqual(["Mention", "End agent", "Turn on delegate", "Switch model…", "Change avatar…", "See its screen"])
})

test("choosing Switch model opens the existing dialog through onSwitchModel", () => {
  const s = switches()
  const a = agent()
  avatarMenuItems(a, true, s, actions)
    .find((item) => item.label === "Switch model…")
    ?.onSelect()
  expect(s.onSwitchModel).toHaveBeenCalledWith(a)
})

test("See its screen is offered for a live agent, even with the engine down, and opens the view", () => {
  const s = switches()
  const a = agent()
  avatarMenuItems(a, false, s, actions)
    .find((item) => item.label === "See its screen")
    ?.onSelect()
  expect(s.onShowScreen).toHaveBeenCalledWith(a)
})

test("a busy agent's Switch model is shown disabled with the reason, as in the agent menu", () => {
  const item = avatarMenuItems(agent({ status: "working" }), true, switches(), actions).find((entry) => entry.label === "Switch model…")
  expect(item).toMatchObject({ disabled: true, hint: "Switch when it's idle" })
})

test("Change avatar is offered for a live agent with the engine up and opens the picker", () => {
  const s = switches()
  const a = agent()
  const items = avatarMenuItems(a, true, s, actions)
  expect(items.map((item) => item.label)).toContain("Change avatar…")
  items.find((item) => item.label === "Change avatar…")?.onSelect()
  expect(s.onChangeAvatar).toHaveBeenCalledWith(a)
  expect(changeAvatarItems(a, false)).toEqual([])
  expect(changeAvatarItems(agent({ gone: true }), true)).toEqual([])
  expect(changeAvatarItems(agent({ status: "working" }), true)).toEqual([{ id: "avatar", label: "Change avatar…", icon: "avatar", danger: false }])
})

test("a gone agent has no avatar menu", () => {
  expect(avatarMenuItems(agent({ gone: true }), true, switches(), actions)).toEqual([])
})

test("without an agent there is no menu", () => {
  expect(avatarMenuItems(undefined, true, switches(), actions)).toEqual([])
})


test("every avatar menu item has an icon", () => {
  const items = [...avatarMenuItems(agent(), true, switches(), actions), ...avatarMenuItems(agent({ status: "working" }), true, switches(), actions)]
  expect(items.length).toBeGreaterThan(0)
  expect(items.filter((item) => item.icon === undefined)).toEqual([])
})

test("the mine switch shows only when offered, never for the lead, and flips the flag", () => {
  const s = switches()
  expect(avatarMenuItems(agent(), true, s, actions).some((item) => item.label.startsWith("Mark as mine"))).toBe(false)
  const onMine = vi.fn(async () => ({ ok: true as const }))
  const withMine = { ...s, onMine }
  avatarMenuItems(agent(), true, withMine, actions).find((item) => item.label === "Mark as mine (lead reads only)")?.onSelect()
  expect(onMine).toHaveBeenCalledWith(expect.objectContaining({ paneId: "w1:p1" }), true)
  avatarMenuItems(agent({ mine: true }), true, withMine, actions).find((item) => item.label === "Let the lead send to it")?.onSelect()
  expect(onMine).toHaveBeenLastCalledWith(expect.objectContaining({ paneId: "w1:p1" }), false)
  expect(avatarMenuItems(agent({ deskLead: true }), true, withMine, actions).some((item) => item.label.includes("mine"))).toBe(false)
  expect(avatarMenuItems(agent(), false, withMine, actions).some((item) => item.label.includes("mine"))).toBe(false)
})

test("the lead's menu has only Switch model, Hand over, Change avatar and Notebook; other agents keep the full menu", () => {
  const s = { ...switches(), onHandover: vi.fn(), onShowNotebook: vi.fn() }
  const lead = agent({ deskLead: true, folder: { repo: "shop", branch: "main", isWorktree: false } })
  const labels = (a: Agent): string[] => avatarMenuItems(a, true, s, actions).map((entry) => entry.label)
  expect(labels(lead)).toEqual(["Switch model…", "Hand over to a fresh session", "Change avatar…", "Notebook"])
  const other = labels(agent())
  for (const label of ["Mention", "End agent", "Turn on delegate", "See its screen"]) expect(other).toContain(label)
})

test("the lead's sidebar row has the same four items as its avatar menu; other rows keep Rename and the rest", () => {
  const s = { ...switches(), onHandover: vi.fn(), onShowNotebook: vi.fn() }
  const row = { mention: vi.fn(), rename: vi.fn(), end: vi.fn() }
  const lead = agent({ deskLead: true })
  const labels = (items: { label: string }[]): string[] => items.map((entry) => entry.label)
  expect(labels(rowMenuItems(lead, true, s, row))).toEqual(labels(avatarMenuItems(lead, true, s, actions)))
  expect(labels(rowMenuItems(lead, true, s, row))).toEqual(["Switch model…", "Hand over to a fresh session", "Change avatar…", "Notebook"])
  expect(rowMenuItems({ ...lead, gone: true }, true, s, row)).toEqual([])
  const other = labels(rowMenuItems(agent(), true, s, row))
  for (const label of ["Mention", "Rename agent", "End agent", "Turn on delegate", "See its screen"]) expect(other).toContain(label)
})
