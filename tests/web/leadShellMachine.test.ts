import { expect, test } from "vitest"
import { canvasTap, chatReachable, escapeIsOurs, headerButtonLabel, nextView, railHidden, ringsOpen, shellForward, shellSpeed, START_VIEW, WORKING_SPEED, type ShellEvent, type ShellView } from "../../web/src/leadShell/leadShellMachine.js"

const run = (events: ShellEvent[], from: ShellView = START_VIEW): ShellView => events.reduce(nextView, from)

test("lead shell: starts in the chat", () => {
  expect(START_VIEW).toBe("chat")
})

test("lead shell: the header button brings the shell forward and back", () => {
  expect(run(["headerButton"])).toBe("shell")
  expect(run(["headerButton", "headerButton"])).toBe("chat")
  expect(run(["headerButton", "tapShell", "headerButton"])).toBe("chat")
})

test("lead shell: idle time brings the shell forward, never back and never out of the rings", () => {
  expect(run(["idle"])).toBe("shell")
  expect(run(["idle", "idle"])).toBe("shell")
  expect(nextView("exploded", "idle")).toBe("exploded")
})

test("lead shell: a tap on the shell opens the rings; a tap on the rings folds them", () => {
  expect(run(["headerButton", "tapShell"])).toBe("exploded")
  expect(run(["headerButton", "tapShell", "tapRings"])).toBe("shell")
})

test("lead shell: taps on the shell do nothing in the chat", () => {
  expect(run(["tapShell"])).toBe("chat")
  expect(run(["tapRings"])).toBe("chat")
  expect(canvasTap("chat")).toBeNull()
})

test("lead shell: back, Esc and opening a space return to the chat from any view", () => {
  for (const from of ["chat", "shell", "exploded"] as const) {
    expect(nextView(from, "back")).toBe("chat")
    expect(nextView(from, "escape")).toBe("chat")
    expect(nextView(from, "openSpace")).toBe("chat")
  }
})

test("lead shell: Esc belongs to the machine only away from the chat", () => {
  expect(escapeIsOurs("chat")).toBe(false)
  expect(escapeIsOurs("shell")).toBe(true)
  expect(escapeIsOurs("exploded")).toBe(true)
})

test("lead shell: what each view shows", () => {
  expect([shellForward("chat"), shellForward("shell"), shellForward("exploded")]).toEqual([false, true, true])
  expect([ringsOpen("chat"), ringsOpen("shell"), ringsOpen("exploded")]).toEqual([false, false, true])
  expect([chatReachable("chat"), chatReachable("shell"), chatReachable("exploded")]).toEqual([true, false, false])
  expect(canvasTap("shell")).toBe("tapShell")
  expect(canvasTap("exploded")).toBe("tapRings")
})

test("lead shell: the header button says what it does", () => {
  expect(headerButtonLabel("chat")).toBe("Show the shell")
  expect(headerButtonLabel("shell")).toBe("Back to chat")
  expect(headerButtonLabel("exploded")).toBe("Back to chat")
})

test("lead shell: the background shell is a little quicker while the lead works", () => {
  expect(shellSpeed(false)).toBe(1)
  expect(shellSpeed(true)).toBe(WORKING_SPEED)
  expect(WORKING_SPEED).toBeGreaterThan(1)
  expect(WORKING_SPEED).toBeLessThan(2)
})

test("lead shell: a request to show the rings opens them from any view", () => {
  for (const from of ["chat", "shell", "exploded"] as const) expect(nextView(from, "showRings")).toBe("exploded")
})

test("lead shell: the projects rail is hidden in the shell and its rings, and back on every way out", () => {
  expect(railHidden("chat")).toBe(false)
  expect(railHidden("shell")).toBe(true)
  expect(railHidden("exploded")).toBe(true)
  for (const from of ["shell", "exploded"] as const) {
    for (const out of ["back", "escape", "openSpace", "headerButton"] as const) expect(railHidden(nextView(from, out))).toBe(false)
  }
})
