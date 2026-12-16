import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { defaultAgentKind, kindChoices, kindOptionLabel } from "../../web/src/agentKind.js"

function prompt(paneId: string, at: string, agentType = "claude"): Message {
  return { id: `${paneId}-${at}`, paneId, workspaceId: paneId.split(":")[0], agentName: "x", agentType, at, kind: "prompt", text: "go", queued: false }
}

test("defaultAgentKind: the type of the space's last messaged supported agent, else the first supported", () => {
  const supported = ["claude", "codex"]
  const messages = [prompt("w1:p1", "2026-01-01T09:00:00Z"), prompt("w1:p2", "2026-01-01T10:00:00Z", "codex"), prompt("w2:p1", "2026-01-01T11:00:00Z")]
  expect(defaultAgentKind("w1", messages, supported)).toBe("codex")
  expect(defaultAgentKind("w1", [prompt("w1:p2", "2026-01-01T10:00:00Z", "other")], supported)).toBe("claude")
  expect(defaultAgentKind("w3", messages, supported)).toBe("claude")
  expect(defaultAgentKind("w1", messages, ["claude"])).toBe("claude")
})

test("defaultAgentKind: nothing installed picks nothing", () => {
  expect(defaultAgentKind("w1", [prompt("w1:p1", "2026-01-01T09:00:00Z")], [])).toBe("")
})

test("kindChoices lists every supported kind, marking which are installed and which are beta", () => {
  const kinds = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" }
  expect(kindChoices(kinds, ["claude"], ["codex", "antigravity"], ["claude", "antigravity", "codex"])).toEqual([
    { kind: "claude", label: "Claude", installed: true, beta: false },
    { kind: "antigravity", label: "Antigravity", installed: false, beta: true },
    { kind: "codex", label: "Codex", installed: false, beta: true },
  ])
})

test("kindChoices keeps an installed kind the supported list does not know", () => {
  expect(kindChoices({}, ["claude", "newkind"], [], ["claude"])).toEqual([
    { kind: "claude", label: "claude", installed: true, beta: false },
    { kind: "newkind", label: "newkind", installed: true, beta: false },
  ])
})

test("the New agent choice shows a kind's label, else its id", () => {
  expect(kindOptionLabel({ antigravity: "Antigravity" }, "antigravity")).toBe("Antigravity")
  expect(kindOptionLabel({}, "codex")).toBe("codex")
})
