import { expect, test } from "vitest"
import { mayOpenBrowser } from "../../src/server/cli/browserOpen.js"

test("--no-open never opens a browser", () => {
  expect(mayOpenBrowser(false, "darwin", {})).toBe(false)
  expect(mayOpenBrowser(false, "linux", { DISPLAY: ":0" })).toBe(false)
})

test("a start from systemd never opens a browser, even with a display", () => {
  expect(mayOpenBrowser(true, "linux", { DISPLAY: ":0", INVOCATION_ID: "abc" })).toBe(false)
})

test("Linux opens one only with a graphical session", () => {
  expect(mayOpenBrowser(true, "linux", {})).toBe(false)
  expect(mayOpenBrowser(true, "linux", { DISPLAY: "" })).toBe(false)
  expect(mayOpenBrowser(true, "linux", { DISPLAY: ":0" })).toBe(true)
  expect(mayOpenBrowser(true, "linux", { WAYLAND_DISPLAY: "wayland-1" })).toBe(true)
})

test("macOS and Windows open one from a terminal", () => {
  expect(mayOpenBrowser(true, "darwin", {})).toBe(true)
  expect(mayOpenBrowser(true, "win32", {})).toBe(true)
})
