import { useState } from "react"
import { MAX_MESSAGE, MAX_NAME, type JobInput } from "../../src/shared/schedule.js"
import { emptyForm, EVERY_CHOICES, formInput, type JobForm as Form, type Repeat } from "./schedulerForm.js"
import "./scheduler.css"

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const REPEATS: ReadonlyArray<readonly [Repeat, string]> = [
  ["once", "Once"],
  ["daily", "Every day"],
  ["weekdays", "Weekdays"],
  ["weekly", "Every week"],
  ["every", "Every few minutes"],
]

// A new scheduled job: a name, the message to the lead and when. Jobs only wake the lead with a message.
export function JobForm({ busy, onSave, onCancel }: { busy: boolean; onSave: (input: JobInput) => void; onCancel: () => void }) {
  const [form, setForm] = useState<Form>(() => emptyForm(new Date()))
  const input = formInput(form)
  return (
    <form
      className="scheduler-form small"
      onSubmit={(event) => {
        event.preventDefault()
        if (input !== null) onSave(input)
      }}
    >
      <label>
        Name
        <input value={form.name} maxLength={MAX_NAME} onChange={(event) => setForm({ ...form, name: event.target.value })} />
      </label>
      <label>
        Message to the lead
        <textarea value={form.message} maxLength={MAX_MESSAGE} rows={3} onChange={(event) => setForm({ ...form, message: event.target.value })} />
      </label>
      <label>
        Repeat
        <select value={form.repeat} onChange={(event) => setForm({ ...form, repeat: REPEATS.find(([value]) => value === event.target.value)?.[0] ?? form.repeat })}>
          {REPEATS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {form.repeat === "once" && (
        <label>
          Date
          <input type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
        </label>
      )}
      {form.repeat === "weekly" && (
        <label>
          Day
          <select value={form.weekday} onChange={(event) => setForm({ ...form, weekday: Number(event.target.value) })}>
            {DAYS.map((day, index) => (
              <option key={day} value={index}>
                {day}
              </option>
            ))}
          </select>
        </label>
      )}
      {form.repeat === "every" ? (
        <label>
          Every
          <select value={form.every} onChange={(event) => setForm({ ...form, every: Number(event.target.value) })}>
            {EVERY_CHOICES.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} minutes
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label>
          Time (this computer's time)
          <input type="time" value={form.time} onChange={(event) => setForm({ ...form, time: event.target.value })} />
        </label>
      )}
      <div className="scheduler-actions">
        <button type="submit" className="act primary" disabled={busy || input === null}>
          Save
        </button>
        <button type="button" className="act" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
