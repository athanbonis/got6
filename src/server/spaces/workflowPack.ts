import { stat } from "node:fs/promises"
import path from "node:path"

// The workflow pack: the owner's own way of working, opt in per space. On, agents are also told the sub-agent model
// policy and the screenshot rule (src/shared/agentGuidance.ts), and the quality gate checks screenshots for UI changes.

export type Workflow = "owner" | "off"

const FOLDER = ".superpowers"
// Signs a folder is worked the owner's way: plans and design reports.
const SIGNS = [path.join(FOLDER, "sdd"), path.join(FOLDER, "design", "reports")]

async function isFolder(folder: string): Promise<boolean> {
  return stat(folder).then(
    (info) => info.isDirectory(),
    () => false,
  )
}

// For a new space: its folder holds the owner's plans or design reports.
export async function detectWorkflow(folder: string): Promise<boolean> {
  for (const sign of SIGNS) if (await isFolder(path.join(folder, sign))) return true
  return false
}

// For the one-time seed of existing spaces: any .superpowers folder.
export function hasWorkflowFolder(folder: string): Promise<boolean> {
  return isFolder(path.join(folder, FOLDER))
}
