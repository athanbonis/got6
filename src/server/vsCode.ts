import path from "node:path"
import { statKind, type PathKind } from "./openPath.js"

// The program and the arguments that go before the path.
export type Editor = { command: string; args: string[] }
export type EditorCandidate = { probe: string; kind: "file" | "directory"; editor: Editor }
export type EditorFinder = () => Promise<Editor | null>

const DRIVE_PATH = /^[A-Za-z]:[\\/]/
const MAC_APP = "Visual Studio Code"

function windowsCandidate(root: string | undefined, ...rest: string[]): EditorCandidate[] {
  if (root === undefined || !DRIVE_PATH.test(root)) return []
  const exe = path.win32.join(root, ...rest, "Microsoft VS Code", "Code.exe")
  return [{ probe: exe, kind: "file", editor: { command: exe, args: [] } }]
}

// Code.exe itself, never code.cmd: a .cmd file can only run through a shell.
export function vsCodeCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): EditorCandidate[] {
  if (platform === "win32") return [...windowsCandidate(env.LOCALAPPDATA, "Programs"), ...windowsCandidate(env.ProgramFiles)]
  if (platform === "darwin") {
    const editor = { command: "open", args: ["-a", MAC_APP] }
    return [path.posix.join("/Applications", `${MAC_APP}.app`), path.posix.join(home, "Applications", `${MAC_APP}.app`)].map((probe): EditorCandidate => ({ probe, kind: "directory", editor }))
  }
  // Only absolute PATH entries, so a relative one cannot pick up a "code" from the working folder.
  return (env.PATH ?? "")
    .split(":")
    .filter((dir) => dir.startsWith("/"))
    .map((dir): EditorCandidate => {
      const probe = path.posix.join(dir, "code")
      return { probe, kind: "file", editor: { command: probe, args: [] } }
    })
}

export async function findEditor(candidates: EditorCandidate[], kind: PathKind): Promise<Editor | null> {
  for (const candidate of candidates) {
    if ((await kind(candidate.probe)) === candidate.kind) return candidate.editor
  }
  return null
}

export function vsCodeFinder(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string, kind: PathKind = statKind): EditorFinder {
  return () => findEditor(vsCodeCandidates(platform, env, home), kind)
}
