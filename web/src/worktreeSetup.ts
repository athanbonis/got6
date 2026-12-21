import { isRecord } from "../../src/shared/guards.js"
import { ACCESS_TEXT, type AccessError } from "./access.js"
import { checkSetupCommand, MAX_SETUP_COMMAND, type WorktreeSetupView } from "../../src/shared/worktreeSetup.js"

export type SetupSaveError = "bad_file" | "bad_command" | "too_many_files" | "no_repo" | "busy" | "not_found" | "failed" | "network" | AccessError

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string")

export function isSetupView(value: unknown): value is WorktreeSetupView {
  return (
    isRecord(value) &&
    typeof value.available === "boolean" &&
    typeof value.command === "string" &&
    strings(value.files) &&
    strings(value.candidates) &&
    strings(value.otherLines)
  )
}

export function setupSaveErrorFrom(status: number, body: unknown): SetupSaveError {
  const code = isRecord(body) ? body.error : undefined
  if (code === "bad_file" || code === "bad_command" || code === "too_many_files" || code === "no_repo" || code === "busy" || code === "not_found") return code
  if (status === 409) return "busy"
  return "failed"
}

export function setupSaveText(error: SetupSaveError): string {
  switch (error) {
    case "bad_file":
      return "A ticked file is no longer an ignored file in this project's folder."
    case "bad_command":
      return `Use one line of at most ${MAX_SETUP_COMMAND} characters.`
    case "too_many_files":
      return "Too many files ticked."
    case "no_repo":
      return "This project's folder is not the top of a git repository."
    case "busy":
      return "Got6 is busy. Try again in a moment."
    case "not_found":
      return "This project is gone."
    case "network":
      return "Could not reach Got6. Try again."
    case "signed_out":
    case "refused":
      return ACCESS_TEXT[error]
    case "failed":
      return "Could not save. Try again."
  }
}

export function commandProblem(draft: string): string | null {
  return checkSetupCommand(draft) === null ? setupSaveText("bad_command") : null
}

// Ticked first in the order shown, so saving keeps the list stable.
export function toggledFiles(candidates: readonly string[], ticked: readonly string[], file: string): string[] {
  const next = ticked.includes(file) ? ticked.filter((entry) => entry !== file) : [...ticked, file]
  return candidates.filter((entry) => next.includes(entry))
}
