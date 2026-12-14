import { expect, test } from "vitest"
import { ACTIVE_MS, createPresence, TYPING_MS } from "../../src/server/core/presence.js"
import { changesState } from "../../src/server/http/stateEvents.js"
import { cleanTabId } from "../../src/shared/presence.js"

const desk = { owner: "desk", tab: "a", device: "This PC" }
const laptop = { owner: "d1", tab: "b", device: "Laptop" }

function setup() {
  let time = 1000
  let changes = 0
  const presence = createPresence(() => time, () => changes++)
  return { presence, advance: (ms: number) => (time += ms), changes: () => changes }
}

test("typing shows to other pages only and ends on its own", () => {
  const { presence, advance } = setup()
  presence.touch(desk)
  presence.typing(laptop, "w1:p1")
  expect(presence.view(desk).typing).toEqual([{ paneId: "w1:p1", device: "Laptop" }])
  expect(presence.view(laptop).typing).toEqual([])
  advance(TYPING_MS)
  expect(presence.view(desk).typing).toEqual([])
  presence.typing(laptop, "w1:p1")
  presence.typing(laptop, null)
  expect(presence.view(desk).typing).toEqual([])
})

test("devices in use: one name per device, gone after two minutes", () => {
  const { presence, advance } = setup()
  presence.touch(desk)
  presence.touch(laptop)
  presence.touch({ ...laptop, tab: "c" })
  expect(presence.view(null).devices.sort()).toEqual(["Laptop", "This PC"])
  advance(ACTIVE_MS - 1)
  presence.touch(desk)
  advance(1)
  expect(presence.view(null).devices).toEqual(["This PC"])
})

test("a plain touch never counts as a change; typing, a new device and Talk do", () => {
  const { presence, changes } = setup()
  presence.touch(desk)
  const first = changes()
  presence.touch(desk)
  expect(changes()).toBe(first)
  presence.touch(laptop)
  expect(changes()).toBe(first + 1)
  presence.typing(laptop, "p")
  presence.typing(laptop, "p")
  expect(changes()).toBe(first + 2)
  presence.claimTalk(desk)
  expect(changes()).toBe(first + 3)
})

test("Talk: one page holds it; another is told where, may take it, and an idle holder lets go", () => {
  const { presence, advance } = setup()
  expect(presence.claimTalk(desk)).toEqual({ ok: true, n: 1 })
  expect(presence.claimTalk(desk)).toEqual({ ok: true, n: 1 })
  expect(presence.claimTalk(laptop)).toEqual({ ok: false, device: "This PC" })
  expect(presence.takeTalk(laptop)).toBe(2)
  expect(presence.takeTalk(laptop)).toBe(2)
  expect(presence.view(desk).talk).toEqual({ device: "Laptop", mine: false, n: 2 })
  expect(presence.view(laptop).talk).toEqual({ device: "Laptop", mine: true, n: 2 })
  presence.releaseTalk(desk)
  expect(presence.view(desk).talk).not.toBeNull()
  advance(ACTIVE_MS)
  expect(presence.view(desk).talk).toBeNull()
  expect(presence.claimTalk(desk)).toEqual({ ok: true, n: 3 })
})

test("dropping a device removes its pages and its Talk", () => {
  const { presence } = setup()
  presence.touch(desk)
  presence.typing(laptop, "p")
  presence.takeTalk(laptop)
  presence.dropOwner("d1")
  expect(presence.view(desk)).toEqual({ typing: [], devices: ["This PC"], talk: null })
})

test("tab ids are short and plain; presence calls don't pulse the stream by themselves", () => {
  expect(cleanTabId("abc-1_2")).toBe("abc-1_2")
  for (const bad of ["", "a b", "x".repeat(41), 5, undefined]) expect(cleanTabId(bad)).toBeNull()
  expect(changesState("POST", "/api/presence", 204)).toBe(false)
})
