import { expect, test } from "vitest"
import { micState, recordingProblem, voiceProblemText, type VoiceProblem } from "../../web/src/voiceText.js"

test("mic errors map to a problem", () => {
  expect(recordingProblem("NotAllowedError")).toBe("denied")
  expect(recordingProblem("NotFoundError")).toBe("no-mic")
  expect(recordingProblem("TypeError")).toBe("unsupported")
})

test("every problem has a short plain message", () => {
  const problems: VoiceProblem[] = ["denied", "no-mic", "download", "load", "unsupported", "transcribe", "too-long"]
  for (const problem of problems) {
    const text = voiceProblemText(problem)
    expect(text.length).toBeGreaterThan(10)
    expect(text.length).toBeLessThan(120)
  }
})

test("a permission, download or support problem switches the mic off; a bad clip does not", () => {
  expect(micState({ phase: "idle", problem: "denied" })).toBe("off")
  expect(micState({ phase: "idle", problem: "download" })).toBe("off")
  expect(micState({ phase: "idle", problem: "unsupported" })).toBe("off")
  expect(micState({ phase: "idle", problem: "transcribe" })).toBe("ready")
  expect(micState({ phase: "idle", problem: null })).toBe("ready")
  expect(micState({ phase: "recording", problem: null })).toBe("recording")
  expect(micState({ phase: "working", problem: null })).toBe("working")
})

test("a model that would not start leaves the mic on to try again", () => {
  expect(micState({ phase: "idle", problem: "load" })).toBe("ready")
  expect(voiceProblemText("load")).not.toBe(voiceProblemText("download"))
})
