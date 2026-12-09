import { expect, test } from "vitest"
import { isUpdateView, MANUAL_UPDATE_MESSAGE, NPM_UPDATE_MESSAGE, type UpdateView } from "../../src/shared/update.js"
import { NOTE_HIDDEN, updateNotice, WHATS_NEW_HREF, type Notice } from "../../web/src/updateNoticeText.js"

const VIEW: UpdateView = { buildId: "b1", channel: "stable", available: true, current: "v1.0.0", next: "v1.1.0", mode: "app", phase: "idle", held: 0, error: null }
const words = (notice: Notice | null): string[] => notice?.parts.map((part) => part.text) ?? []

test("a new version: What's new and Update; Later hides that version only", () => {
  const notice = updateNotice(VIEW, "b1", null)
  expect(words(notice)).toEqual(["New version v1.1.0", "What's new", "Update", "Later"])
  expect(notice?.parts[1]).toEqual({ kind: "link", text: "What's new", href: WHATS_NEW_HREF })
  expect(updateNotice(VIEW, "b1", "v1.1.0")).toBeNull()
  expect(updateNotice({ ...VIEW, next: "v1.2.0" }, "b1", "v1.1.0")).not.toBeNull()
  expect(updateNotice({ ...VIEW, available: false }, "b1", null)).toBeNull()
})

test("an unsupervised run gets no Update button", () => {
  expect(words(updateNotice({ ...VIEW, mode: "manual" }, "b1", null))).toEqual(["New version v1.1.0", "What's new", MANUAL_UPDATE_MESSAGE, "Later"])
})

test("waiting and updating say prompts are held", () => {
  expect(words(updateNotice({ ...VIEW, phase: "waiting", held: 2 }, "b1", null))).toEqual(["Updating once no agent or helper is working. New prompts are held until it is done (2 held).", "Cancel"])
  expect(words(updateNotice({ ...VIEW, phase: "updating" }, "b1", null))).toEqual(["Updating Got6… New prompts are held until it is done."])
  expect(words(updateNotice({ ...VIEW, phase: "restarting" }, "b1", null))).toEqual(["Restarting Got6…"])
})

test("a failure shows the error and how to update by hand", () => {
  const notice = updateNotice({ ...VIEW, phase: "failed", error: "pnpm build failed" }, "b1", null)
  expect(notice?.tone).toBe("error")
  expect(words(notice)[0]).toBe(`The update failed: pnpm build failed. Got6 is still on the old version. ${MANUAL_UPDATE_MESSAGE}`)
  expect(notice?.parts[1]).toEqual({ kind: "button", text: "Dismiss", action: "cancel" })
})

test("a new build id after a reconnect asks for a reload", () => {
  expect(updateNotice({ ...VIEW, buildId: "b2", available: false }, "b1", null)).toEqual({ tone: "info", parts: [{ kind: "text", text: "Got6 was updated." }, { kind: "button", text: "Reload", action: "reload" }] })
  expect(updateNotice({ ...VIEW, available: false }, null, null)).toBeNull()
})

test("no view or a bad one shows nothing", () => {
  expect(updateNotice(undefined, null, null)).toBeNull()
  expect(updateNotice({ ...VIEW, phase: "odd" }, "b1", null)).toBeNull()
})

test("a standing note (a data folder that could not move) shows when nothing else does, and can be dismissed", () => {
  const note = "Could not save the data folder note."
  const quiet = { ...VIEW, available: false, note }
  expect(words(updateNotice(quiet, "b1", null))).toEqual([note, "Dismiss"])
  expect(updateNotice(quiet, "b1", NOTE_HIDDEN)).toBeNull()
  expect(words(updateNotice({ ...VIEW, note }, "b1", null))).toEqual(["New version v1.1.0", "What's new", "Update", "Later"])
  expect(updateNotice({ ...VIEW, available: false }, "b1", null)).toBeNull()
})

test("an npm install is told to update with npm", () => {
  const npm: UpdateView = { ...VIEW, mode: "manual", source: "npm" }
  expect(words(updateNotice(npm, "b1", null))).toEqual(["New version v1.1.0", "What's new", NPM_UPDATE_MESSAGE, "Later"])
  expect(words(updateNotice({ ...npm, phase: "failed", error: "x" }, "b1", null))[0]).toBe(`The update failed: x. Got6 is still on the old version. ${NPM_UPDATE_MESSAGE}`)
})

test("the view's source is optional and checked", () => {
  expect(isUpdateView({ ...VIEW, source: "npm" })).toBe(true)
  expect(isUpdateView({ ...VIEW, source: "checkout" })).toBe(true)
  expect(isUpdateView({ ...VIEW, source: "other" })).toBe(true)
  expect(isUpdateView({ ...VIEW, source: "zip" })).toBe(false)
})
