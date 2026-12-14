import { expect, test } from "vitest"
import { connectorsLine } from "../../src/server/lead/leadConnectors.js"
import type { ConnectionsFacts } from "../../src/shared/connections.js"

const reported: ConnectionsFacts = { label: "Claude", learns: "reported" }
const unknown: ConnectionsFacts = { label: "Codex", learns: "unknown" }
const none: ConnectionsFacts = { label: "Kimi Code", learns: "none" }
const blocked: ConnectionsFacts = { label: "Grok", learns: "reported", blocked: { sources: ["slack"], hint: "" } }

test("a trimmed lead is told it has none and which agents have what", () => {
  const line = connectorsLine({
    leadTrimmed: true,
    kinds: [
      { facts: reported, found: [{ source: "slack", state: "connected" }, { source: "gmail", state: "connected" }, { source: "calendar", state: "connecting" }, { source: "jira", state: "needs_auth" }] },
      { facts: unknown, found: null },
      { facts: none, found: null },
    ],
  })
  expect(line).toBe("Connectors: you have none (Trimmed lead is on in Settings), and neither do your own helpers (they share your setup), so hand connector work to a Got6 agent that has it. Agents: Claude: Slack, Gmail; still connecting: Calendar; needs sign-in: Jira · Codex: not known.")
})

test("an untrimmed or unknown lead, kinds not reported yet, none at all, and blocked sources", () => {
  expect(connectorsLine({ leadTrimmed: false, kinds: [{ facts: reported, found: null }] })).toBe("Connectors: you have the owner's own. Agents: Claude: not reported yet.")
  expect(connectorsLine({ leadTrimmed: null, kinds: [{ facts: none, found: null }] })).toBe("Connectors: yours are not known. Agents: none known.")
  expect(connectorsLine({ leadTrimmed: true, kinds: [{ facts: reported, found: [] }, { facts: blocked, found: [{ source: "slack", state: "connected" }] }] })).toMatch(/Agents: Claude: none · Grok: none\.$/)
})

test("a warning about Got6's own environment is passed on", () => {
  const warned: ConnectionsFacts = { ...reported, warning: () => "Turned off in Got6's environment." }
  expect(connectorsLine({ leadTrimmed: true, kinds: [{ facts: warned, found: [] }] })).toMatch(/Agents: Claude: none; Turned off in Got6's environment\.\.$/)
})
