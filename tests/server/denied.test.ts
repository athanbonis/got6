import { readFileSync } from "node:fs"
import Fastify from "fastify"
import { expect, test } from "vitest"
import { deniedAction, MAX_ACTION_NAME } from "../../src/server/engine/deniedAction.js"
import { deniedNote, type DeniedCall } from "../../src/server/engine/deniedNote.js"
import { GUARD_UNREACHABLE, rememberRefusal } from "../../src/server/engine/claude/refusals.js"
import { claudePermissionAnswer, parseClaudeLine } from "../../src/server/engine/claude/claudeHeadless.js"
import { QUEUE_HOOK_ROUTE, registerQueueHookRoutes } from "../../src/server/engine/claude/queueHookRoutes.js"
import { GUARD_HOOK_ROUTE, registerWorktreeHookRoutes } from "../../src/server/engine/claude/worktreeHookRoutes.js"
import { QUEUE_REFUSED } from "../../src/server/gates/commandQueue.js"
import { newRunState, stepRun, type RunInput } from "../../src/server/engine/headless.js"
import { DENIED_BY_OWNER, DENIED_TIMEOUT, DENIED_TOO_MANY } from "../../src/server/permissions/permissions.js"

const LEAD = { lead: true, product: "Claude Code" }
const AGENT = { lead: false, product: "Claude Code" }
const call = (over: Partial<DeniedCall> = {}): DeniedCall => ({ toolName: "Bash", by: "agent", nothingRan: true, ...over })

test("one blocked call says who blocked it, what it was and, when certain, that nothing ran", () => {
  const action = "pushing to main on origin"
  expect(deniedNote([call({ action })], LEAD)).toBe("Claude Code blocked the lead from pushing to main on origin. Nothing ran.")
  expect(deniedNote([call({ action, by: "owner" })], LEAD)).toBe("You stopped the lead from pushing to main on origin. Nothing ran.")
  expect(deniedNote([call({ action, by: "got6" })], LEAD)).toBe("Got6 blocked the lead from pushing to main on origin. Nothing ran.")
  expect(deniedNote([call({ action, by: "hook" })], LEAD)).toBe("A hook blocked the lead from pushing to main on origin. Nothing ran.")
  expect(deniedNote([call({ action, by: "timeout" })], LEAD)).toBe("Nobody answered in time, so the lead was stopped from pushing to main on origin. Nothing ran.")
  expect(deniedNote([call({ action, by: undefined })], LEAD)).toBe("The lead was stopped from pushing to main on origin. Nothing ran.")
  expect(deniedNote([call({ action })], AGENT)).toBe("Claude Code blocked this agent from pushing to main on origin. Nothing ran.")
})

test("an action that can't be named falls back to the tool; no proof means no claim", () => {
  expect(deniedNote([call()], LEAD)).toBe("Claude Code blocked one of the lead's tool calls (Bash). Nothing ran.")
  expect(deniedNote([call({ by: "owner" })], LEAD)).toBe("You denied one of the lead's tool calls (Bash). Nothing ran.")
  expect(deniedNote([call({ by: "got6", nothingRan: undefined })], AGENT)).toBe("Got6 blocked one of this agent's tool calls (Bash).")
  expect(deniedNote([call({ by: "hook" })], LEAD)).toBe("A hook blocked one of the lead's tool calls (Bash). Nothing ran.")
  expect(deniedNote([call({ by: "timeout" })], LEAD)).toBe("Nobody answered in time, so one of the lead's tool calls (Bash) was denied. Nothing ran.")
  expect(deniedNote([{ toolName: "Bash" }], LEAD)).toBe("One of the lead's tool calls (Bash) was denied.")
  expect(deniedNote([call()], { lead: false })).toBe("The agent's own program blocked one of this agent's tool calls (Bash). Nothing ran.")
})

test("several calls stay one line and keep different blockers apart", () => {
  expect(deniedNote([call(), call({ toolName: "Edit" })], LEAD)).toBe("Claude Code blocked 2 of the lead's tool calls (Bash, Edit). None of them ran.")
  expect(deniedNote([call({ by: "owner" }), call({ by: "owner" })], LEAD)).toBe("You denied 2 of the lead's tool calls (Bash). None of them ran.")
  expect(deniedNote([call(), call({ by: "owner" }), call({ by: "timeout" }), call({ by: "got6" }), call({ by: "hook" }), { toolName: "Edit" }], LEAD)).toBe(
    "6 of the lead's tool calls were denied (Bash, Edit): 1 by Claude Code, 1 by you, 1 with no answer in time, 1 by Got6, 1 by a hook, 1 unclear.",
  )
  expect(deniedNote(["A", "B", "C", "D", "E"].map((toolName) => call({ toolName })), LEAD)).toBe("Claude Code blocked 5 of the lead's tool calls (A, B, C and 2 more). None of them ran.")
})

