import { describe, expect, it } from "vitest"
import { DELETE_JOB_CONFIRM, jobNoteActions, jobNoteStatus, jobNoteStep } from "../../web/src/scheduleNote.js"

describe("schedule note actions", () => {
  it("offers Pause and Delete while active, Resume and Delete when paused, nothing when finished", () => {
    expect(jobNoteActions("active")).toEqual([
      { id: "pause", label: "Pause" },
      { id: "delete", label: "Delete" },
    ])
    expect(jobNoteActions("paused")).toEqual([
      { id: "resume", label: "Resume" },
      { id: "delete", label: "Delete" },
    ])
    expect(jobNoteActions("deleted")).toEqual([])
    expect(jobNoteActions("gone")).toEqual([])
  })

  it("shows the result", () => {
    expect(jobNoteStatus("active")).toBe("")
    expect(jobNoteStatus("paused")).toBe("Paused")
    expect(jobNoteStatus("deleted")).toBe("Deleted")
    expect(jobNoteStatus("gone")).toBe("This job is already gone")
  })

  it("moves on a successful action", () => {
    expect(jobNoteStep("active", "pause", { ok: true })).toEqual({ state: "paused", error: "" })
    expect(jobNoteStep("paused", "resume", { ok: true })).toEqual({ state: "active", error: "" })
    expect(jobNoteStep("paused", "delete", { ok: true })).toEqual({ state: "deleted", error: "" })
  })

  it("says so when the job is already gone", () => {
    expect(jobNoteStep("active", "pause", { ok: false, message: "x", gone: true })).toEqual({ state: "gone", error: "" })
  })

  it("keeps the state and shows the error on another failure", () => {
    expect(jobNoteStep("active", "delete", { ok: false, message: "Could not reach Got6." })).toEqual({ state: "active", error: "Could not reach Got6." })
  })

  it("asks before deleting", () => {
    expect(DELETE_JOB_CONFIRM).toMatch(/delete/i)
  })
})
