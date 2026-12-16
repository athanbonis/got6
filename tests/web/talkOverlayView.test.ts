import { expect, test } from "vitest"
import { overlayView, withSaid } from "../../web/src/talkOverlayView.js"

test("the overlay shows your words until the lead speaks, then its answer", () => {
  expect(overlayView("listening", null, null)).toMatchObject({ label: "Listening", text: null, orb: "listening" })
  expect(overlayView("transcribing", null, null)).toMatchObject({ orb: "busy", text: null })
  expect(overlayView("waiting", "fix the build", null)).toMatchObject({ label: "Thinking", text: "fix the build", who: "you" })
  expect(overlayView("speaking", "fix the build", "On it.")).toMatchObject({ label: "Speaking", text: "On it.", who: "lead" })
  expect(overlayView("speaking", "fix the build", null)).toMatchObject({ text: "fix the build", who: "you" })
})

test("the answer grows sentence by sentence, in order", () => {
  expect(withSaid(null, [])).toBe(null)
  expect(withSaid(null, ["On it."])).toBe("On it.")
  expect(withSaid("On it.", ["It runs now.", " "])).toBe("On it. It runs now.")
})
