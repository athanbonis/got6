import { isRecord } from "../../shared/guards.js"
import { GATE_SLOTS, isGateSlot, type GateSlot, type ResultState } from "../../shared/qualityGate.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { REPORT_GATE_TOOL } from "../engine/toolNames.js"

// report_gate: an agent hands back the result of a gate check the owner asked for. Only for a slot it was asked about,
// on the commit it was asked about. Agent-neutral.

export { REPORT_GATE_TOOL }
export const MAX_SUMMARY = 80
export const MAX_ASSUMPTIONS = 3
export const MAX_ASSUMPTION = 160
const REPORTED: readonly ResultState[] = ["pass", "warn", "fail"]

export interface GateReport {
  slot?: GateSlot
  state?: ResultState
  summary?: string
  severe?: boolean
  // Use the repo's own skill result or Got6's own check, when both were asked for the slot.
  by?: "skill" | "got6"
  assumptions?: string[]
}

export type GateReportCheck = { ok: true; report: GateReport } | { ok: false; error: string }

const line = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "")

export function checkGateReport(args: unknown): GateReportCheck {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const report: GateReport = {}
  if (args.slot !== undefined) {
    if (!isGateSlot(args.slot)) return { ok: false, error: `slot: one of ${GATE_SLOTS.join(", ")}.` }
    report.slot = args.slot
    const state = REPORTED.find((entry) => entry === args.state)
    if (state === undefined) return { ok: false, error: "state: pass, warn or fail." }
    report.state = state
    const summary = line(args.summary)
    if (summary === "") return { ok: false, error: "summary: one short line." }
    report.summary = summary.slice(0, MAX_SUMMARY)
    if (args.severe !== undefined) {
      if (typeof args.severe !== "boolean") return { ok: false, error: "severe: true or false." }
      if (args.severe && report.slot !== "security") return { ok: false, error: "severe is only for security." }
      report.severe = args.severe
    }
    if (args.by !== undefined) {
      if (args.by !== "skill" && args.by !== "got6") return { ok: false, error: "by: skill or got6." }
      report.by = args.by
    }
  }
  if (args.assumptions !== undefined) {
    if (!Array.isArray(args.assumptions) || args.assumptions.length > MAX_ASSUMPTIONS) return { ok: false, error: `assumptions: up to ${MAX_ASSUMPTIONS} short lines.` }
    const lines = args.assumptions.map(line).filter((entry) => entry !== "")
    report.assumptions = lines.map((entry) => entry.slice(0, MAX_ASSUMPTION))
  }
  if (report.slot === undefined && report.assumptions === undefined) return { ok: false, error: "Give a slot result or assumptions." }
  return { ok: true, report }
}

export interface ReportGateDeps {
  paneId: string
  snapshot: () => EngineSnapshot | null
  // Stores it; the reason when refused (not asked, a new commit since).
  record: (paneId: string, sessionId: string | null, report: GateReport) => Promise<string | null>
}

export function reportGateTool(deps: ReportGateDeps): McpTool {
  return {
    name: REPORT_GATE_TOOL,
    description: `Hands back one quality-gate check the owner asked for. slot (${GATE_SLOTS.join(", ")}), state (pass, warn, fail), summary (one short line, up to ${MAX_SUMMARY} characters); severe: true only for a High or Critical security finding. Optionally assumptions: up to ${MAX_ASSUMPTIONS} things you assumed that the ticket does not say. Only for checks you were asked for.`,
    inputSchema: {
      type: "object",
      properties: {
        slot: { type: "string", enum: [...GATE_SLOTS] },
        state: { type: "string", enum: [...REPORTED] },
        summary: { type: "string", description: "One short line, e.g. '212 pass, 4 new'." },
        severe: { type: "boolean", description: "Security only: a High or Critical finding." },
        by: { type: "string", enum: ["skill", "got6"], description: "Only when the slot was asked of both the repo's skill and Got6." },
        assumptions: { type: "array", items: { type: "string" }, maxItems: MAX_ASSUMPTIONS },
      },
    },
    call: async (args) => {
      const checked = checkGateReport(args)
      if (!checked.ok) return { text: checked.error, isError: true }
      const me = deps.snapshot()?.agents.find((candidate) => candidate.paneId === deps.paneId)
      if (me === undefined) return { text: "Got6 can't see you right now. Try again in a minute.", isError: true }
      const refused = await deps.record(me.paneId, me.sessionId, checked.report)
      return refused === null ? { text: "Noted.", isError: false } : { text: refused, isError: true }
    },
  }
}
