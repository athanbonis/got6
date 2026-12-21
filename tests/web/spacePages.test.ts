import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { hashFor, parseHash } from "../../web/src/route.js"
import { pageFor, pagesOf, tabOfPage } from "../../web/src/spacePages.js"
import { SPACE_TABS } from "../../web/src/spaceTabs.js"
import { dragDown, swipedDown } from "../../web/src/sheetSwipe.js"
import { spaceStatuses } from "../../web/src/spaceStatus.js"

const read = (file: string): string => readFileSync(path.resolve("web/src", file), "utf8")

test("on a phone every tab of a project is a page, the desk's too, with no Decisions or Log", () => {
  const tabs = SPACE_TABS.map((tab) => tab.id).filter((id) => id !== "messages")
  expect(pagesOf({}).map((page) => page.id)).toEqual(tabs)
  expect(pagesOf({ leadDesk: true }).map((page) => page.id)).toEqual(tabs)
})

test("pages have addresses; an unknown one is the chat", () => {
  for (const { id } of pagesOf({ leadDesk: true })) {
    const route = { view: "space", id: "w1", page: id } as const
    expect(parseHash(hashFor(route))).toEqual(route)
  }
  expect(parseHash("#/space/w1/nothing")).toEqual({ view: "space", id: "w1" })
  expect(parseHash("#/spaces")).toEqual({ view: "spaces" })
  expect(parseHash("#/space/w1/log")).toEqual({ view: "space", id: "w1" })
  expect(pageFor("links", {})?.id).toBe("links")
  expect(tabOfPage("links")).toBe("links")
  expect(tabOfPage(undefined)).toBe("messages")
})

test("the phone's menu has everything the desktop head has", () => {
  const head = read("PhoneSpace.tsx")
  for (const part of ["pagesOf(space)", 'label="Agents"', 'label="Rename project"', 'label="Delete project"', 'label="Move to group"', "cloningLine(space)"]) expect(head).toContain(part)
  const desktop = read("SpaceHeader.tsx")
  expect(desktop).toMatch(/about=\{[\s\S]*<SpaceAbout[\s\S]*<SpaceRepoChips/)
})

test("the line under a space: what waits for the owner, then how many agents run", () => {
  const agents = [{ workspaceId: "a", gone: false }, { workspaceId: "a", gone: true }, { workspaceId: "b", gone: false }, { workspaceId: "b", gone: false }]
  const got = spaceStatuses([{ id: "a", tone: "needs", state: "Permission" }, { id: "b", tone: "busy", state: "Working" }, { id: "c", tone: "idle", state: "Idle" }] as Parameters<typeof spaceStatuses>[0], agents)
  expect(got.get("a")).toEqual({ needs: true, text: "Waiting for Allow or Deny · 1 agent" })
  expect(got.get("b")).toEqual({ needs: false, text: "Working · 2 agents" })
  expect(got.get("c")).toEqual({ needs: false, text: "No agents" })
})

test("a sheet follows the finger down only, and closes on a long or a quick swipe", () => {
  const from = { x: 100, y: 100 }
  expect(dragDown(from, { x: 100, y: 60 })).toBe(0)
  expect(dragDown(from, { x: 180, y: 130 })).toBe(0)
  expect(dragDown(from, { x: 105, y: 150 })).toBe(50)
  expect(swipedDown(from, { x: 100, y: 200 }, 900)).toBe(true)
  expect(swipedDown(from, { x: 100, y: 140 }, 50)).toBe(true)
  expect(swipedDown(from, { x: 100, y: 140 }, 600)).toBe(false)
})
