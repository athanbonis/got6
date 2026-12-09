import { expect, test } from "vitest"
import { byAgent, itemTitle, readLeftovers, stopAllText, toggled, type LeftoverItem } from "../../web/src/leftoverView.js"

const item = (pid: number, over: Partial<LeftoverItem> = {}): LeftoverItem => ({ pid, startMs: 1, command: "node C:\\x\\vite.js", folder: "/w", ports: [5173], agentId: "p1", agentName: "Ann", firstSeen: 0, kept: false, notice: null, keepable: true, ...over })

test("title is the short command with its ports", () => {
  expect(itemTitle(item(1, { ports: [5173, 24678] }))).toBe("vite :5173 :24678")
})

test("stop all text lists each item", () => {
  expect(stopAllText([item(1), item(2, { agentName: "Bo", ports: [] })])).toBe("Stop 2 processes?\n- vite :5173 (Ann)\n- vite (Bo)")
})

test("items group by agent in first-seen order", () => {
  const groups = byAgent([item(1), item(2, { agentId: "p2", agentName: "Bo" }), item(3)])
  expect(groups.map((g) => [g.agentName, g.items.map((i) => i.pid)])).toEqual([["Ann", [1, 3]], ["Bo", [2]]])
})

test("a reply is read only when every item is well formed", () => {
  expect(readLeftovers({ running: [item(1)], orphans: [] })?.running).toHaveLength(1)
  expect(readLeftovers({ running: [{ pid: 1 }], orphans: [] })).toBeNull()
  expect(readLeftovers(null)).toBeNull()
})

test("toggling a pick does not change the old set", () => {
  const first = new Set(["a"])
  expect([...toggled(first, "b")]).toEqual(["a", "b"])
  expect([...toggled(first, "a")]).toEqual([])
  expect([...first]).toEqual(["a"])
})
