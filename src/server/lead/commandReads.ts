import { ghReadsOnly } from "./ghReads.js"
import { gitReadsOnly } from "./gitReads.js"

// Does this command surely only read? Only git and gh, given as a bare name, and only the forms in gitReads and ghReads.
// Deny by default: false means "ask the owner", never "this writes". Pure; the repo's config and which git or gh runs
// are judged elsewhere (commandRules.ts).
export function readsOnly(program: string, args: readonly string[]): boolean {
  if (program === "git") return gitReadsOnly(args)
  if (program === "gh") return ghReadsOnly(args)
  return false
}
