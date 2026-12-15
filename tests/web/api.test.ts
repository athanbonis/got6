import { expect, test } from "vitest"
import { SIGNED_OUT_STATUS } from "../../src/shared/signedOut.js"
import { agentRenameErrorFrom, cloneErrorFrom, closeSpaceErrorFrom, endErrorFrom, sendErrorFrom, profileErrorFrom, renameErrorFrom, spaceErrorFrom, startErrorFrom } from "../../web/src/api.js"

test("documented create errors map to themselves", () => {
  for (const code of ["bad_name", "name_taken", "bad_folder", "not_a_repo", "no_worktree_support", "busy", "unsupported_agent", "not_found", "create_failed", "start_failed", "bad_grant", "integration_args_refused"]) {
    expect(startErrorFrom({ error: code })).toBe(code)
  }
  expect(spaceErrorFrom({ error: "bad_grant" })).toBe("bad_grant")
  for (const code of ["no_resume_support", "bad_resume", "session_in_use", "session_not_found", "resume_needs_folder", "folder_changed"]) expect(startErrorFrom({ error: code })).toBe(code)
})

test("anything else, including a 500 body, is unknown", () => {
  for (const body of [{ error: "internal" }, { statusCode: 500, error: "Internal Server Error" }, null, "oops", {}]) {
    expect(startErrorFrom(body)).toBe("unknown")
  }
})

test("documented clone errors map to themselves, anything else is unknown", () => {
  for (const code of ["bad_repo", "cloning", "other_remote", "auth", "clone_failed"]) expect(cloneErrorFrom({ error: code })).toBe(code)
  for (const body of [{ error: "bad_folder" }, null, "oops", {}]) expect(cloneErrorFrom(body)).toBe("unknown")
})

test("no_folder is a documented create error", () => {
  expect(startErrorFrom({ error: "no_folder" })).toBe("no_folder")
})

test("documented space errors map to themselves, anything else is unknown", () => {
  for (const code of ["bad_name", "name_taken", "bad_folder", "project_failed", "folder_failed", "busy", "create_failed", "folder_refused", "not_a_repo", "list_full", "save_failed", "needs_approval"]) expect(spaceErrorFrom({ error: code })).toBe(code)
  for (const body of [{ error: "internal" }, null, "oops", {}]) expect(spaceErrorFrom(body)).toBe("unknown")
})

test("a profile save error is bad_name or unknown", () => {
  expect(profileErrorFrom({ error: "bad_name" })).toBe("bad_name")
  for (const body of [{ error: "forbidden" }, null, "oops", {}]) expect(profileErrorFrom(body)).toBe("unknown")
})

test("documented rename and close-space errors map to themselves, anything else is unknown", () => {
  for (const error of ["bad_name", "name_taken", "not_found", "rename_failed"]) expect(renameErrorFrom({ error })).toBe(error)
  for (const error of ["confirm_mismatch", "busy", "not_found", "close_failed"]) expect(closeSpaceErrorFrom({ error })).toBe(error)
  for (const body of [null, {}, { error: "boom" }, { error: "close_failed" }]) expect(renameErrorFrom(body)).toBe("unknown")
  for (const body of [null, {}, { error: "boom" }, { error: "rename_failed" }]) expect(closeSpaceErrorFrom(body)).toBe("unknown")
})

test("documented agent rename errors map to themselves, anything else is unknown", () => {
  for (const error of ["bad_name", "name_taken", "not_found", "rename_failed"]) expect(agentRenameErrorFrom({ error })).toBe(error)
  for (const body of [null, {}, { error: "boom" }, { error: "close_failed" }]) expect(agentRenameErrorFrom(body)).toBe("unknown")
})

test("a rename refused because something else is changing maps to busy", () => {
  expect(renameErrorFrom({ error: "busy" })).toBe("busy")
  expect(agentRenameErrorFrom({ error: "busy" })).toBe("busy")
})

test("a go-ahead refused because the agent restarted is agent_changed, not 'no longer the latest'", () => {
  expect(sendErrorFrom(409, { error: "agent_changed" })).toBe("agent_changed")
  expect(sendErrorFrom(409, { error: "not_latest" })).toBe("not_latest")
  expect(sendErrorFrom(409, { error: "agent_blocked" })).toBe("blocked")
})

test("an end refused while something else runs is busy; changed and not_found keep their meaning", () => {
  expect(endErrorFrom(409, { error: "busy" })).toBe("busy")
  expect(endErrorFrom(409, { error: "changed" })).toBe("changed")
  expect(endErrorFrom(404, { error: "not_found" })).toBe("not_found")
  expect(endErrorFrom(502, { error: "engine_failed" })).toBe("engine")
  expect(endErrorFrom(500, null)).toBe("engine")
})
