import { expect, test } from "vitest"
import type { PresenceView } from "../../src/shared/presence.js"
import { createTypingReporter, devicesPill, talkElsewhereText, talkMovedAway, typingLine } from "../../web/src/presence.js"

const view = (extra: Partial<PresenceView> = {}): PresenceView => ({ typing: [], devices: ["This PC"], talk: null, ...extra })

test("the typing line names other devices typing to these agents only", () => {
  expect(typingLine(null, ["p1"])).toBeNull()
  expect(typingLine(view({ typing: [{ paneId: "p2", device: "Laptop" }] }), ["p1"])).toBeNull()
  expect(typingLine(view({ typing: [{ paneId: "p1", device: "Laptop" }, { paneId: "p1", device: "Laptop" }] }), ["p1"])).toBe("Typing on Laptop")
  expect(typingLine(view({ typing: [{ paneId: "p1", device: "Laptop" }, { paneId: "p1", device: "This PC" }] }), ["p1"])).toBe("Typing on Laptop and This PC")
})

test("the devices pill shows only with more than one device", () => {
  expect(devicesPill(null)).toBeNull()
  expect(devicesPill(view())).toBeNull()
  expect(devicesPill(view({ devices: ["This PC", "Laptop"] }))).toBe("2 devices")
})

test("Talk ends here only when it moved after this page took it", () => {
  expect(talkElsewhereText("Laptop")).toBe("Talk is on, on Laptop")
  expect(talkMovedAway({ device: "Laptop", mine: false, n: 2 }, 1)).toBe(true)
  // An older read, from before this page took it.
  expect(talkMovedAway({ device: "Laptop", mine: false, n: 1 }, 2)).toBe(false)
  expect(talkMovedAway({ device: "This PC", mine: true, n: 3 }, 2)).toBe(false)
  expect(talkMovedAway(null, 2)).toBe(false)
  expect(talkMovedAway({ device: "Laptop", mine: false, n: 2 }, null)).toBe(false)
})

test("typing is said at most once every two seconds, and stopped once", () => {
  let time = 0
  const sent: (string | null)[] = []
  const reporter = createTypingReporter((pane) => sent.push(pane), () => time)
  reporter.stopped()
  reporter.typed("p1")
  time = 1000
  reporter.typed("p1")
  time = 2000
  reporter.typed("p1")
  // Another agent: said at once.
  reporter.typed("p2")
  reporter.stopped()
  reporter.stopped()
  reporter.typed("p2")
  expect(sent).toEqual(["p1", "p1", "p2", null, "p2"])
})
