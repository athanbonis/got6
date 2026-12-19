import { expect, test } from "vitest"
import { canvasTap, chatReachable, escapeIsOurs, headerButtonLabel, newShellActive, nextView, ringsOpen, shellForward, shellSpeed, START_VIEW, WORKING_SPEED, type ShellEvent, type ShellView } from "../../web/src/leadShell/leadShellMachine.js"

const run = (events: ShellEvent[], from: ShellView = START_VIEW): ShellView => events.reduce(nextView, from)

test("lead shell: starts in the chat", () => {
  expect(START_VIEW).toBe("chat")
})

test("lead shell: the header button brings the shell forward and back", () => {
  expect(run(["headerButton"])).toBe("shell")
  expect(run(["headerButton", "headerButton"])).toBe("chat")
  expect(run(["headerButton", "tapShell", "headerButton"])).toBe("chat")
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

test("lead shell: worn only with the switch on (phone or desktop), past first run and the landing", () => {
  const base = { pref: true, first: false, landing: false }
  expect(newShellActive(base)).toBe(true)
  expect(newShellActive({ ...base, pref: false })).toBe(false)
  expect(newShellActive({ ...base, first: true })).toBe(false)
  expect(newShellActive({ ...base, landing: true })).toBe(false)
})

test("lead shell: a request to show the rings opens them from any view", () => {
  for (const from of ["chat", "shell", "exploded"] as const) expect(nextView(from, "showRings")).toBe("exploded")
})
