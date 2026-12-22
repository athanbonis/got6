import { expect, test } from "vitest"
import { pointerMoved, restStep, SHELL_AFTER_MS, startRest, typedForChat, type Rest, type RestEvent, type RestLook } from "../../web/src/leadShell/shellAfterIdle.js"

const MIN = 60_000
const calm: RestLook = { chat: true, busy: false, atEnd: true }
const look = (page: Partial<RestLook> = {}): RestEvent => ({ type: "look", page: { ...calm, ...page } })

// Runs timed events from 0 and says when the shell opened.
function play(events: readonly (readonly [number, RestEvent])[], from: Rest = startRest(0)): { opened: number[]; rest: Rest } {
  const opened: number[] = []
  let rest = from
  for (const [at, event] of events) {
    const step = restStep(rest, event, at)
    rest = step.rest
    if (step.open) opened.push(at)
  }
  return { opened, rest }
}

test("the shell opens after 3 minutes without the owner, not before", () => {
  expect(SHELL_AFTER_MS).toBe(3 * MIN)
  expect(play([[3 * MIN - 1, look()], [3 * MIN, look()]]).opened).toEqual([3 * MIN])
})

test("any act, the chat moving, or a seen reply starts the 3 minutes again", () => {
  for (const event of [{ type: "act" }, { type: "stir" }, { type: "news", seen: true }] as const) {
    expect(play([[2 * MIN, event], [3 * MIN, look()], [5 * MIN - 1, look()], [5 * MIN, look()]]).opened, event.type).toEqual([5 * MIN])
  }
})

test("while something would be interrupted it never opens; the 3 minutes start when that ends", () => {
  expect(play([[4 * MIN, look({ busy: true })], [60 * MIN, look({ busy: true })], [63 * MIN - 1, look()], [63 * MIN, look()]]).opened).toEqual([63 * MIN])
})

test("with the shell in front nothing opens; going back to the chat starts the 3 minutes", () => {
  expect(play([[3 * MIN, look()], [9 * MIN, look({ chat: false })], [12 * MIN - 1, look()], [12 * MIN, look()]]).opened).toEqual([3 * MIN, 12 * MIN])
})

test("an unseen reply keeps the chat in front until the owner acts and reaches the end", () => {
  const unseen = [0, { type: "news", seen: false }] as const
  expect(play([unseen, [60 * MIN, look()]]).opened).toEqual([])
  expect(play([unseen, [MIN, { type: "stir" }], [60 * MIN, look()]]).opened, "the app's own scroll reads nothing").toEqual([])
  expect(play([unseen, [MIN, { type: "act" }], [2 * MIN, look({ atEnd: false })], [60 * MIN, look({ atEnd: false })]]).opened).toEqual([])
  expect(play([unseen, [MIN, { type: "act" }], [2 * MIN, look()], [5 * MIN - 1, look()], [5 * MIN, look()]]).opened).toEqual([5 * MIN])
})

test("an act before the unseen reply does not read it, and a later seen one does not either", () => {
  expect(play([[0, { type: "act" }], [1, { type: "news", seen: false }], [2, { type: "news", seen: true }], [60 * MIN, look()]]).opened).toEqual([])
})

test("back after more than 3 minutes: opens at once, but only after the server answered", () => {
  const away = [[MIN, { type: "left" }], [9 * MIN, { type: "back" }], [9 * MIN + 1, look()]] as const
  expect(play(away).opened).toEqual([])
  expect(play([...away, [9 * MIN + 2, { type: "fresh" }], [9 * MIN + 3, look()]]).opened).toEqual([9 * MIN + 3])
})

test("back after more than 3 minutes: stays in the chat with something unread, busy, or the owner already at it", () => {
  const away = [[MIN, { type: "left" }], [9 * MIN, { type: "back" }]] as const
  const answered = [9 * MIN + 2, { type: "fresh" }] as const
  expect(play([...away, answered, [9 * MIN + 2, { type: "news", seen: false }], [60 * MIN, look()]]).opened).toEqual([])
  expect(play([...away, answered, [9 * MIN + 3, look({ busy: true })], [9 * MIN + 4, look()]]).opened).toEqual([])
  expect(play([...away, [9 * MIN + 1, { type: "act" }], answered, [9 * MIN + 3, look()]]).opened).toEqual([])
})

test("back sooner: the 3 minutes start again", () => {
  expect(play([[2 * MIN, { type: "left" }], [4 * MIN, { type: "back" }], [7 * MIN - 1, look()], [7 * MIN, look()]]).opened).toEqual([7 * MIN])
})

test("a nudged pointer is not the owner; a real move is", () => {
  expect(pointerMoved({ x: 10, y: 10 }, { x: 13, y: 13 })).toBe(false)
  expect(pointerMoved({ x: 10, y: 10 }, { x: 16, y: 10 })).toBe(true)
  expect(pointerMoved(null, { x: 0, y: 0 })).toBe(true)
})

test("letters typed as the shell opens belong to the chat; keys that work the shell do not", () => {
  const key = (name: string, more: object = {}): Parameters<typeof typedForChat>[0] => ({ key: name, ctrlKey: false, metaKey: false, altKey: false, ...more })
  for (const name of ["a", "Ω", "?", "Dead", "Process"]) expect(typedForChat(key(name), 60_000), name).toBe(true)
  for (const name of ["Enter", "Escape", "Tab", "Shift", "ArrowDown", " "]) expect(typedForChat(key(name), 60_000), name).toBe(false)
  expect(typedForChat(key(" "), 300)).toBe(true)
  expect(typedForChat(key("v", { ctrlKey: true }), 300)).toBe(true)
  expect(typedForChat(key("c", { ctrlKey: true }), 300)).toBe(false)
})
