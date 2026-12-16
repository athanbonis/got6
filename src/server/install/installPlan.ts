import type { InstallPlanView } from "../../shared/install.js"
import type { InstallSpec } from "../shell/installTypes.js"

const NO_COMMAND = "No official installer for this system."

// What the page offers for one tool: run it, copy it (with why), or only the vendor's link. Pure; it only asks whether a program is on PATH.
export function planView(spec: InstallSpec, platform: NodeJS.Platform, has: (program: string) => boolean): InstallPlanView {
  const row = spec.row(platform)
  const edits = spec.edits(platform)
  if (row === null) return { tool: spec.tool, mode: "link", command: null, why: NO_COMMAND, link: spec.link, edits: null }
  const missing = row.needs.find((program) => !has(program))
  if (missing !== undefined) return { tool: spec.tool, mode: "copy", command: row.command, why: `This needs ${missing}, which is not installed. Install it first, then run this.`, link: spec.link, edits }
  return { tool: spec.tool, mode: "run", command: row.command, why: null, link: spec.link, edits }
}
