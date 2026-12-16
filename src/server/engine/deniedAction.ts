import { redactKeyShapes } from "../core/keyShapes.js"

// What a denied command would have done, in a few words, or null when that is not plain. The command is untrusted text:
// only a git push or a PR merge made of plain words is named, and only its remote, branch, PR number and repo are shown.
// Quotes, several commands, variables, unknown options, URLs and anything that may be a key give null.

export const MAX_ACTION_NAME = 60
const MAX_COMMAND = 500
const PLAIN = /^[A-Za-z0-9._/:@+=~ -]+$/
const NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/
// An unbroken run this long is more likely a key than a name.
const LONG_RUN = /[A-Za-z0-9]{20,}/
const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i

const PUSH_QUIET = new Set(["-u", "--set-upstream", "--no-verify", "-q", "--quiet", "-v", "--verbose", "--progress", "--porcelain"])
const PUSH_FORCE = new Set(["-f", "--force", "--force-with-lease"])
const PUSH_DELETE = new Set(["-d", "--delete"])
const MERGE_FLAGS = new Set(["-s", "--squash", "-m", "--merge", "-r", "--rebase", "-d", "--delete-branch"])

function safeName(text: string | undefined): text is string {
  return text !== undefined && text.length <= MAX_ACTION_NAME && NAME.test(text) && !LONG_RUN.test(text) && !UUID.test(text)
}

export function deniedAction(command: string): string | null {
  if (command.length > MAX_COMMAND || !PLAIN.test(command) || redactKeyShapes(command) !== command) return null
  const words = command.split(" ").filter((word) => word !== "")
  if (words[0] === "git") {
    const rest = words[1] === "-C" ? words.slice(3) : words.slice(1)
    return rest[0] === "push" ? pushAction(rest.slice(1)) : null
  }
  return words[0] === "gh" && words[1] === "pr" && words[2] === "merge" ? mergeAction(words.slice(3)) : null
}

function pushAction(words: readonly string[]): string | null {
  let force = false
  let remove = false
  const targets: string[] = []
  for (const word of words) {
    if (PUSH_FORCE.has(word)) force = true
    else if (PUSH_DELETE.has(word)) remove = true
    else if (PUSH_QUIET.has(word)) continue
    else if (word.startsWith("-")) return null
    else targets.push(word)
  }
  const [remote, spec] = targets
  if (targets.length > 2 || (remote !== undefined && !safeName(remote))) return null
  if (spec === undefined) {
    if (remove) return null
    const verb = force ? "force-pushing" : "pushing"
    return remote === undefined ? `${verb} with git` : `${verb} to ${remote}`
  }
  if (spec.startsWith("+")) force = true
  const parts = spec.replace(/^\+/, "").split(":")
  const source = parts[0]
  const target = parts.length === 1 ? source : parts[1]
  if (parts.length > 2 || (remove && parts.length > 1)) return null
  if (parts.length === 2 && source === "") remove = true
  else if (!safeName(source)) return null
  const branch = target?.replace(/^refs\/heads\//, "")
  if (!safeName(branch)) return null
  if (remove) return `deleting ${branch} on ${remote}`
  const verb = force ? "force-pushing" : "pushing"
  return branch === "HEAD" ? `${verb} to ${remote}` : `${verb} to ${branch} on ${remote}`
}

function mergeAction(words: readonly string[]): string | null {
  let number: string | null = null
  let repo: string | null = null
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? ""
    if (MERGE_FLAGS.has(word)) continue
    if (word === "--repo" || word === "-R") {
      const value = words[++i]
      if (!safeName(value) || value.split("/").length !== 2) return null
      repo = value
    } else if (number === null && /^[1-9]\d{0,6}$/.test(word)) number = word
    else return null
  }
  if (number === null) return null
  return repo === null ? `merging PR #${number}` : `merging PR #${number} in ${repo}`
}
