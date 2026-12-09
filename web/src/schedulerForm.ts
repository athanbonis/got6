import type { JobInput, Schedule } from "../../src/shared/schedule.js"

// Scheduler form: the owner picks a repeat and a time; the server gets the schedule and checks everything again.

export type Repeat = "once" | "daily" | "weekdays" | "weekly" | "every"

export interface JobForm {
  name: string
  message: string
  repeat: Repeat
  // Once: a local date, yyyy-mm-dd.
  date: string
  // hh:mm
  time: string
  // 0 is Sunday; weekly only.
  weekday: number
  // Minutes between runs; every only.
  every: number
}

export const EVERY_CHOICES: readonly number[] = [15, 30, 60]

export function emptyForm(now: Date): JobForm {
  const pad = (n: number): string => String(n).padStart(2, "0")
  const later = new Date(now.getTime() + 60 * 60_000)
  return { name: "", message: "", repeat: "once", date: `${later.getFullYear()}-${pad(later.getMonth() + 1)}-${pad(later.getDate())}`, time: `${pad(later.getHours())}:00`, weekday: 1, every: 30 }
}

export function formSchedule(form: JobForm): Schedule | null {
  const time = /^(\d{2}):(\d{2})$/.exec(form.time)
  const hour = time ? Number(time[1]) : NaN
  const minute = time ? Number(time[2]) : NaN
  const clock = Number.isInteger(hour) && hour < 24 && minute < 60
  if (form.repeat === "every") return EVERY_CHOICES.includes(form.every) ? { type: "recurring", cron: form.every === 60 ? "0 * * * *" : `*/${form.every} * * * *` } : null
  if (!clock) return null
  if (form.repeat === "once") return /^\d{4}-\d{2}-\d{2}$/.test(form.date) ? { type: "once", at: `${form.date}T${form.time}` } : null
  if (form.repeat === "daily") return { type: "recurring", cron: `${minute} ${hour} * * *` }
  if (form.repeat === "weekdays") return { type: "recurring", cron: `${minute} ${hour} * * 1-5` }
  return form.weekday >= 0 && form.weekday <= 6 ? { type: "recurring", cron: `${minute} ${hour} * * ${form.weekday}` } : null
}

// What to send, or null while the form is not complete. The server still checks every field.
export function formInput(form: JobForm): JobInput | null {
  const schedule = formSchedule(form)
  if (schedule === null || form.name.trim() === "" || form.message.trim() === "") return null
  return { name: form.name.trim(), message: form.message.trim(), schedule }
}

// "Fri 4 Dec, 08:30" in the computer's time zone; "" when not a time.
export function whenText(iso: string | null | undefined, locale?: string): string {
  if (iso === null || iso === undefined) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  return new Date(ms).toLocaleString(locale, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
}
