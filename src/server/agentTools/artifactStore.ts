import { randomBytes } from "node:crypto"
import { mkdir, readdir, stat, unlink } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { artifactFrom, type Artifact } from "../../shared/artifactSchema.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// Structured artifacts kept per id: one small JSON file each in artifacts/ in the data folder (memory only without a
// folder). Read back through the same check, so a hand-edited file can never reach the page unchecked. Agent-neutral.

export const ARTIFACTS_DIR = "artifacts"
export const MAX_KEPT = 300

export interface StoredArtifact {
  id: string
  // The space (workspace id) and the agent that sent it.
  spaceId: string
  paneId: string
  agent: string
  at: number
  artifact: Artifact
  // Sent by the lead (show_artifact with the lead role), not by an agent named "lead". A Lead-only phone opens these only.
  lead?: true
  // A decision: the owner's card on the Decisions list that its buttons answer.
  cardId?: string
}

export interface ArtifactStore {
  save(record: Omit<StoredArtifact, "id">): Promise<StoredArtifact>
  get(id: string): Promise<StoredArtifact | null>
}

const ID = /^[a-f0-9]{12}$/
export const isArtifactId = (value: string): boolean => ID.test(value)

function readRecord(raw: string | null): StoredArtifact | null {
  if (raw === null) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(value) || typeof value.id !== "string" || !ID.test(value.id)) return null
  const artifact = artifactFrom(value.artifact)
  if (artifact === null || typeof value.spaceId !== "string" || typeof value.paneId !== "string" || typeof value.agent !== "string" || typeof value.at !== "number") return null
  return { id: value.id, spaceId: value.spaceId, paneId: value.paneId, agent: value.agent, at: value.at, artifact, ...(value.lead === true ? { lead: true as const } : {}), ...(typeof value.cardId === "string" ? { cardId: value.cardId } : {}) }
}

export function createMemoryArtifactStore(): ArtifactStore {
  const kept = new Map<string, StoredArtifact>()
  return {
    save: async (record) => {
      const stored = { ...record, id: randomBytes(6).toString("hex") }
      kept.set(stored.id, stored)
      for (const id of [...kept.keys()].slice(0, Math.max(0, kept.size - MAX_KEPT))) kept.delete(id)
      return stored
    },
    get: async (id) => kept.get(id) ?? null,
  }
}

export async function openArtifactStore(dataDir: string): Promise<ArtifactStore> {
  const dir = path.join(dataDir, ARTIFACTS_DIR)
  await mkdir(dir, { recursive: true })
  // The oldest files beyond MAX_KEPT go.
  const prune = async (): Promise<void> => {
    const names = (await readdir(dir)).filter((name) => name.endsWith(".json"))
    if (names.length <= MAX_KEPT) return
    const dated = await Promise.all(names.map(async (name) => ({ name, at: (await stat(path.join(dir, name))).mtimeMs })))
    for (const old of dated.sort((a, b) => a.at - b.at).slice(0, names.length - MAX_KEPT)) await unlink(path.join(dir, old.name)).catch(() => undefined)
  }
  return {
    save: async (record) => {
      const stored = { ...record, id: randomBytes(6).toString("hex") }
      await writeAtomically(path.join(dir, `${stored.id}.json`), JSON.stringify(stored))
      await prune().catch(() => undefined)
      return stored
    },
    get: async (id) => (ID.test(id) ? readRecord(await readOptional(path.join(dir, `${id}.json`))) : null),
  }
}
