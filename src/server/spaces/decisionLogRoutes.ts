import path from "node:path"
import type { FastifyInstance } from "fastify"
import type { LogSpace, LogView } from "../../shared/decisionLogView.js"
import type { Decision } from "../../shared/leadDesk.js"
import { buildLog, type SourceFile } from "./decisionRows.js"
import type { SpaceDecisions } from "./spaceDecisions.js"

// The decision log: read-only, every space's decisions file in one list. Agent-neutral.

export interface LogSpaceInfo {
  id: string
  label: string
  // Its folder, when it has one: a plain space keeps its file there.
  home: string | null
}

export interface DecisionLogDeps {
  decisions: SpaceDecisions
  // The spaces Got6 has now, without the Lead desk.
  spaces: () => LogSpaceInfo[]
  cardOf: (id: string) => Decision | undefined
}

// A file's name in the data folder is its space's id, escaped.
function idOfFile(file: string): string {
  const name = path.basename(file, ".md")
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

async function sourceOf(decisions: SpaceDecisions, space: LogSpace, file: string): Promise<SourceFile> {
  try {
    const text = await decisions.readAll(file)
    const known = await decisions.known(file).catch(() => null)
    return { space, file, text, known }
  } catch (error) {
    // Only the error's code, never a path.
    const code = (error as NodeJS.ErrnoException).code
    return { space, file, text: null, error: typeof code === "string" ? code : "unreadable", known: null }
  }
}

// Spaces Got6 has, then files in the data folder of spaces it no longer has: those are shown, marked archived.
export async function readDecisionLog(deps: DecisionLogDeps): Promise<LogView> {
  const sources: Promise<SourceFile>[] = []
  const seen = new Set<string>()
  for (const space of deps.spaces()) {
    const file = deps.decisions.fileFor(space.id, space.home)
    seen.add(file)
    sources.push(sourceOf(deps.decisions, { id: space.id, label: space.label, archived: false }, file))
  }
  let listed: string[] = []
  let listError: string | null = null
  try {
    listed = await deps.decisions.list()
  } catch (error) {
    listError = (error as NodeJS.ErrnoException).code ?? "unreadable"
  }
  for (const file of listed) {
    if (seen.has(file)) continue
    const id = idOfFile(file)
    sources.push(sourceOf(deps.decisions, { id, label: id, archived: true }, file))
  }
  const log = buildLog(await Promise.all(sources), deps.cardOf)
  if (listError !== null) log.warnings.push({ space: "all", kind: "unreadable", text: `The decisions folder could not be listed (${listError}); closed spaces may be missing.` })
  return log
}

export function registerDecisionLogRoutes(app: FastifyInstance, deps: DecisionLogDeps): void {
  app.get("/api/lead-desk/decisions-log", async () => readDecisionLog(deps))
}