test("a tool name is untrusted: hidden characters, line breaks, keys and length are dealt with", () => {
  const note = deniedNote([call({ toolName: `Ba‮sh\n# x ghp_${"a1B2".repeat(8)} ${"y".repeat(300)}` })], LEAD)
  expect(note).not.toMatch(/[‮\n]|ghp_/)
  expect(note.length).toBeLessThan(160)
  expect(deniedNote([call({ toolName: "​" })], LEAD)).toContain("(a tool)")
})

test("plain pushes and PR merges are named", () => {
  const named: [string, string][] = [
    ["git push origin main", "pushing to main on origin"],
    ["git push", "pushing with git"],
    ["git push origin", "pushing to origin"],
    ["git push origin HEAD", "pushing to origin"],
    ["git -C /home/me/repo push -u origin feat/x", "pushing to feat/x on origin"],
    ["git push origin HEAD:refs/heads/main", "pushing to main on origin"],
    ["git push --force-with-lease origin main", "force-pushing to main on origin"],
    ["git push -f origin main", "force-pushing to main on origin"],
    ["git push origin +main", "force-pushing to main on origin"],
    ["git push --delete origin old", "deleting old on origin"],
    ["git push origin :old", "deleting old on origin"],
    ["gh pr merge 142 --squash", "merging PR #142"],
    ["gh pr merge 142 --repo athanbonis/got6 --squash --delete-branch", "merging PR #142 in athanbonis/got6"],
  ]
  for (const [command, action] of named) expect(deniedAction(command), command).toBe(action)
})

test("anything not plain is not named", () => {
  const key = `ghp_${"a1B2".repeat(8)}`
  for (const command of [
    "git push origin main && rm -rf x", "git push origin main; ls", "git push origin main | cat", "git push origin main 2>&1", "git push origin $(cat b)", "git push origin `b`", "git push origin $B",
    'git push "origin" main', "git push origin ma\\in", "git push origin main\nls", "git push --dry-run origin main", "git push --mirror origin", "git push origin a b", "git -c x=y push origin main", "git commit -m x", "npm test", "",
    "GH_TOKEN=abc git push origin main", `git push origin ${key}`, `git push https://me:${key}@github.com/o/r.git main`, "git push https://me:pw@host/r main", "git push git@github.com:o/r.git main", "git push origin token=abc",
    "git push origin 0123456789abcdef0123456789abcdef", "git push origin Ab3dEf6hIj9kLm2nOp5qRs8t", `git push origin ${"b".repeat(MAX_ACTION_NAME + 1)}`, "git push origin m‮ain", "git push --delete origin", "git push origin :",
    "gh pr merge", "gh pr merge feature", "gh pr merge 1 --body secret", "gh pr merge 1 --repo https://me:pw@h/o/r", "gh pr close 1",
  ])
    expect(deniedAction(command), command).toBeNull()
})

