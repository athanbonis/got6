import { planSteps, type Artifact, type Cell, type PlanArtifact, type StepStatus, type Tone } from "../../src/shared/artifactSchema.js"
import { ARTIFACT_LINE, type ArtifactCard } from "../../src/shared/artifactView.js"

// Pure helpers for drawing a structured artifact (ArtifactDraw.tsx stays thin).

// A tone's class; no tone is the quiet blue-grey.
export const toneClass = (tone: Tone | undefined): string => `ak-${tone ?? "plain"}`

export const KIND_LABEL: Record<Artifact["type"], string> = { report: "Report", compare: "Comparison", decision: "Decision", plan: "Plan" }

export const STATUS_LABEL: Record<StepStatus, string> = { done: "Done", doing: "Doing", blocked: "Blocked", todo: "Next" }
export const STATUS_TONE: Record<StepStatus, Tone | undefined> = { done: "ok", doing: undefined, blocked: "needs", todo: "idle" }

// "▲ +9" for a good change, "▼ -9" for a bad one, plain when it did not say.
export function deltaText(stat: { delta?: string; good?: boolean }): { text: string; direction: "up" | "down" | "flat" } | null {
  if (stat.delta === undefined) return null
  if (stat.good === undefined) return { text: stat.delta, direction: "flat" }
  return { text: `${stat.good ? "▲" : "▼"} ${stat.delta}`, direction: stat.good ? "up" : "down" }
}

export function cellOf(cell: Cell): { text: string; tone?: Tone; pill: boolean } {
  return typeof cell === "string" ? { text: cell, pill: false } : { text: cell.pill, pill: true, ...(cell.tone === undefined ? {} : { tone: cell.tone }) }
}

export function planProgress(plan: PlanArtifact): { done: number; total: number; percent: number } {
  const steps = planSteps(plan)
  const done = steps.filter((entry) => entry.step.status === "done").length
  return { done, total: steps.length, percent: steps.length === 0 ? 0 : Math.round((done / steps.length) * 100) }
}

// The chip's second line.
export function chipLine(artifact: Artifact): string {
  const kind = KIND_LABEL[artifact.type]
  if (artifact.type === "plan") {
    const { done, total } = planProgress(artifact)
    return `${kind} · ${done} of ${total} done`
  }
  if (artifact.type === "compare") return `${kind} · ${artifact.options.length} options`
  if (artifact.type === "decision") return `${kind} · ${artifact.options.length} options`
  return kind
}

export type DecisionButton = { index: number; id: string; label: string; why?: string; recommended: boolean; chosen: boolean }

// What the buttons show: tappable while the card is open; the owner's pick marked once answered.
export function decisionState(
  decision: Extract<Artifact, { type: "decision" }>,
  card: ArtifactCard | null,
): { buttons: DecisionButton[]; live: boolean; note: string | null } {
  const picked = card?.state === "answered" ? card.option : null
  const buttons = decision.options.map((option, index): DecisionButton => ({ index, id: option.id, label: option.label, ...(option.why === undefined ? {} : { why: option.why }), recommended: option.id === decision.recommend, chosen: picked === index }))
  const note = card === null ? "Not tied to a card: tell the agent in chat." : card.state === "answered" ? "Answered." : card.state === "closed" ? "This question was closed." : card.state === "gone" ? "This card is not on the list any more." : null
  return { buttons, live: card?.state === "open", note }
}

// A paragraph that is only the artifact line.
export function artifactLineId(text: string): string | null {
  return ARTIFACT_LINE.exec(text.trim())?.[1] ?? null
}
