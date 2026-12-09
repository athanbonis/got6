import { expect, test } from "vitest"
import { ticksFor } from "../../web/src/ticks.js"

test("sent and queued show one grey tick", () => {
  expect(ticksFor("sent")).toEqual({ count: 1, read: false, label: "Sent" })
  expect(ticksFor("queued")).toEqual({ count: 1, read: false, label: "Sent" })
})

test("seen shows two read ticks", () => {
  expect(ticksFor("seen")).toEqual({ count: 2, read: true, label: "Read" })
})
