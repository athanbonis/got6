import { open } from "node:fs/promises"
import path from "node:path"
import type { ResearchModelChoice } from "../../shared/research.js"
import type { AgentAdapter } from "../engine/adapters.js"

// Research first's files and model names. Agent-neutral: a kind's research models come from its adapter.

const MAX_NOTES_BYTES = 64 * 1024

// Only a research/<topic>.md file, at most 64 KB of it; null when it is not there or not such a file.
export async function readResearchNotes(file: string): Promise<string | null> {
  const normal = path.normalize(file)
  if (!path.isAbsolute(normal) || path.extname(normal) !== ".md" || path.basename(path.dirname(normal)) !== "research") return null
  const handle = await open(normal, "r").catch(() => null)
  if (handle === null) return null
  try {
    const buffer = Buffer.alloc(MAX_NOTES_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, MAX_NOTES_BYTES, 0)
    return buffer.subarray(0, bytesRead).toString("utf8")
  } catch {
    return null
  } finally {
    await handle.close().catch(() => undefined)
  }
}

// The kind's research models with the picker's labels; the first is its default. Empty when it names none.
export function researchModelChoices(adapter: Pick<AgentAdapter, "researchModels" | "models"> | null): ResearchModelChoice[] {
  const ids = adapter?.researchModels ?? []
  const models = adapter?.models
  return ids.map((id) => {
    const real = models?.aliases?.[id] ?? id
    const option = models?.options.find((one) => one.id === real || one.id === id)
    return { id, label: option?.label ?? id }
  })
}