// Lines as Claude Code 2.1.348 wrote them (seen 2026-12-16), texts shortened.
const refused = (id: string, content: string, meta: Record<string, unknown> | null) =>
  JSON.stringify({ type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", content, is_error: true, tool_use_id: id }] }, ...(meta === null ? {} : { tool_result_meta: [{ id, ...meta }] }) })
const AUTO = { non_execution_kind: "automode-blocked", refused_by: "auto_mode", permission_decision: { decision: "reject", source: "config", reason_type: "classifier" } }
const RULE = { non_execution_kind: "permission-rule", refused_by: "rule", permission_decision: { decision: "reject", source: "config", reason_type: "subcommandResults" } }
const HOOK = { non_execution_kind: "permission-rule", refused_by: "hook", permission_decision: { decision: "reject", source: "hook", reason_type: "hook" } }
const ANSWER = { non_execution_kind: "permission-rule", permission_decision: { decision: "reject", source: "user_reject" } }

function noteOf(lines: string[], command: string, ids = ["t1"], extra: Record<string, unknown> = {}): string | undefined {
  const end = JSON.stringify({ type: "result", subtype: "success", is_error: false, uuid: "r1", session_id: "s1", result: "", permission_denials: ids.map((id) => ({ tool_name: "Bash", tool_use_id: id, tool_input: { command }, ...extra })) })
  let state = newRunState(null, true, LEAD)
  const notes: string[] = []
  for (const event of [...lines, end].flatMap(parseClaudeLine) as RunInput[]) {
    const next = stepRun(state, event)
    state = next.state
    for (const out of next.out) if (out.kind === "note") notes.push(out.text)
  }
  expect(notes.length).toBeLessThanOrEqual(1)
  return notes[0]
}

test("Claude's own lines: auto mode and a deny rule are Claude Code's block", () => {
  expect(noteOf([refused("t1", "Permission for this action was denied", AUTO)], "git push --force origin main")).toBe("Claude Code blocked the lead from force-pushing to main on origin. Nothing ran.")
  expect(noteOf([refused("t1", "Permission to use Bash has been denied.", RULE)], "git push origin main")).toBe("Claude Code blocked the lead from pushing to main on origin. Nothing ran.")
  // Auto mode could not check it: the result's own field says so.
  expect(noteOf([], "npm test", ["t1"], { auto_mode_unchecked: "no_verdict" })).toBe("Claude Code blocked one of the lead's tool calls (Bash).")
})

test("Got6's answers and hooks are told apart from Claude Code's and from the owner's own hooks", () => {
  const answered = (reason: string, by: Parameters<typeof claudePermissionAnswer>[2]) => {
    claudePermissionAnswer(false, reason, by)
    return noteOf([refused("t1", reason, ANSWER)], "npm test")
  }
  expect(answered(DENIED_BY_OWNER, "owner")).toBe("You denied one of the lead's tool calls (Bash). Nothing ran.")
  expect(answered(DENIED_TIMEOUT, "timeout")).toBe("Nobody answered in time, so one of the lead's tool calls (Bash) was denied. Nothing ran.")
  expect(answered(DENIED_TOO_MANY, "got6")).toBe("Got6 blocked one of the lead's tool calls (Bash). Nothing ran.")
  rememberRefusal("Enter your worktree first.", "got6")
  expect(noteOf([refused("t1", "PreToolUse:Bash hook error: Enter your worktree first.", HOOK)], "npm test")).toBe("Got6 blocked one of the lead's tool calls (Bash). Nothing ran.")
  expect(noteOf([refused("t1", `PreToolUse:Bash hook error: ${GUARD_UNREACHABLE}`, HOOK)], "npm test")).toBe("Got6 blocked one of the lead's tool calls (Bash). Nothing ran.")
  expect(noteOf([refused("t1", "PreToolUse:Bash hook error: Not on Fridays.", HOOK)], "npm test")).toBe("A hook blocked one of the lead's tool calls (Bash). Nothing ran.")
})

test("without proof nobody is blamed and nothing is claimed about what ran", () => {
  expect(noteOf([], "npm test")).toBe("One of the lead's tool calls (Bash) was denied.")
  expect(noteOf([refused("t1", "No.", null)], "npm test")).toBe("One of the lead's tool calls (Bash) was denied.")
  expect(noteOf([refused("t1", "No.", { non_execution_kind: "user-rejected", permission_decision: { decision: "reject", source: "config" } })], "npm test")).toBe("One of the lead's tool calls (Bash) was denied. Nothing ran.")
  expect(noteOf([refused("t1", "x", { non_execution_kind: "interrupted" })], "npm test")).toBe("One of the lead's tool calls (Bash) was denied.")
  // Evidence for a call that is not among the denials makes no note.
  expect(noteOf([refused("t9", "x", AUTO)], "npm test", [])).toBeUndefined()
})

test("a secret in the command never reaches the note", () => {
  const key = `ghp_${"a1B2".repeat(8)}`
  for (const command of [`git push https://me:${key}@github.com/o/r.git main`, `GH_TOKEN=${key} git push origin main`, `curl -H 'Authorization: Bearer ${key}' https://x.example/?token=hunter2`])
    expect(noteOf([refused("t1", `denied: ${command}`, AUTO)], command)).toBe("Claude Code blocked one of the lead's tool calls (Bash). Nothing ran.")
})

test("the guard hook's own offline reason is the one Got6 knows", () => {
  expect(readFileSync(new URL("../../src/hook/guard-hook.mjs", import.meta.url), "utf8")).toContain(`const UNREACHABLE = "${GUARD_UNREACHABLE}"`)
})

test("what the hook routes refuse is known as Got6's or the owner's", async () => {
  const app = Fastify()
  const headers = { "x-hook-token": "hook" }
  const denied = (reason: string) => noteOf([refused("t1", `PreToolUse:Bash hook error: ${reason}`, HOOK)], "npm test")
  let why: keyof typeof QUEUE_REFUSED = "cancelled"
  const queue = { acquire: async () => ({ granted: false, reason: why }), release: () => {}, cancel: () => false } as unknown as Parameters<typeof registerQueueHookRoutes>[1]["queue"]
  const deferred = { guard: async () => "Route test: enter your worktree first.", enter: async () => null } as unknown as Parameters<typeof registerWorktreeHookRoutes>[1]["deferred"]
  registerQueueHookRoutes(app, { hookToken: "hook", queue, enabled: () => true })
  registerWorktreeHookRoutes(app, { hookToken: "hook", deferred })

  const guard = await app.inject({ method: "POST", url: GUARD_HOOK_ROUTE, headers, payload: { paneId: "p1", cwd: "/r", action: { kind: "command", shell: "bash", command: "rm x" } } })
  expect(denied(guard.json().deny)).toBe("Got6 blocked one of the lead's tool calls (Bash). Nothing ran.")
  for (const [reason, note] of [["cancelled", "You denied one of the lead's tool calls (Bash). Nothing ran."], ["timeout", "Got6 blocked one of the lead's tool calls (Bash). Nothing ran."]] as const) {
    why = reason
    const reply = await app.inject({ method: "POST", url: QUEUE_HOOK_ROUTE, headers, payload: { event: "acquire", paneId: "p1", callId: "c1", command: "pnpm test" } })
    expect(denied(reply.json().deny)).toBe(note)
  }
  await app.close()
})
