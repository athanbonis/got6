import path from "node:path"
import { SAFE_GIT_CONFIG, SAFE_GIT_ENV } from "../core/git.js"

// The environment for a command that runs with no card: the usual run_command one (commandEnv), made safe for git and gh.
// Variables that can send git or gh to another program, folder, host or file are dropped; fixed git settings win over the repo's own config.

const DROP_EXACT: ReadonlySet<string> = new Set(["GIT_EXEC_PATH", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_EXTERNAL_DIFF", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_SSH_VARIANT", "GIT_PROXY_COMMAND", "GIT_ATTR_SOURCE", "GIT_REDIRECT_STDERR", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS", "GIT_SEQUENCE_EDITOR", "GIT_EDITOR", "GH_HOST", "GH_REPO", "GH_BROWSER", "GH_EDITOR", "GH_DEBUG", "GH_PATH", "BROWSER", "EDITOR", "VISUAL"])
// GIT_TRACE* write to files; GIT_CONFIG_KEY_n and _VALUE_n are replaced below.
const DROP_PREFIX = ["GIT_TRACE", "GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_"]

const MORE_CONFIG: ReadonlyArray<readonly [string, string]> = [
  ["core.fsmonitor", "false"],
  // A bare repo found inside the folder is not used unless named.
  ["safe.bareRepository", "explicit"],
  ["protocol.ext.allow", "never"],
  ["gc.auto", "0"],
  ["maintenance.auto", "false"],
]

// Only folders given in full: an empty or relative PATH entry would mean the working folder.
function cleanPath(value: string, platform: NodeJS.Platform): string {
  const api = platform === "win32" ? path.win32 : path.posix
  return value
    .split(platform === "win32" ? ";" : ":")
    .filter((folder) => folder !== "" && api.isAbsolute(folder))
    .join(platform === "win32" ? ";" : ":")
}

// writes: for an Auto command that changes the repo, in a trusted repo: the repo's own hooks may run, and git may refresh the index.
export function readOnlyEnv(base: Readonly<Record<string, string>>, platform: NodeJS.Platform = process.platform, writes = false): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(base)) {
    const upper = name.toUpperCase()
    if (Object.hasOwn(SAFE_GIT_ENV, upper) || DROP_EXACT.has(upper) || DROP_PREFIX.some((prefix) => upper.startsWith(prefix))) continue
    out[name] = upper === "PATH" ? cleanPath(value, platform) : value
  }
  const config = [...SAFE_GIT_CONFIG.filter(([key]) => !(writes && key === "core.hooksPath")), ...MORE_CONFIG]
  config.forEach(([key, value], at) => {
    out[`GIT_CONFIG_KEY_${at}`] = key
    out[`GIT_CONFIG_VALUE_${at}`] = value
  })
  out.GIT_CONFIG_COUNT = String(config.length)
  // No file is written to refresh the index; no lazy fetch of a missing object from a remote.
  if (!writes) out.GIT_OPTIONAL_LOCKS = "0"
  // Nothing may ask a question: there is nobody at a terminal.
  Object.assign(out, SAFE_GIT_ENV)
  out.GH_PROMPT_DISABLED = "1"
  out.GH_NO_UPDATE_NOTIFIER = "1"
  out.GIT_NO_LAZY_FETCH = "1"
  return out
}
