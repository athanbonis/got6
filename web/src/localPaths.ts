import type { MenuItem } from "./menuTypes.js"

export * from "../../src/shared/localPaths.js"

// The server is local, so the browser's own platform says whether a /home/... path can be one of its paths.
export function posixPathsOpen(userAgent: string): boolean {
  return !/Windows/i.test(userAgent)
}

export type OpenPathError = "not_found" | "bad_path" | "editor_not_found" | "failed"
export type OpenApp = "files" | "code"

export function openPathErrorFrom(status: number, body: unknown): OpenPathError {
  const code = typeof body === "object" && body !== null && "error" in body ? body.error : undefined
  if (status === 404 && code === "not_found") return "not_found"
  if (status === 404 && code === "editor_not_found") return "editor_not_found"
  return status === 400 && code === "bad_path" ? "bad_path" : "failed"
}

const ERROR_TEXT: Record<OpenPathError, string> = {
  not_found: "Not found",
  bad_path: "Can't open this path",
  editor_not_found: "VS Code not found",
  failed: "Couldn't open",
}

export function openPathErrorText(error: OpenPathError): string {
  return ERROR_TEXT[error]
}

export function editorFoundFrom(body: unknown): boolean {
  return typeof body === "object" && body !== null && "code" in body && body.code === true
}

// "Open in VS Code" only when the server found it.
export function pathMenuItems(codeFound: boolean, open: (app: OpenApp) => void): MenuItem[] {
  const items: MenuItem[] = [{ label: "Show in folder", icon: "folder", onSelect: () => open("files") }]
  if (codeFound) items.push({ label: "Open in VS Code", icon: "code", onSelect: () => open("code") })
  return items
}
