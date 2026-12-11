import { realpath } from "node:fs/promises"
import path from "node:path"
import { EXTENSION_API, isPanelError, panelFailure, type ActionAnswer, type ActionError } from "../../shared/extensions.js"
import { plainLine } from "../../shared/panelText.js"
import { isRecord } from "../../shared/guards.js"
import { parseRepoSpec, remoteRepoSpec, sameRepo, type RepoSpec } from "../../shared/repoSpec.js"
import { checkSpaceName } from "../../shared/spaceName.js"
import type { Extensions } from "./extensions.js"
import type { GitRunner } from "../core/git.js"
import { sameFolder, type IntegrationGrants } from "./integrationGrants.js"
import { isInsideRoot } from "../repos/managedRepo.js"

// Extensions (beta): an action's command prepares a folder; Got6 checks it, grants it for a short while, and the page then makes
// or reuses the space, starts the agent and sends the prompt once (the normal routes, each under the shared guard).

const MAX_FOLDER = 1024
const MAX_PROMPT_BYTES = 16 * 1024
const MAX_NOTES = 5
const MAX_NOTE = 300
const MAX_ARGS = 16
const MAX_ARG = 16_000
const SKILL = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/

// What an action command answered, once its shape is checked.
export interface PreparedAction {
  folder: string
  space: string
  prompt: string
  notes: string[]
  // Start options for the agent kind asked about; empty when it named none for that kind.
  args: string[]
  // The GitHub repo the folder's origin must be, when it named one.
  origin: RepoSpec | null
  // A skill the agent runs instead of the prompt, and what to say when it is not installed.
  skill: string | null
  skillMissing: string | null
}

type Failure = { ok: false; error: ActionError; message: string }
const failed = (message: string): Failure => ({ ok: false, error: "failed", message })

function argsFor(agents: unknown, kind: string): string[] | null {
  if (agents === undefined) return []
  if (!isRecord(agents)) return null
  const entry = Object.hasOwn(agents, kind) ? agents[kind] : undefined
  if (entry === undefined) return []
  if (!isRecord(entry)) return null
  const args = entry.args ?? []
  if (!Array.isArray(args) || args.length > MAX_ARGS || !args.every((arg) => typeof arg === "string" && arg.length <= MAX_ARG)) return null
  return [...(args as string[])]
}

// The action contract (api 1): { api, folder, space, prompt, notes?, origin?, skill?, skillMissing?, agents?: { <kind>: { args } } },
// or { error, message }. With a skill the prompt may be left out: the agent gets the skill's own command instead.
export function parseActionAnswer(value: unknown, kind: string): { ok: true; value: PreparedAction } | Failure {
  if (!isRecord(value)) return failed("The action did not answer a JSON object.")
  if (value.error !== undefined) return panelFailure(isPanelError(value.error) ? value.error : "failed", value.message)
  if (value.api !== EXTENSION_API) return failed(`The action answered an unknown version (expected "api": ${EXTENSION_API}).`)
  const { folder, space, notes, origin, skill, skillMissing } = value
  if (typeof folder !== "string" || folder.length > MAX_FOLDER || !path.isAbsolute(folder)) return failed("The action answered no full folder path.")
  const name = typeof space === "string" ? checkSpaceName(space, []) : null
  if (name === null || !name.ok) return failed("The action answered a space name Got6 cannot use.")
  if (skill !== undefined && (typeof skill !== "string" || !SKILL.test(skill))) return failed("The action answered a skill name Got6 cannot use.")
  const prompt = value.prompt === undefined && skill !== undefined ? "" : value.prompt
  if (typeof prompt !== "string" || (skill === undefined && prompt.trim() === "") || Buffer.byteLength(prompt) > MAX_PROMPT_BYTES) return failed("The action answered no prompt, or one over 16 KB.")
  const spec = origin === undefined || origin === null ? null : parseRepoSpec(origin)
  if (origin !== undefined && origin !== null && spec === null) return failed("The action answered an origin that is not org/repo.")
  const args = argsFor(value.agents, kind)
  if (args === null) return failed("The action answered start options that are not a list of text.")
  const lines = (Array.isArray(notes) ? notes.slice(0, MAX_NOTES) : []).flatMap((note) => (typeof note === "string" && note.trim() !== "" ? [plainLine(note, MAX_NOTE)] : []))
  const missing = typeof skillMissing === "string" ? plainLine(skillMissing, MAX_NOTE) : ""
  return { ok: true, value: { folder, space: name.name, prompt, notes: lines, args, origin: spec, skill: skill ?? null, skillMissing: missing === "" ? null : missing } }
}

const realOrNull = (folder: string): Promise<string | null> => realpath(folder).catch(() => null)

