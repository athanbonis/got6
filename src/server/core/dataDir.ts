import os from "node:os"
import path from "node:path"
import { readEnv } from "./env.js"

// The hook scripts in src/hook resolve it the same way; keep them in step.
export const DEFAULT_DATA_DIR = ".got6"

// GOT6_HOME when set, else ~/.got6.
export function resolveDataDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const chosen = readEnv(env, "GOT6_HOME")?.trim()
  if (chosen) return chosen
  return path.join(home, DEFAULT_DATA_DIR)
}
