import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { ServiceDeps } from "./serviceCommand.js"
import { unitPath } from "./serviceUnit.js"

// The real machine behind `got6 service`. Only main.ts calls this, and only for that command.
export async function realServiceDeps(env: NodeJS.ProcessEnv, entry: string): Promise<ServiceDeps> {
  const file = unitPath(env, os.homedir(), path.join)
  return {
    platform: process.platform,
    systemd: existsSync("/run/systemd/system"),
    unitPath: file,
    unit: { node: process.execPath, bin: await realpath(entry), path: env.PATH ?? "", lang: env.LANG },
    readUnit: async () => {
      try {
        return await readFile(file, "utf8")
      } catch {
        return null
      }
    },
    writeUnit: async (text) => {
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, text, "utf8")
    },
    systemctl: (args) =>
      new Promise((resolve) => {
        execFile("systemctl", ["--user", ...args], { timeout: 30000 }, (error, stdout, stderr) => {
          const code = error === null ? 0 : typeof error.code === "number" ? error.code : null
          resolve({ code, out: `${stdout}${stderr}`.trim() })
        })
      }),
  }
}
