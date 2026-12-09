import { afterEach, expect, test, vi } from "vitest"
import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import { delegateErrorText, modelErrorText } from "../../web/src/agentControls.js"
import { setDelegate, switchModel } from "../../web/src/agentApi.js"
import { agentRenameErrorText } from "../../web/src/agentRename.js"
import { closeSpace, createSpace, endAgent, fetchState, react, renameAgent, renameSpace, saveDisplayName, sendMessage, startAgent } from "../../web/src/api.js"
import { bannerText, ENGINE_DOWN_TEXT } from "../../web/src/bannerText.js"
import { askStandup, standupErrorText } from "../../web/src/standup.js"
import { sendErrorText } from "../../web/src/sendErrors.js"
import { renameErrorText } from "../../web/src/spaceManage.js"

afterEach(() => {
  vi.unstubAllGlobals()
})

function answer(status: number, body: unknown = { error: "forbidden" }): void {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }))
}

test("every action refused with 403 reports signed_out, not a Got6 problem", async () => {
  answer(403)
  const results = await Promise.all([
    sendMessage("w1:p1", "hi", null),
    react("m1", "👍"),
    startAgent("w1", "fresh", "claude", false),
    createSpace("garden", null),
    endAgent("w1:p1", "alpha"),
    renameSpace("w1", "garden"),
    renameAgent("w1:p1", "fixer"),
    closeSpace("w1", "alpha"),
    saveDisplayName("Ada"),
    switchModel("w1:p1", { model: "opus" }, "alpha"),
    setDelegate("w1:p1", true),
    askStandup("w1", null),
  ])
  for (const result of results) expect(result).toEqual({ ok: false, error: "signed_out" })
})

test("the state poll tells a lost session apart from an unreachable server", async () => {
  answer(403)
  expect(await fetchState()).toBe("signed_out")
  answer(500)
  expect(await fetchState()).toBeNull()
  vi.stubGlobal("fetch", async () => {
    throw new Error("offline")
  })
  expect(await fetchState()).toBeNull()
})

test("signed_out reads the same everywhere", () => {
  expect(sendErrorText("signed_out", "alpha")).toBe(SIGNED_OUT_TEXT)
  expect(modelErrorText("alpha", "signed_out")).toBe(SIGNED_OUT_TEXT)
  expect(delegateErrorText("alpha", "signed_out")).toBe(SIGNED_OUT_TEXT)
  expect(standupErrorText("signed_out")).toBe(SIGNED_OUT_TEXT)
  expect(agentRenameErrorText("signed_out")).toBe(SIGNED_OUT_TEXT)
  expect(renameErrorText("signed_out")).toBe(SIGNED_OUT_TEXT)
  expect(SIGNED_OUT_TEXT).toBe("Got6 is not signed in here. Run got6 open in a terminal (or got6, if it is not running), then reload.")
})

test("the banner shows the signed-out line instead of retrying", () => {
  expect(bannerText({ signedOut: true, reachable: false, engineUp: false })).toBe(SIGNED_OUT_TEXT)
  expect(bannerText({ signedOut: false, reachable: false, engineUp: true })).toBe("Can't reach Got6. Retrying…")
  expect(bannerText({ signedOut: false, reachable: true, engineUp: false })).toBe(ENGINE_DOWN_TEXT)
  expect(bannerText({ signedOut: false, reachable: true, engineUp: true })).toBeNull()
  expect(ENGINE_DOWN_TEXT).toBe("The engine is not running")
})