export type FolderCheck = { ok: true; folder: string } | Failure

// The folder's real path when it is inside one of the roots, the top of a git checkout, and (when given) a clone of origin.
// A folder inside the extension's own data folder is a plain working folder: no checkout needed, and no origin allowed.
export async function checkActionFolder(folder: string, check: { roots: readonly string[]; origin: RepoSpec | null; git: GitRunner; ownFolder?: string }): Promise<FolderCheck> {
  const real = await realOrNull(folder)
  if (real === null) return failed(`The folder it prepared does not exist: ${folder}`)
  const own = check.ownFolder === undefined ? null : await realOrNull(check.ownFolder)
  if (own !== null && check.origin === null && (isInsideRoot(own, real) || sameFolder(own, real))) return { ok: true, folder: real }
  let inside = false
  for (const root of check.roots.filter((entry) => path.isAbsolute(entry))) {
    const realRoot = await realOrNull(root)
    if (realRoot !== null && (isInsideRoot(realRoot, real) || sameFolder(realRoot, real))) inside = true
  }
  if (!inside) return { ok: false, error: "outside_roots", message: `The folder it prepared is outside the folders you allowed for this extension: ${real}. Add its parent in the extension's settings.` }
  const top = await check.git(real, ["rev-parse", "--show-toplevel"]).catch(() => null)
  const realTop = top?.code === 0 ? await realOrNull(top.stdout.trim()) : null
  if (realTop === null || !sameFolder(realTop, real)) return failed(`The folder it prepared is not the top of a git checkout: ${real}`)
  if (check.origin === null) return { ok: true, folder: real }
  const remote = await check.git(real, ["remote", "get-url", "origin"]).catch(() => null)
  const spec = remote?.code === 0 ? remoteRepoSpec(remote.stdout) : null
  if (spec === null || !sameRepo(spec, check.origin)) return failed(`The folder it prepared is not a clone of ${check.origin.org}/${check.origin.repo}: ${real}`)
  return { ok: true, folder: real }
}

type Accept = (args: readonly string[]) => string[] | null

export interface ActionDeps {
  extensions: Pick<Extensions, "runAction" | "active">
  grants: IntegrationGrants
  git: GitRunner
  // Got6's own folder (~/Got6): always allowed, as for any space.
  managedRoot?: string
  // The kind's allow-list for start options; undefined when that kind takes none.
  acceptArgs: (kind: string) => Accept | undefined
  // The text that runs an installed skill for that kind, found by its adapter; null when not installed.
  skillCommand?: (kind: string, name: string) => Promise<string | null>
}

const SOURCE_MAX = 60

// Runs the action, checks what it prepared and grants that one folder to the space and start that follow. Starts nothing.
export async function prepareAction(deps: ActionDeps, name: string, action: string, input: Record<string, unknown>, kind: string): Promise<ActionAnswer> {
  const run = await deps.extensions.runAction(name, action, input, kind)
  if (!run.ok) return run
  const parsed = parseActionAnswer(run.value, kind)
  if (!parsed.ok) return parsed
  const prepared = parsed.value
  let args: string[] = []
  if (prepared.args.length > 0) {
    const accepted = deps.acceptArgs(kind)?.(prepared.args) ?? null
    if (accepted === null) return { ok: false, error: "refused", message: `Got6 does not allow the start options it asked for ${kind}: ${prepared.args.join(" ").slice(0, 200)}` }
    args = accepted
  }
  let prompt = prepared.prompt
  if (prepared.skill !== null) {
    const command = (await deps.skillCommand?.(kind, prepared.skill).catch(() => null)) ?? null
    if (command === null) return { ok: false, error: "setup", message: prepared.skillMissing ?? `The ${prepared.skill} skill is not installed for ${kind}.` }
    prompt = command
  }
  const roots = [...run.roots, ...[deps.managedRoot].filter((root) => root !== undefined)]
  const folder = await checkActionFolder(prepared.folder, { roots, origin: prepared.origin, git: deps.git, ownFolder: run.dataFolder })
  if (!folder.ok) return folder
  // Turned off while it ran: nothing is granted.
  if (!deps.extensions.active(name)) return { ok: false, error: "not_found", message: `${name} was turned off while it ran.` }
  const source = `${name} ${action}`.slice(0, SOURCE_MAX).trim()
  const grant = deps.grants.issue({ folder: folder.folder, agent: kind, args, source, action: { extension: name, id: action } })
  const applied = args.length > 0 ? [`Starts ${kind} with: ${args.join(" ")}`] : []
  // A skill's command is for this kind only, so the page starts this kind.
  return { ok: true, grant, folder: folder.folder, space: prepared.space, prompt, notes: [...prepared.notes, ...applied], kind: prepared.skill === null ? null : kind }
}
