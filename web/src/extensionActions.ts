import type { ActionAnswer } from "../../src/shared/extensions.js"
import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import type { Space } from "../../src/shared/types.js"
import type { CreateSpaceResult, SendResult, StartResult } from "./api.js"
import { sendErrorText } from "./sendErrors.js"
import { START_ERROR_TEXT } from "./startErrors.js"
import { dispatchName } from "../../src/shared/jobName.js"

// Extensions (beta): an item's action button. The extension prepares a folder; then the space for it, the normal start there
// (no worktree of Got6's) and the prompt as the first message, sent once.

export type PrepareResult = ActionAnswer | { ok: false; error: "network" | "signed_out" | "extensions_off" | "invalid_body"; message?: string }

export interface ExtensionActionInput {
  extension: string
  action: string
  input: Record<string, unknown>
  spaces: readonly Space[]
  // Agent names in use in a space now.
  takenNames: (spaceId: string) => readonly string[]
  // The agent kind to start in a space; null for a new one.
  kindFor: (spaceId: string | null) => string
}

export interface ExtensionActionDeps {
  prepare: (extension: string, action: string, input: Record<string, unknown>, kind: string) => Promise<PrepareResult>
  createSpace: (name: string, cwd: string, grant: string) => Promise<CreateSpaceResult>
  start: (spaceId: string, name: string, kind: string, integration: { cwd: string; grant: string }) => Promise<StartResult>
  send: (paneId: string, text: string) => Promise<SendResult>
  // What is happening now, for the button.
  progress?: (text: string) => void
}

export type ExtensionActionResult = { ok: true; spaceId: string; name: string; notes: string[] } | { ok: false; text: string }

const LOCAL_TEXT: Record<string, string> = {
  network: "Could not reach Got6. Try again.",
  signed_out: SIGNED_OUT_TEXT,
  extensions_off: "Extensions (beta) is off.",
  invalid_body: "Got6 could not run that action.",
}

export function prepareErrorText(result: Exclude<PrepareResult, { ok: true }>): string {
  return result.message ?? LOCAL_TEXT[result.error] ?? "It did not work."
}

// Same folder as the server would say, for finding a space by its home: slashes, a trailing slash, and Windows case.
export function samePath(a: string, b: string): boolean {
  const norm = (folder: string): string => {
    const plain = folder.replace(/\\/g, "/").replace(/\/+$/, "")
    return /^[A-Za-z]:/.test(plain) ? plain.toLowerCase() : plain
  }
  return norm(a) === norm(b)
}

// Only the space whose home is the folder: a name the extension gives never picks another space.
export function actionSpace(spaces: readonly Space[], folder: string): Space | null {
  return spaces.find((space) => space.homeFolder !== null && samePath(space.homeFolder, folder)) ?? null
}

const SPACE_NAME_MAX = 40

// The name, or "<name>-2", "-3"... when a space already has it.
export function freeSpaceName(spaces: readonly Space[], name: string): string {
  const taken = new Set(spaces.map((space) => space.label.trim().toLowerCase()))
  if (!taken.has(name.toLowerCase())) return name
  for (let index = 2; ; index += 1) {
    const tail = `-${index}`
    const candidate = `${name.slice(0, SPACE_NAME_MAX - tail.length).trimEnd()}${tail}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

export async function runExtensionAction(input: ExtensionActionInput, deps: ExtensionActionDeps): Promise<ExtensionActionResult> {
  deps.progress?.("Preparing…")
  // The kind for a new space; an existing space may start another kind, which then starts without the extension's options.
  const prepared = await deps.prepare(input.extension, input.action, input.input, input.kindFor(null))
  if (!prepared.ok) return { ok: false, text: prepareErrorText(prepared) }
  const integration = { cwd: prepared.folder, grant: prepared.grant }

  const space = actionSpace(input.spaces, prepared.folder)
  let spaceId = space?.id ?? null
  let spaceName = space?.label ?? prepared.space
  if (spaceId === null) {
    deps.progress?.("Opening a space…")
    spaceName = freeSpaceName(input.spaces, prepared.space)
    const created = await deps.createSpace(spaceName, prepared.folder, prepared.grant)
    if (!created.ok) return { ok: false, text: created.error === "name_taken" ? `A space called ${spaceName} already exists.` : `Could not open a space for it (${created.error}).` }
    spaceId = created.workspaceId
  }

  deps.progress?.("Starting…")
  const name = dispatchName(input.action, space === null ? [] : input.takenNames(spaceId))
  // A skill's command is typed for the kind it was found for, so that kind starts.
  const kind = prepared.kind ?? input.kindFor(space === null ? null : spaceId)
  const started = await deps.start(spaceId, name, kind, integration)
  if (!started.ok) return { ok: false, text: START_ERROR_TEXT[started.error] }
  if (started.paneId === null) return { ok: false, text: `Started ${name}, but it did not get the prompt. Find it in ${spaceName}.` }
  const sent = await deps.send(started.paneId, prepared.prompt)
  if (!sent.ok) return { ok: false, text: `Started ${name}, but it did not get the prompt: ${sendErrorText(sent.error, name)}` }
  const dropped = started.argsDropped === true ? [`Started without ${input.extension}'s start options: this agent kind does not take them.`] : []
  return { ok: true, spaceId, name, notes: [...prepared.notes, ...dropped] }
}
