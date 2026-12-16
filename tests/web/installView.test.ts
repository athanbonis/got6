import { expect, test } from "vitest"
import { DONE_FOR_MS, createReturnWatch, elapsed, installUi, lastLines, shouldRecheck, startErrorFor, startErrorText } from "../../web/src/installView.js"
import { IDLE_INSTALL, type InstallPlanView, type InstallState, type InstallView } from "../../src/shared/install.js"

const run = (tool: "claude" | "codex" | "agy"): InstallPlanView => ({ tool, mode: "run", command: `install ${tool}`, why: null, link: "https://example.test", edits: "It may edit your shell file." })
const view = (job: Partial<InstallState> = {}, plans = [run("claude"), run("codex"), run("agy")]): InstallView => ({ plans, job: { ...IDLE_INSTALL, ...job } })
const NOW = 1_000_000

test("nothing is shown on a device, or before the server answered", () => {
  expect(installUi(view(), "claude", true, false, NOW)).toEqual({ kind: "none" })
  expect(installUi(null, "claude", true, true, NOW)).toEqual({ kind: "none" })
  expect(installUi(view(), "git", true, true, NOW)).toEqual({ kind: "none" })
})

test("a missing tool is offered with its exact command; one that is there is not", () => {
  expect(installUi(view(), "codex", true, true, NOW)).toEqual({ kind: "offer", command: "install codex", edits: "It may edit your shell file.", blocked: null, note: null })
  expect(installUi(view(), "codex", false, true, NOW)).toEqual({ kind: "none" })
})

test("while one installs, the others wait and the running one shows progress", () => {
  const busy = view({ tool: "claude", phase: "running", startedAt: 5, output: "a\nb" })
  expect(installUi(busy, "claude", true, true, NOW)).toEqual({ kind: "running", output: "a\nb", startedAt: 5 })
  expect(installUi(busy, "codex", true, true, NOW)).toMatchObject({ kind: "offer", blocked: "Another install is running." })
})

test("a failed install keeps the reason and offers another try, only while the tool is missing", () => {
  const failed = view({ tool: "codex", phase: "failed", endedAt: 9, reason: "The download failed. Check your network.", output: "x" })
  expect(installUi(failed, "codex", true, true, NOW)).toMatchObject({ kind: "ended", how: "failed", reason: "The download failed. Check your network.", command: "install codex" })
  expect(installUi(failed, "codex", false, true, NOW)).toEqual({ kind: "none" })
  expect(installUi(failed, "claude", true, true, NOW)).toMatchObject({ kind: "offer" })
  expect(installUi(view({ tool: "codex", phase: "cancelled", reason: "You stopped it." }), "codex", true, true, NOW)).toMatchObject({ kind: "ended", how: "cancelled" })
})

test("done leads to sign-in for a while, whatever the check says", () => {
  const done = view({ tool: "agy", phase: "done", endedAt: NOW - 1000 })
  expect(installUi(done, "agy", false, true, NOW)).toEqual({ kind: "done" })
  expect(installUi(done, "agy", true, true, NOW + DONE_FOR_MS)).toMatchObject({ kind: "offer" })
})

test("an interrupted install says so beside the offer", () => {
  expect(installUi(view({ tool: "claude", phase: "interrupted", reason: "x" }), "claude", true, true, NOW)).toMatchObject({ kind: "offer", note: expect.stringContaining("interrupted") })
})

test("a command Got6 will not run is copied with why, or only linked", () => {
  const copy: InstallPlanView = { ...run("claude"), mode: "copy", why: "This needs curl, which is not installed. Install it first, then run this." }
  expect(installUi(view({}, [copy]), "claude", true, true, NOW)).toMatchObject({ kind: "copy", command: "install claude", why: copy.why })
  const link: InstallPlanView = { ...run("claude"), mode: "link", command: null, why: "No official installer for this system." }
  expect(installUi(view({}, [link]), "claude", true, true, NOW)).toEqual({ kind: "link", why: link.why, link: "https://example.test" })
})

test("the tool is checked again when an install ends, never otherwise", () => {
  const running = view({ tool: "claude", phase: "running" })
  expect(shouldRecheck(running, view({ tool: "claude", phase: "done" }))).toBe("claude")
  expect(shouldRecheck(running, view({ tool: "claude", phase: "failed" }))).toBe("claude")
  expect(shouldRecheck(running, running)).toBeNull()
  expect(shouldRecheck(null, view({ tool: "claude", phase: "done" }))).toBeNull()
  expect(shouldRecheck(view(), view({ tool: "claude", phase: "failed" }))).toBeNull()
})

test("small text helpers", () => {
  expect(elapsed(null, 1)).toBe("")
  expect(elapsed(0, 5000)).toBe("5s")
  expect(elapsed(0, 125_000)).toBe("2m 05s")
  expect(lastLines("a\n\nb\nc\n", 2)).toBe("b\nc")
})

test("done goes away once the check knows the account is signed in", () => {
  const done = view({ tool: "claude", phase: "done", endedAt: NOW - 1000 })
  expect(installUi(done, "claude", false, true, NOW, false)).toEqual({ kind: "done" })
  expect(installUi(done, "claude", false, true, NOW, true)).toEqual({ kind: "none" })
})

test("a start that did not go out says why in one short line; only a real refusal blames the device", () => {
  expect(startErrorText("network", "codex")).toMatch(/reach Got6/)
  expect(startErrorText("refused", "codex")).toMatch(/PC/)
  expect(startErrorText("busy", "codex")).toMatch(/Another install/)
  expect(startErrorText("not_run", "codex")).toMatch(/could not be started/)
  expect(startErrorText("failed", "codex")).toMatch(/could not be started/)
  expect(startErrorText("failed", "codex")).not.toMatch(/PC/)
  expect(startErrorText("already", "codex")).toBe("Something named codex is already there, so Got6 won't install over it.")
})

test("after a sign-in window opened, the tool is checked once when the owner returns", () => {
  const watch = createReturnWatch()
  expect(watch.back()).toEqual([])
  watch.opened("codex")
  expect(watch.back()).toEqual([])
  watch.away()
  expect(watch.back()).toEqual(["codex"])
  watch.away()
  expect(watch.back()).toEqual([])
  const again = createReturnWatch()
  again.away()
  again.opened("agy")
  expect(again.back()).toEqual([])
})

test("only a 403 is a refusal; a 500 or a lost session is a plain failure; known codes keep their meaning", () => {
  expect(startErrorFor(403, { error: "host_only" })).toBe("refused")
  expect(startErrorFor(403, { error: "owner_only" })).toBe("refused")
  expect(startErrorFor(500, { error: "boom" })).toBe("failed")
  expect(startErrorFor(401, null)).toBe("failed")
  expect(startErrorFor(409, { error: "already" })).toBe("already")
  expect(startErrorFor(409, { error: "busy" })).toBe("busy")
  expect(startErrorFor(409, { error: "not_run" })).toBe("not_run")
})
