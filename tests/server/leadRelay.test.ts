import { expect, test } from "vitest"
import { createLeadRelay, RELAY_MARK_MS } from "../../src/server/lead/leadRelay.js"
import { SETTING_DEFAULTS, checkSettingValue } from "../../src/shared/got6Settings.js"
import { relayModelArgs } from "../../src/server/engine/adapters.js"

test("the relay model is off by default and takes only off or a model alias", () => {
  expect(SETTING_DEFAULTS.leadRelayModel).toBe("off")
  expect(checkSettingValue("leadRelayModel", "sonnet")).toBe("sonnet")
  expect(checkSettingValue("leadRelayModel", "gpt")).toBeNull()
})

test("a nudge marks the lead's next run once; the owner's message after it is not a relay", () => {
  let now = 1_000
  const relay = createLeadRelay(() => now)
  expect(relay.take("p1")).toBe(false)
  relay.mark("p1")
  expect(relay.take("p2")).toBe(false)
  expect(relay.take("p1")).toBe(true)
  expect(relay.take("p1")).toBe(false)
})

test("a mark that no run took goes stale", () => {
  let now = 1_000
  const relay = createLeadRelay(() => now)
  relay.mark("p1")
  now += RELAY_MARK_MS + 1
  expect(relay.take("p1")).toBe(false)
})

test("relay args: none when off, the kind's own model arguments otherwise, and none for a kind without models", () => {
  expect(relayModelArgs("claude", "off")).toEqual([])
  expect(relayModelArgs("claude", "sonnet")).toEqual(["--model", "claude-sonnet-5-5"])
  expect(relayModelArgs("claude", "nonsense")).toEqual([])
  expect(relayModelArgs("kimi", "sonnet")).toEqual([])
})
