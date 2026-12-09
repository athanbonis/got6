import { isRecord } from "../../src/shared/guards.js"
import { plural, type CloneHealth } from "../../src/shared/cloneHealth.js"
import { fetchedText } from "./sharedClones.js"

// Words for a clone's health check and for Remove clone. Display only; the server decides everything.

export function cloneHealthLines(health: CloneHealth, github: string, now: number): { ok: boolean; lines: string[] } {
  if (!health.folderExists) return { ok: false, lines: ["Folder is missing"] }
  if (!health.isRepo) return { ok: false, lines: ["Folder found", "Not a git repo"] }
  const origin = health.originMatches === false ? (health.origin === null ? `No origin, expected ${github}` : `Origin is ${health.origin}, not ${github}`) : `Origin is ${health.origin ?? github}`
  const work = [
    health.uncommitted > 0 ? plural(health.uncommitted, "uncommitted change", "uncommitted changes") : "",
    health.unpushed > 0 ? plural(health.unpushed, "unpushed commit", "unpushed commits") : "",
    health.stashes > 0 ? plural(health.stashes, "stash", "stashes") : "",
  ].filter((part) => part !== "")
  const lines = ["Folder found", "Git repo", origin, fetchedText(health.fetchedAt ?? undefined, now), work.length === 0 ? "No uncommitted or unpushed work" : work.join(", ")]
  return { ok: health.originMatches !== false && work.length === 0, lines }
}

export function removeCloneText(path: string): string {
  return `Delete the clone at ${path} from disk? This cannot be undone.`
}

const OUTSIDE = "it is outside the clones folder"

export function removeRefusedText(body: unknown): string {
  if (!isRecord(body) || typeof body.error !== "string") return "Could not remove the clone."
  if (body.error === "outside") return `Not removed: ${OUTSIDE}.`
  const why = Array.isArray(body.why) ? body.why.filter((item): item is string => typeof item === "string") : []
  return why.length > 0 ? `Not removed: ${why.join(", ")}.` : "Could not remove the clone."
}
