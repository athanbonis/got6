import type { SchedulerResult } from "./schedulerApi.js"

export type NoteJobState = "active" | "paused" | "deleted" | "gone"
export type NoteJobAction = "pause" | "resume" | "delete"

export const DELETE_JOB_CONFIRM = "Delete this scheduled job?"

export function jobNoteActions(state: NoteJobState): { id: NoteJobAction; label: string }[] {
  if (state === "deleted" || state === "gone") return []
  return [state === "paused" ? { id: "resume", label: "Resume" } : { id: "pause", label: "Pause" }, { id: "delete", label: "Delete" }]
}

export function jobNoteStatus(state: NoteJobState): string {
  if (state === "paused") return "Paused"
  if (state === "deleted") return "Deleted"
  return state === "gone" ? "This job is already gone" : ""
}

const AFTER: Record<NoteJobAction, NoteJobState> = { pause: "paused", resume: "active", delete: "deleted" }

export function jobNoteStep(state: NoteJobState, action: NoteJobAction, result: SchedulerResult): { state: NoteJobState; error: string } {
  if (result.ok) return { state: AFTER[action], error: "" }
  return result.gone === true ? { state: "gone", error: "" } : { state, error: result.message }
}
