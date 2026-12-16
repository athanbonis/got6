import { existsSync } from "node:fs"
import path from "node:path"

// Pictures go to Codex as localImage inputs (UserInput in v2/UserInput.ts: {type, path}) beside the text, never as a path in
// it. Got6 checks the file is there; Codex's app-server reads it itself, outside the shell sandbox (from its source, not tried).
export type CodexInputPart = { type: "text"; text: string } | { type: "localImage"; path: string }

export function codexInput(inputText: string, images: readonly string[] = []): CodexInputPart[] {
  return [{ type: "text", text: inputText }, ...images.map((file): CodexInputPart => ({ type: "localImage", path: file }))]
}

// The first picture whose file is gone, or null.
export function firstMissing(images: readonly string[]): string | null {
  return images.find((file) => !existsSync(file)) ?? null
}

export function pictureGoneNote(file: string): string {
  return `A picture is gone (${path.basename(file)}), so the message was not sent. Attach it again.`
}
