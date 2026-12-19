import { createHash } from "node:crypto"

// Hashes of what Got6 wrote to a decisions file, so a later read can tell a hand edit. Agent-neutral.

// What Got6 saw when it last wrote a file: a hash of each line it wrote and of the whole file.
export interface KnownHashes {
  lines: string[]
  file: string
}

const sha = (text: string): string => createHash("sha256").update(text).digest("hex")

export const lineHash = (line: string): string => sha(line.trimEnd()).slice(0, 16)
export const fileHash = (text: string): string => sha(text).slice(0, 16)
