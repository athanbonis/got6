// Every state file Got6 keeps in the data folder, and the version of its format.
// "field": an object file that carries `version` itself, and `known` lists the top-level keys this build writes (any other
// key found on disk is kept on rewrite, so a rollback or a newer build loses nothing). "manifest": a file whose shape cannot
// take a `version` (a bare list, a map of settings, lines, text), so its version is written in data-version.json.

// The data folder's own format version. Bump it with a step in migrations.ts.
export const DATA_VERSION = 1

export const DATA_VERSION_FILE = "data-version.json"

export interface StateFile {
  name: string
  where: "field" | "manifest"
  version: number
  known?: readonly string[]
}

const field = (name: string, known: readonly string[]): StateFile => ({ name, where: "field", version: 1, known: ["version", ...known] })
const manifest = (name: string): StateFile => ({ name, where: "manifest", version: 1 })

export const STATE_FILES: readonly StateFile[] = [
  field("limit-waits.json", ["waits"]),
  field("lead-plans.json", ["plans"]),
  field("lead-queue.json", ["tasks"]),
  field("research.json", ["armed", "budget", "runs"]),
  field("schedule.json", ["jobs", "missed", "followUps"]),
  field("processes.json", ["processes"]),
  field("pr-snapshots.json", ["prs"]),
  field("pr-watch.json", ["spaces"]),
  field("limits.json", ["accounts"]),
  field("lead-desk.json", ["workspaceId", "personId", "paneId", "paused", "enabled", "decisions", "started", "held", "sets"]),
  field("phone-access.json", ["on", "mode", "address", "adapter", "hostName", "port", "devices", "log"]),
  field("provider-secrets.json", ["keys"]),
  field("connector-secrets.json", ["jira"]),
  field("approved-folders.json", ["folders"]),
  field("read-state.json", ["seen"]),
  field("themes.json", ["themes"]),
  field("agent-steps.json", ["lists", "progress"]),
  field("providers.json", ["providers", "retired", "spaces", "agents"]),
  manifest("spaces.json"),
  manifest("groups.json"),
  manifest("settings.json"),
  manifest("decision-hashes.json"),
  manifest("worktrees.json"),
  manifest("folder-agents.json"),
  manifest("engine-sessions.json"),
  manifest("engine-spaces.json"),
  manifest("managed.json"),
  manifest("trusted-orgs.json"),
  manifest("repos.json"),
  manifest("held-prompts.json"),
  manifest("agents.json"),
  manifest("accounts.json"),
  manifest("gate.json"),
  manifest("visual-check.json"),
  manifest("profile.json"),
  manifest("owner-profile.json"),
  manifest("first-run.json"),
  manifest("lead-engine.json"),
  manifest("lead-wake.json"),
  manifest("messages.jsonl"),
  manifest("lead-done.jsonl"),
  manifest("limits-history.jsonl"),
]

const BY_NAME = new Map(STATE_FILES.map((file) => [file.name, file]))

export function stateFileNamed(name: string): StateFile | undefined {
  return BY_NAME.get(name)
}

// Folders of per-record files (one JSON or log file each); the folder as a whole is at version 1.
export const STATE_FOLDERS: readonly string[] = ["activity", "notebooks", "images", "engine-runs", "shell", "decisions", "people", "accounts", "extensions", "extension-data", "artifacts", "voice-models"]
