import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import type { FastifyInstance } from "fastify"
import { parseChangelog } from "../../shared/changelog.js"

const OWN_CHANGELOG = fileURLToPath(new URL("../../../CHANGELOG.md", import.meta.url))
const MAX_CHARS = 1_000_000

export type ChangelogReader = () => Promise<string | null>

// The repo's own CHANGELOG.md in the install folder; null when missing or unreadable.
export const readOwnChangelog: ChangelogReader = async () => {
  const text = await readFile(OWN_CHANGELOG, "utf8").catch(() => null)
  return text === null || text.length > MAX_CHARS ? null : text
}

// Read-only. The path is fixed, never from the request.
export function registerChangelogRoutes(app: FastifyInstance, deps: { read: ChangelogReader }): void {
  app.get("/api/changelog", async () => {
    const text = await deps.read().catch(() => null)
    return { sections: text === null ? [] : parseChangelog(text) }
  })
}
