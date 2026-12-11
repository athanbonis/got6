import { MAX_REPLY, type DecisionPriority } from "../../shared/leadDesk.js"
import { gateChips, type Health, type PrCardView } from "../../shared/prCard.js"
import { type GateSlot, type SlotResult, type SlotSource } from "../../shared/qualityGate.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { NewDecision } from "../lead/leadDesk.js"
import { REPORT_GATE_TOOL } from "./gateTools.js"

// Quality gate: the one message that asks an agent for the checks, and the PR card the lead desk shows. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface Ask {
  slot: GateSlot
  source: SlotSource
}

const WHAT: Record<GateSlot, string> = {
  tests: "Run this repo's tests once and report the counts.",
  security: "Review the diff for security problems: secrets, injection, unsafe input, auth gaps. State severe only for High or Critical.",
  health: "Check code health of the changed files.",
  review: "Review the diff for bugs and merge-readiness.",
  fresh: "Read the diff against the ticket or the owner's task text. Say which points are covered and which are not.",
  slop: "",
  visual: "",
}

// One skill that fills several slots is run once.
export function gatePrompt(asks: readonly Ask[]): string {
  const lines: string[] = []
  const seen = new Set<string>()
  for (const ask of asks) {
    if (ask.source.kind === "skill") {
      if (seen.has(ask.source.command)) continue
      seen.add(ask.source.command)
      const command = ask.source.command
      const slots = asks.filter((other) => other.source.kind === "skill" && other.source.command === command).map((other) => other.slot)
      lines.push(`- Run ${ask.source.command} (the repo's own check) and report it for: ${slots.join(", ")}. Use by: skill.`)
    } else {
      lines.push(`- ${ask.slot}: ${WHAT[ask.slot]}${asks.some((other) => other.slot === ask.slot && other.source.kind === "skill") ? " Use by: got6." : ""}`)
    }
  }
  return [
    "The owner asked for the quality gate on this branch. Do each check once; do not change code.",
    ...lines,
    `Report each with the ${REPORT_GATE_TOOL} tool: slot, state (pass, warn or fail), a one-line summary. Also send up to 3 assumptions you made that the ticket does not say (assumptions).`,
  ].join("\n")
}

// The one retry of a failed test run, to rule out a flaky test.
export function retryPrompt(summary: string): string {
  return [`Your test run failed (${summary}). Run the tests once more, exactly as before; do not change code.`, `Report it with ${REPORT_GATE_TOOL}: slot tests, state pass or fail, a one-line summary. This is the last try.`].join("\n")
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

// The PR card on the lead's list: chips, assumptions, and Open PR / Ask for changes as answers that reach the agent
// through the card's own delivery. A blocked gate offers the owner's override, never a plain Open PR.
export function gateDecision(input: { agent: SnapshotAgent; space: string; view: PrCardView; results: readonly SlotResult[]; health: Health | null; pr: string | null; title: string }): NewDecision {
  const { agent, view } = input
  const blocked = view.openPr === "override"
  const findings = view.lines.filter((entry) => entry.state === "warn" || entry.state === "fail").map((entry) => `${entry.label}: ${entry.summary}`)
  const ask = findings.length === 0 ? "Please make the final checks and polish, then tell me." : `Please fix before the PR: ${findings.join("; ")}`
  const priority: DecisionPriority = blocked ? "blocking" : "today"
  const subject = clip(input.title, 90)
  return {
    title: `${agent.name}: ${subject}`.slice(0, 160),
    question: clip(`${agent.name}'s PR is ${blocked ? "blocked" : "ready"}. Open it?`, 90),
    context: clip(`${view.verdict.label}. ${view.size.files} files, ${view.size.lines} lines. ${view.tokens}.`, 140),
    options: [blocked ? "Open PR anyway" : "Open PR", "Ask for changes"],
    replies: [blocked ? "Open the PR anyway; I accept the failed checks." : "Open the PR now.", clip(ask, MAX_REPLY)],
    pick: blocked ? 1 : 0,
    why: clip(view.verdict.label, 300),
    assumed: view.assumptions.slice(0, 3),
    priority,
    chips: gateChips(input.health, input.results),
    about: { workspaceId: agent.workspaceId, space: input.space, paneId: agent.paneId, agent: agent.name, sessionId: agent.sessionId, pr: input.pr },
  }
}
