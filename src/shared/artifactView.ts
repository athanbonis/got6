import { artifactFrom, type Artifact } from "./artifactSchema.js"
import { isRecord } from "./guards.js"

// What GET /api/artifacts/<id> answers: the artifact, and for a decision the state of its card.
export type ArtifactCard = { id: string; state: "open" } | { id: string; state: "answered"; option: number | null } | { id: string; state: "closed" } | { id: string; state: "gone" }

export interface ArtifactView {
  id: string
  at: number
  agent: string
  spaceId: string
  artifact: Artifact
  card: ArtifactCard | null
}

function cardFrom(value: unknown): ArtifactCard | null {
  if (!isRecord(value) || typeof value.id !== "string") return null
  if (value.state === "open" || value.state === "closed" || value.state === "gone") return { id: value.id, state: value.state }
  if (value.state === "answered") return { id: value.id, state: "answered", option: typeof value.option === "number" ? value.option : null }
  return null
}

export function artifactViewFrom(body: unknown): ArtifactView | null {
  if (!isRecord(body) || typeof body.id !== "string" || typeof body.at !== "number" || typeof body.agent !== "string" || typeof body.spaceId !== "string") return null
  const artifact = artifactFrom(body.artifact)
  if (artifact === null) return null
  return { id: body.id, at: body.at, agent: body.agent, spaceId: body.spaceId, artifact, card: body.card === null || body.card === undefined ? null : cardFrom(body.card) }
}

// The card's state from the desk's decision (undefined: it is not on the desk any more).
export function cardState(cardId: string, decision: { answer: { option: number | null } | null; closed?: unknown } | undefined): ArtifactCard {
  if (decision === undefined) return { id: cardId, state: "gone" }
  if (decision.answer !== null) return { id: cardId, state: "answered", option: decision.answer.option }
  return decision.closed === undefined ? { id: cardId, state: "open" } : { id: cardId, state: "closed" }
}

// The line an agent puts alone in its reply; the chat draws the artifact's chip in its place.
export const ARTIFACT_LINE = /^artifact:([a-f0-9]{12})$/
