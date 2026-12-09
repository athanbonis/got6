import { SIGNED_OUT_STATUS, SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"

export interface PreviewView {
  title: string
  body: string
  repo: string
}

export type FileFailure = "no_gh" | "not_signed_in" | "limit" | "failed" | "bad_report" | "signed_out" | "network"

export const SCREENSHOT_NOTE = "Screenshots can't be attached from here: the GitHub CLI can't upload images. Add one to the issue once it is filed."

const TEXTS: Record<FileFailure, string> = {
  no_gh: "The GitHub CLI (gh) is not installed. Install it and run gh auth login, or copy the report and file it by hand.",
  not_signed_in: "gh is not signed in. Run gh auth login, or copy the report and file it by hand.",
  limit: "Too many reports for now. Try again in an hour, or copy the report.",
  failed: "GitHub did not take the report.",
  bad_report: "Say what happened first.",
  signed_out: SIGNED_OUT_TEXT,
  network: "Could not reach Got6.",
}

// The message for a failure; a gh message, when there is one, follows the plain one.
export function failureText(error: FileFailure, message: string | null): string {
  const base = TEXTS[error]
  return error === "failed" && message ? `${base} ${message}` : base
}

export function failureOf(status: number, error: unknown): FileFailure {
  if (status === SIGNED_OUT_STATUS) return "signed_out"
  if (error === "no_gh" || error === "not_signed_in" || error === "limit" || error === "bad_report") return error
  return "failed"
}

// What "Copy report" puts on the clipboard.
export function reportAsText(view: PreviewView): string {
  return `${view.title}\n\nRepo: ${view.repo}\n\n${view.body}`
}
