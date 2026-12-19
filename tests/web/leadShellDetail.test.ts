import { expect, test } from "vitest"
import { ringDetail, tapRing } from "../../web/src/leadShell/leadShellDetail.js"
import type { SpaceRows } from "../../web/src/shell/shellSpaceRows.js"

const rows: SpaceRows = {
  needsOwner: 1,
  rows: [
    {
      id: "a",
      name: "Alpha",
      topic: "",
      needs: true,
      text: "1 working · 1 waiting on you",
      agents: [
        { paneId: "p1", name: "scout", state: "working", helpers: 2, helperList: [], text: "working · 2 helpers", progress: { percent: 50, text: "step 2 of 4" } },
        { paneId: "p2", name: "fixer", state: "waiting", helpers: 0, helperList: [], text: "waiting on you", progress: null },
      ],
    },
    { id: "b", name: "Beta", topic: "", needs: false, text: "all quiet", agents: [] },
    { id: "c", name: "Gamma", topic: "", needs: false, text: "all quiet", agents: [] },
  ],
}

test("ring detail: a space lists every agent with its line and offers to open the space", () => {
  const detail = ringDetail(rows, "a", ["a", "b"], "Alpha")
  expect(detail).toMatchObject({ kind: "space", spaceId: "a", title: "Alpha", openLabel: "Open Alpha" })
  if (detail.kind !== "space") throw new Error("space")
  expect(detail.agents.map((agent) => [agent.paneId, agent.line])).toEqual([
    ["p1", "working · 2 helpers · step 2 of 4"],
    ["p2", "waiting on you"],
  ])
})

test("ring detail: a space without agents says so and still opens", () => {
  const detail = ringDetail(rows, "b", ["a", "b"], "Beta")
  if (detail.kind !== "space") throw new Error("space")
  expect(detail.agents).toEqual([])
  expect(detail.empty).toBe("No agents here yet.")
  expect(detail.openLabel).toBe("Open Beta")
})

test("ring detail: more lists the spaces the rings do not name", () => {
  const detail = ringDetail(rows, "more", ["a", "b"], "2 more")
  if (detail.kind !== "more") throw new Error("more")
  expect(detail.spaces).toEqual([{ id: "c", name: "Gamma", text: "all quiet", needs: false }])
})

test("ring tap: the first press picks, a second on a space opens it", () => {
  expect(tapRing(null, "a")).toEqual({ kind: "pick", picked: "a" })
  expect(tapRing("a", "b")).toEqual({ kind: "pick", picked: "b" })
  expect(tapRing("a", "a")).toEqual({ kind: "open", spaceId: "a" })
})

test("ring tap: more only picks and unpicks", () => {
  expect(tapRing(null, "more")).toEqual({ kind: "pick", picked: "more" })
  expect(tapRing("more", "more")).toEqual({ kind: "pick", picked: null })
})
