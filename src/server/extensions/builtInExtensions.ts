import path from "node:path"
import type { BuiltInExtension, InstalledExtension } from "../../shared/extensions.js"
import type { Extensions } from "./extensions.js"

// Extensions that ship with Got6 (extensions/<name> next to dist). Shown as one on/off switch; turning one on links and
// confirms its own folder, which is Got6's code, so there is no confirm screen. Off only turns it off.
export const BUILT_IN_NAMES: readonly string[] = ["code-health"]

export const isBuiltIn = (name: string): boolean => BUILT_IN_NAMES.includes(name)

export interface BuiltInSplit {
  builtIn: BuiltInExtension[]
  others: InstalledExtension[]
}

// The built-in ones that are shipped, and the installed list without them.
export async function splitBuiltIn(extensions: Extensions, root: string, installed: readonly InstalledExtension[]): Promise<BuiltInSplit> {
  const builtIn: BuiltInExtension[] = []
  const own = new Set<InstalledExtension>()
  for (const name of BUILT_IN_NAMES) {
    const preview = await extensions.preview(path.join(root, "extensions", name))
    if (!preview.ok) continue
    const { summary } = preview
    const record = installed.find((entry) => entry.name === name && entry.folder === summary.folder)
    if (record !== undefined) own.add(record)
    builtIn.push({
      name,
      description: summary.description,
      version: summary.version,
      on: record?.on === true && record.state === "ready",
      missing: summary.programs.filter((check) => check.state !== "found").map((check) => check.name),
    })
  }
  return { builtIn, others: installed.filter((entry) => !own.has(entry)) }
}

export type BuiltInSwitch = "ok" | "unknown" | "failed"

export async function switchBuiltIn(extensions: Extensions, root: string, name: string, on: boolean): Promise<BuiltInSwitch> {
  if (!isBuiltIn(name)) return "unknown"
  if (!on) return (await extensions.setOn(name, false)) ? "ok" : "unknown"
  const preview = await extensions.preview(path.join(root, "extensions", name))
  if (!preview.ok) return "failed"
  const installed = await extensions.install(preview.summary.folder, preview.hash)
  if (!installed.ok) return "failed"
  return (await extensions.setOn(name, true)) ? "ok" : "failed"
}
