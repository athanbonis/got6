import { expect, test } from "vitest"
import { agentConnectorsText, connectorsLine, foundText } from "../../src/server/lead/leadConnectors.js"
import type { ConnectionsFacts, Found } from "../../src/shared/connections.js"

const reported: ConnectionsFacts = { label: "Claude", learns: "reported" }
const unknown: ConnectionsFacts = { label: "Codex", learns: "unknown" }
const none: ConnectionsFacts = { label: "Kimi Code", learns: "none" }
const blocked: ConnectionsFacts = { label: "Grok", learns: "reported", blocked: { sources: ["slack"], hint: "" } }
const mixed: Found[] = [{ source: "slack", state: "connected" }, { source: "gmail", state: "connected" }, { source: "calendar", state: "connecting" }, { source: "jira", state: "needs_auth" }]

test("found text: ready first, then still connecting, then needs sign-in; none when nothing is ready", () => {
  expect(foundText(mixed)).toBe("Slack, Gmail; still connecting: Calendar; needs sign-in: Jira")
  expect(foundText([])).toBe("none")
  expect(foundText([{ source: "slack", state: "connected" }], ["slack"])).toBe("none")
})

test("each agent's line shows its own connectors, or why they aren't known", () => {
  expect(agentConnectorsText(reported, mixed)).toBe(" · connectors: Slack, Gmail; still connecting: Calendar; needs sign-in: Jira")
  expect(agentConnectorsText(reported, null)).toBe(" · connectors: not reported yet")
  expect(agentConnectorsText(unknown, null)).toBe(" · connectors: not known")
  expect(agentConnectorsText(none, null)).toBe("")
  expect(agentConnectorsText(null, mixed)).toBe("")
  expect(agentConnectorsText(blocked, [{ source: "slack", state: "connected" }])).toBe(" · connectors: none")
})

test("the lead is told its own connectors, that its helpers share them, or that they are off", () => {
  expect(connectorsLine({ lead: { off: false, found: mixed }, kinds: [{ facts: reported }] })).toBe("Connectors: yours: Slack, Gmail; still connecting: Calendar; needs sign-in: Jira; your own helpers share yours. Each agent's line shows its own.")
  expect(connectorsLine({ lead: { off: null, found: null }, kinds: [] })).toBe("Connectors: yours are not reported yet; your own helpers share yours. Each agent's line shows its own.")
  expect(connectorsLine({ lead: { off: true, found: [] }, kinds: [] })).toMatch(/^Connectors: you have none \(Lead uses my connectors is off in Settings\), and neither do your own helpers/)
})

test("a warning about Got6's own environment is passed on", () => {
  const warned: ConnectionsFacts = { ...reported, warning: () => "Turned off in Got6's environment." }
  expect(connectorsLine({ lead: { off: false, found: [] }, kinds: [{ facts: warned }, { facts: reported }] })).toMatch(/Each agent's line shows its own\. Turned off in Got6's environment\.$/)
})
