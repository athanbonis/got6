import { chmod, mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

// Small pieces for tests that run real git, the same on Linux, macOS and Windows.

// An empty file for GIT_CONFIG_GLOBAL, so the owner's own git config never reaches a test.
// Not os.devNull: git on Windows can't open \\.\nul as a config file.
export async function emptyGitConfig(dir: string): Promise<string> {
  const file = path.join(dir, "empty.gitconfig")
  await writeFile(file, "")
  return file
}

const slashes = (file: string): string => file.replaceAll("\\", "/")

// A sh script that runs a node script. Git starts it through its own sh on every system (Git for Windows reads the #! line),
// so it works as a hook, a hooks-folder file, or a config value such as core.fsmonitor. Returned with forward slashes.
export async function shScript(file: string, js: string): Promise<string> {
  await writeFile(file, `#!/bin/sh\n"${slashes(process.execPath)}" "${slashes(js)}"\n`)
  await chmod(file, 0o755)
  return slashes(file)
}

// A program found by name on PATH that only exits. On Windows an npm-style .cmd shim with its script, the form Got6
// runs there (through this Node, never cmd.exe).
export async function fakeProgram(folder: string, name: string): Promise<void> {
  await mkdir(folder, { recursive: true })
  if (process.platform === "win32") {
    await writeFile(path.join(folder, `${name}.js`), "process.exit(0)\n")
    await writeFile(path.join(folder, `${name}.cmd`), `@ECHO off\r\nnode "%~dp0\\${name}.js" %*\r\n`)
    return
  }
  await writeFile(path.join(folder, name), "#!/bin/sh\nexit 0\n")
  await chmod(path.join(folder, name), 0o755)
}
