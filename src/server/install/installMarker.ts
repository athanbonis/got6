import { mkdir, unlink } from "node:fs/promises"
import path from "node:path"
import { isInstallTool, type InstallTool } from "../../shared/install.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import type { InstallMarker } from "./installRunner.js"

// <data>/install-running.json: there only while an install runs. One left over means Got6 stopped mid-install.
const FILE = "install-running.json"

export async function openInstallMarker(dir: string): Promise<{ marker: InstallMarker; interrupted: InstallTool | null }> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FILE)
  let interrupted: InstallTool | null = null
  try {
    const value: unknown = JSON.parse((await readOptional(file)) ?? "")
    const tool = typeof value === "object" && value !== null && "tool" in value ? value.tool : null
    if (isInstallTool(tool)) interrupted = tool
  } catch {
    // No marker, or an unreadable one: nothing was interrupted.
  }
  if (interrupted !== null) await unlink(file).catch(() => undefined)
  return {
    interrupted,
    marker: {
      mark: (tool) => writeAtomically(file, JSON.stringify({ tool })),
      clear: () => unlink(file).catch(() => undefined),
    },
  }
}
