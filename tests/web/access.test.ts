import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, expect, test, vi } from "vitest"
import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import { accessErrorOf, accessText, REFUSED_TEXT } from "../../web/src/access.js"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

test("on the PC a 403 means signed out; on a device that is a 401, and a 403 is a refusal", () => {
  expect(accessErrorOf(403, false)).toBe("signed_out")
  expect(accessErrorOf(401, false)).toBeNull()
  expect(accessErrorOf(401, true)).toBe("signed_out")
  expect(accessErrorOf(403, true)).toBe("refused")
  expect(accessErrorOf(500, true)).toBeNull()
})

test("a device is told to pair again, never to open a terminal", () => {
  expect(accessText(false).signed_out).toBe(SIGNED_OUT_TEXT)
  expect(accessText(true)).toEqual({ signed_out: "You're signed out. Pair again from the computer.", refused: REFUSED_TEXT })
})

async function onDevice(status: number, body: unknown) {
  vi.stubGlobal("document", { documentElement: { dataset: { got6Mode: "phone" } } })
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }))
  vi.resetModules()
  const api = await import("../../web/src/api.js")
  const { UPLOAD_ERRORS } = await import("../../web/src/attachments.js")
  return { api, UPLOAD_ERRORS }
}

test("a photo refused on a device does not read as signed out", async () => {
  const { api, UPLOAD_ERRORS } = await onDevice(403, { error: "forbidden" })
  const result = await api.uploadImage(new Blob(["x"]))
  expect(result).toEqual({ ok: false, error: "refused" })
  expect(UPLOAD_ERRORS.refused).toBe(REFUSED_TEXT)
  expect(UPLOAD_ERRORS.signed_out).toContain("Pair again")
  expect(await api.sendMessage("w1:p1", "hi", null)).toEqual({ ok: false, error: "refused" })
  // Not a lost session: the app keeps polling.
  expect(await api.fetchState()).toBeNull()
})

test("a folder refused on a device keeps its own reason", async () => {
  const { api } = await onDevice(403, { error: "outside_on_pc" })
  expect(await api.attachRepo("w1", "/srv/shop", true)).toEqual({ ok: false, error: "outside_on_pc" })
})

test("no module decides signed out on its own", () => {
  const root = path.join(import.meta.dirname, "../../web/src")
  const own = readdirSync(root).filter((file) => /\.tsx?$/.test(file) && file !== "access.ts" && /SIGNED_OUT_(STATUS|TEXT)|Open Got6 from the terminal/.test(readFileSync(path.join(root, file), "utf8")))
  expect(own).toEqual([])
})
