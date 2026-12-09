import { describe, expect, it } from "vitest"
import { emptyForm, formInput, formSchedule, whenText, type JobForm } from "../../web/src/schedulerForm.js"

const base: JobForm = { name: " Standup ", message: " Check in ", repeat: "daily", date: "2026-12-10", time: "08:30", weekday: 1, every: 30 }

describe("scheduler form", () => {
  it("builds cron for each repeat", () => {
    expect(formSchedule(base)).toEqual({ type: "recurring", cron: "30 8 * * *" })
    expect(formSchedule({ ...base, repeat: "weekdays" })).toEqual({ type: "recurring", cron: "30 8 * * 1-5" })
    expect(formSchedule({ ...base, repeat: "weekly", weekday: 0 })).toEqual({ type: "recurring", cron: "30 8 * * 0" })
    expect(formSchedule({ ...base, repeat: "every", every: 15 })).toEqual({ type: "recurring", cron: "*/15 * * * *" })
    expect(formSchedule({ ...base, repeat: "every", every: 60 })).toEqual({ type: "recurring", cron: "0 * * * *" })
  })

  it("builds a one-time schedule", () => {
    expect(formSchedule({ ...base, repeat: "once" })).toEqual({ type: "once", at: "2026-12-10T08:30" })
  })

  it("rejects bad times and choices", () => {
    expect(formSchedule({ ...base, time: "25:00" })).toBeNull()
    expect(formSchedule({ ...base, time: "" })).toBeNull()
    expect(formSchedule({ ...base, repeat: "once", date: "" })).toBeNull()
    expect(formSchedule({ ...base, repeat: "every", every: 5 })).toBeNull()
    expect(formSchedule({ ...base, repeat: "weekly", weekday: 7 })).toBeNull()
  })

  it("trims and needs a name and message", () => {
    expect(formInput(base)).toEqual({ name: "Standup", message: "Check in", schedule: { type: "recurring", cron: "30 8 * * *" } })
    expect(formInput({ ...base, name: "  " })).toBeNull()
    expect(formInput({ ...base, message: "" })).toBeNull()
  })

  it("starts an empty form an hour ahead", () => {
    const form = emptyForm(new Date(2026, 11, 4, 9, 20))
    expect(form).toMatchObject({ date: "2026-12-04", time: "10:00", repeat: "once" })
  })

  it("formats a time or nothing", () => {
    expect(whenText(null)).toBe("")
    expect(whenText("nope")).toBe("")
    expect(whenText("2026-12-04T08:30:00.000Z", "en-GB")).not.toBe("")
  })
})
