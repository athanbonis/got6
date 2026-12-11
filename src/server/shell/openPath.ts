import { spawn } from "node:child_process"
import { stat } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { isRemotePath, normaliseFolder } from "../core/folders.js"
import type { Editor, EditorFinder } from "./vsCode.js"

export type OpenPathError = "bad_path" | "not_found"
export type OpenApp = "files" | "code"
export type CheckedPath = { ok: true; path: string; isDirectory: boolean } | { ok: false; error: OpenPathError }
export type Launch = { command: string; args: string[] }
// Starts a program with an argument array, never through a shell.
export type Launcher = (launch: Launch) => Promise<void>
export type PathKind = (target: string) => Promise<"file" | "directory" | null>

const DRIVE_PATH = /^[A-Za-z]:[\\/]/
// Explorer splits its own command line on commas, so such a path could be read as more than one.
const WIN32_UNSAFE = /[,"\u0000-\u001f]/
const CONTROL = /[\u0000-\u001f]/
const OPEN_PATH_BODY_LIMIT = 4096
const STATUS: Record<OpenPathError, number> = { bad_path: 400, not_found: 404 }

export async function statKind(target: string): Promise<"file" | "directory" | null> {
  const info = await stat(target).catch(() => null)
  if (info === null) return null
  if (info.isDirectory()) return "directory"
  return info.isFile() ? "file" : null
}

// Absolute, local, plain and existing; anything else is refused before a program is started.
export async function checkOpenPath(value: unknown, kind: PathKind = statKind): Promise<CheckedPath> {
  if (typeof value !== "string" || isRemotePath(value)) return { ok: false, error: "bad_path" }
  const trimmed = value.trim()
  if (process.platform === "win32" ? !DRIVE_PATH.test(trimmed) || WIN32_UNSAFE.test(trimmed) : !trimmed.startsWith("/") || CONTROL.test(trimmed)) {
    return { ok: false, error: "bad_path" }
  }
  const target = normaliseFolder(trimmed)
  if (target === null || isRemotePath(target)) return { ok: false, error: "bad_path" }
  const found = await kind(target)
  if (found === null) return { ok: false, error: "not_found" }
  return { ok: true, path: target, isDirectory: found === "directory" }
}

function windowsExplorer(): string {
  return path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "explorer.exe")
}

// A bundle such as Foo.app is a folder that `open` would run, so anything with an extension is only revealed.
function looksLikeBundle(target: string): boolean {
  return path.posix.extname(target) !== ""
}

// A folder opens in the file manager; a file is only shown in its folder, never opened or run.
export function launchFor(checked: { path: string; isDirectory: boolean }, platform: NodeJS.Platform = process.platform): Launch {
  const target = checked.path
  if (platform === "win32") return { command: windowsExplorer(), args: [checked.isDirectory ? target : `/select,${target}`] }
  if (platform === "darwin") {
    return { command: "open", args: checked.isDirectory && !looksLikeBundle(target) ? [target] : ["-R", target] }
  }
  return { command: "xdg-open", args: [checked.isDirectory ? target : path.posix.dirname(target)] }
}

// The editor gets the path as one argument of its own; it opens the file, it never runs it.
export function editorLaunch(editor: Editor, target: string): Launch {
  return { command: editor.command, args: [...editor.args, target] }
}

function openAppFrom(body: object): OpenApp | null {
  if (!("app" in body) || body.app === undefined || body.app === "files") return "files"
  return body.app === "code" ? "code" : null
}

export const spawnLauncher: Launcher = ({ command, args }) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, detached: true, stdio: "ignore", windowsHide: false })
    child.once("error", reject)
    child.once("spawn", () => {
      child.unref()
      resolve()
    })
  })

// The app's onRequest hook keeps these behind the session cookie, Host, same-origin and x-standup checks.
export function registerOpenPathRoute(app: FastifyInstance, deps: { launch: Launcher; kind?: PathKind; findEditor?: EditorFinder }): void {
  const findEditor = deps.findEditor ?? (async () => null)
  app.get("/api/open-path/editor", async () => ({ code: (await findEditor()) !== null }))

  app.post("/api/open-path", { bodyLimit: OPEN_PATH_BODY_LIMIT }, async (request, reply) => {
    const body: unknown = request.body
    if (typeof body !== "object" || body === null) return reply.code(400).send({ error: "bad_path" })
    const value = "path" in body ? body.path : undefined
    const target = openAppFrom(body)
    if (target === null) return reply.code(400).send({ error: "bad_app" })
    const checked = await checkOpenPath(value, deps.kind)
    if (!checked.ok) return reply.code(STATUS[checked.error]).send({ error: checked.error })
    let launch = launchFor(checked)
    if (target === "code") {
      const editor = await findEditor()
      if (editor === null) return reply.code(404).send({ error: "editor_not_found" })
      launch = editorLaunch(editor, checked.path)
    }
    try {
      await deps.launch(launch)
    } catch {
      return reply.code(500).send({ error: "launch_failed" })
    }
    return reply.code(204).send()
  })
}
