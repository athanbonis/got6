import path from "node:path"
import { shimEntry } from "../updates/update.js"

export type Launch = { file: string; prefix: string[] } | { error: string }

export interface LaunchEnv {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  execPath: string
  exists: (file: string) => boolean
  readText: (file: string) => string
}

// pnpm or npm without a shell. Windows .cmd shims are never run (Node refuses without a shell since CVE-2024-27980,
// and a shell is not needed): the shim's JS entry runs with this Node. Arguments are Got6's own constants either way.
// Looks next to the running Node first (its npm is always there, even when PATH has no Node folder), then PATH.
export function findNodeTool(name: "pnpm" | "npm", io: LaunchEnv): Launch {
  const { platform, env, execPath, exists, readText } = io
  const win = platform === "win32"
  const p = win ? path.win32 : path.posix
  const nodeDir = p.dirname(execPath)
  const onPath = (win ? (env.PATH ?? env.Path ?? "") : (env.PATH ?? "")).split(win ? ";" : ":").filter((dir) => dir !== "")
  for (const dir of [nodeDir, ...onPath]) {
    if (!win) {
      const file = p.join(dir, name)
      if (exists(file)) return { file, prefix: [] }
      continue
    }
    const exe = p.join(dir, `${name}.exe`)
    if (exists(exe)) return { file: exe, prefix: [] }
    if (name === "npm") {
      const bundled = p.join(dir, "node_modules", "npm", "bin", "npm-cli.js")
      if (exists(bundled)) return { file: execPath, prefix: [bundled] }
    }
    const shim = p.join(dir, `${name}.cmd`)
    if (!exists(shim)) continue
    const entry = shimEntry(readText(shim), dir)
    if (entry !== null && exists(entry)) return { file: execPath, prefix: [entry] }
  }
  return { error: `Could not find ${name}. Looked next to Node (${nodeDir}) and on PATH.` }
}
