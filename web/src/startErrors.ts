import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import type { StartError } from "./api.js"
import { STANDUP_BUSY_TEXT } from "./standup.js"

export const START_ERROR_TEXT: Record<StartError, string> = {
  bad_name: "Use 1 to 40 letters, digits, dots, dashes or underscores, starting with a letter or digit.",
  name_taken: "An agent in this space already has that name.",
  bad_folder: "This space's folder is gone.",
  no_folder: "This space has no folder yet.",
  not_a_repo: "This space's folder is not a git repository.",
  no_worktree_support: "This agent can't start in its own worktree.",
  busy: "Another agent is starting. Try again in a moment.",
  standup: STANDUP_BUSY_TEXT,
  unsupported_agent: "That agent type can't be started from here.",
  not_found: "This space is closed.",
  create_failed: "Got6 could not create the agent.",
  start_failed: "The agent did not start.",
  worktree_failed: "Got6 could not make the agent's worktree. Check the space's folder in git.",
  bad_model: "That model is not offered for this agent.",
  bad_effort: "That effort level is not offered for this agent.",
  bad_provider: "That provider is off or not available for this agent. Check Settings.",
  bad_grant: "That folder is no longer ready. Try again.",
  grant_space: "That folder belongs to another space.",
  integration_args_refused: "The agent would not take the start options it was given.",
  no_resume_support: "This agent can't resume a session.",
  bad_resume: "That session is not valid.",
  session_in_use: "An agent already uses that session.",
  session_not_found: "That session is no longer saved.",
  resume_needs_folder: "A session resumes only in a space on your own folder.",
  folder_changed: "The folder moved or changed since you approved it.",
  network: "Could not reach Got6. Try again.",
  signed_out: SIGNED_OUT_TEXT,
  unknown: "Something went wrong. Check the board before trying again.",
}
