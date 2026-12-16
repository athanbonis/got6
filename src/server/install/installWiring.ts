import os from "node:os"
import path from "node:path"
import { installFolders, installSpecs } from "../engine/adapters.js"
import type { InstallTool } from "../../shared/install.js"
import { findOnPath } from "../settings/setupChecks.js"
import { findProgram } from "../shell/programPath.js"
import { spawnShell, shellEnv, type ShellLaunch } from "../shell/shellCommand.js"
import { createInstaller, type Installer, type InstallMarker } from "./installRunner.js"
import { openInstallMarker } from "./installMarker.js"
import type { InstallRow } from "../shell/installTypes.js"

// The real parts of the installer: where a tool is looked for, how a row's shell starts, and the sign-in window's program.

// The first file that runs as `name`: on PATH, else in the folder its installer uses.
export async function findInstalled(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): Promise<string | null> {
  const onPath = await findOnPath(name, env, platform)
  if (onPath !== null) return onPath
  const folders = installFolders(name, env, platform, home)
  return folders.length === 0 ? null : findOnPath(name, { PATH: folders.join(platform === "win32" ? ";" : path.delimiter) }, platform)
}

// How each fixed row's shell is started: posix shells by name, Windows PowerShell by its full path. Never the owner's $SHELL.
export function installLaunch(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): (row: InstallRow) => ShellLaunch {
  return (row) => {
    if (row.shell === "powershell") {
      const root = env.SystemRoot ?? env.SYSTEMROOT ?? "C:\\Windows"
      return { file: path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), args: (command) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command] }
    }
    return { file: row.shell === "sh" ? "/bin/sh" : "bash", args: (command) => ["-c", command] }
  }
}

export async function openRealInstaller(dir: string, secrets: () => readonly string[]): Promise<{ installer: Installer; signInRun: (tool: InstallTool) => { command: string; env: Record<string, string> } | null }> {
  const { marker, interrupted }: { marker: InstallMarker; interrupted: InstallTool | null } = await openInstallMarker(dir)
  const platform = process.platform
  const home = os.homedir()
  const installer = createInstaller(
    {
      specs: installSpecs,
      platform,
      env: () => shellEnv(process.env, secrets()),
      cwd: home,
      has: (program) => findProgram(program, process.env, platform).ok,
      found: async (tool) => findProgram(tool, process.env, platform, process.execPath, installFolders(tool, process.env, platform, home)).ok,
      present: async (tool) => {
        if ((await findInstalled(tool, process.env, platform, home)) !== null) return true
        const seen = findProgram(tool, process.env, platform, process.execPath, installFolders(tool, process.env, platform, home))
        return seen.ok || seen.reason === "refused"
      },
      spawn: spawnShell,
      launchFor: installLaunch(platform, process.env),
      marker,
    },
    interrupted,
  )
  return {
    installer,
    // The tool's own name, run in a terminal window, with its folder on PATH when it is not already.
    signInRun: (tool) => {
      const found = findProgram(tool, process.env, platform, process.execPath, installFolders(tool, process.env, platform, home))
      if (!found.ok) return null
      const folder = found.launch.prefix.length === 0 ? path.dirname(found.launch.file) : null
      const current = process.env.PATH ?? ""
      const env: Record<string, string> = folder === null ? {} : { PATH: current === "" ? folder : `${folder}${platform === "win32" ? ";" : path.delimiter}${current}` }
      return { command: tool, env }
    },
  }
}
