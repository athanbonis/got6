import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { lstat, mkdir, open, realpath, rm, stat } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import {
  EXTENSION_API,
  isExtensionName,
  MAX_SETTING_LENGTH,
  panelFailure,
  parseManifest,
  parsePanelAnswer,
  parseSetupAnswer,
  type ActionError,
  type ExtensionState,
  type ExtensionSummary,
  type InstalledExtension,
  type Manifest,
  type ManifestPanel,
  type PanelEntry,
  type PanelView,
  type ProgramCheck,
  type SetupResult,
} from "../../shared/extensions.js"
import { resolveCommand, runCommand, type CommandResult, type RunOptions } from "./extensionRunner.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import { findProgram, type Launch } from "../shell/programPath.js"
import { MAX_REPLY_CHARS, parseStartedAgent, type StartedAgent } from "./startedAgent.js"

// Extensions (beta): extensions/extensions.json (the setting, what is installed and the owner's settings for each) and
// extension-data/<name>/ in the data folder. Local folders only, linked as is. Deleting extensions/ returns Got6 to how it was.

const MANIFEST = "extension.json"
const MAX_MANIFEST_BYTES = 64 * 1024

interface LinkedExtension {
  name: string
  // Real path of the linked folder; never written to or deleted by Got6.
  folder: string
  // sha256 of extension.json as confirmed.
  hash: string
  on: boolean
  // The owner's values, by setting id. Kept here, not in the extension's own data folder, so a command cannot change them.
  settings: Record<string, string>
  // The agent each action last started, by action id; kept here so a command cannot point a panel at another agent.
  started?: Record<string, StartedAgent>
}

interface Data {
  enabled: boolean
  installed: LinkedExtension[]
}

export type PreviewResult = { ok: true; summary: ExtensionSummary; hash: string } | { ok: false; error: "bad_folder" | "bad_manifest"; message: string }
export type InstallResult = { ok: true } | { ok: false; error: "bad_folder" | "bad_manifest" | "changed" | "name_taken"; message: string }
export type SettingsResult = { ok: true } | { ok: false; error: "not_found" | "changed" | "bad_settings"; message: string }
// An action command's raw answer, and the folders the owner allowed it (its folder settings).
export type ActionRun = { ok: true; value: unknown; roots: string[]; dataFolder: string } | { ok: false; error: ActionError; message: string }

// At most this many actions of one extension prepare at once.
const MAX_RUNNING_ACTIONS = 4

export interface Extensions {
  enabled(): boolean
  setEnabled(on: boolean): Promise<void>
  list(): Promise<InstalledExtension[]>
  // Reads the folder and checks programs; runs nothing.
  preview(folder: string): Promise<PreviewResult>
  // Only when extension.json still has the hash the owner confirmed.
  install(folder: string, hash: string): Promise<InstallResult>
  setOn(name: string, on: boolean): Promise<boolean>
  // Unlinks it; its data folder goes only when asked.
  remove(name: string, deleteData: boolean): Promise<boolean>
  // Today panels of the extensions that are on and unchanged; nothing runs while the setting is off.
  panels(): Promise<PanelEntry[]>
  // A panel that declares a refresh button: its cached answer goes stale, so the next read runs it. Never two runs at once.
  refreshPanel(name: string, panel: string): Promise<boolean>
  // Only settings its extension.json declares; folder settings must be full paths.
  setSettings(name: string, values: unknown): Promise<SettingsResult>
  // Runs one declared action's command for an agent of this kind; starts nothing.
  runAction(name: string, action: string, input: Record<string, unknown>, agent: string): Promise<ActionRun>
  // Runs its setup command, only when the owner clicks. Settings it answers are checked like the form, then saved.
  runSetup(name: string, confirmed: readonly string[]): Promise<SetupResult>
  // On, with Extensions (beta) on: checked again right before a grant is issued.
  active(name: string): boolean
  // Called when an extension (null: all of them) is turned off, removed, re-confirmed or changes settings.
  onStop(listener: (name: string | null) => void): void
  // An agent started from one of its actions; a panel that reads that action gets this agent's last full reply.
  started(name: string, action: string, agent: Pick<StartedAgent, "paneId" | "name" | "workspaceId" | "sessionId">): Promise<void>
}

export type CommandRun = (launch: Launch, args: readonly string[], options: RunOptions) => Promise<CommandResult>

export interface ExtensionsDeps {
  dir: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  execPath?: string
  now?: () => number
  run?: CommandRun
  // The start options an action may pass, per agent kind, for the confirm screen.
  startOptions?: () => { kind: string; text: string }[]
  // The folder Got6 clones GitHub repos into (<workspace>/<org>/<repo>); sent to setup.
  workspace?: string
  // The started agent's last full reply; "gone" when its pane no longer holds it. Without it, panels that read one get none.
  replyOf?: (agent: StartedAgent) => PanelReply | null | "gone"
}

export interface PanelReply {
  text: string
  at: string
}


// Older files kept a bare pane id; those are dropped.
function parseStarted(value: unknown): Record<string, StartedAgent> | null {
  if (!isRecord(value)) return null
  const kept: Record<string, StartedAgent> = {}
  for (const [action, entry] of Object.entries(value)) {
    const agent = parseStartedAgent(entry)
    if (isExtensionName(action) && agent !== null) kept[action] = agent
  }
  return Object.keys(kept).length === 0 ? null : kept
}

const EMPTY: Data = { enabled: false, installed: [] }

export function parseExtensionsData(raw: string | null): Data {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw ?? "")
  } catch {
    return EMPTY
  }
  if (!isRecord(parsed)) return EMPTY
  const installed: LinkedExtension[] = []
  for (const value of Array.isArray(parsed.installed) ? parsed.installed : []) {
    if (!isRecord(value) || !isExtensionName(value.name) || typeof value.folder !== "string" || !path.isAbsolute(value.folder) || typeof value.hash !== "string") continue
    if (installed.some((other) => other.name === value.name)) continue
    const settings = isRecord(value.settings) ? Object.fromEntries(Object.entries(value.settings).filter(([id, text]) => isExtensionName(id) && typeof text === "string" && text.length <= MAX_SETTING_LENGTH)) : {}
    const started = parseStarted(value.started)
    installed.push({ name: value.name, folder: value.folder, hash: value.hash, on: value.on === true, settings: settings as Record<string, string>, ...(started === null ? {} : { started }) })
  }
  return { enabled: parsed.enabled === true, installed }
}

type Read = { ok: true; folder: string; hash: string; manifest: Manifest } | { ok: false; error: "bad_folder" | "bad_manifest"; message: string; folder?: string; hash?: string }

// Opened once and read from that handle: a plain file of at most 64 KB. Non-blocking open, so a FIFO cannot hold the server.
async function readManifestBytes(file: string): Promise<{ ok: true; bytes: Buffer } | { ok: false; message: string }> {
  let handle
  try {
    handle = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return { ok: false, message: code === "ENOENT" ? "The folder has no extension.json." : code === "EISDIR" ? "extension.json is not a file." : "extension.json could not be read." }
  }
  try {
    if (!(await handle.stat()).isFile()) return { ok: false, message: "extension.json is not a file." }
    const buffer = Buffer.alloc(MAX_MANIFEST_BYTES + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    if (length > MAX_MANIFEST_BYTES) return { ok: false, message: "extension.json is too large." }
    return { ok: true, bytes: buffer.subarray(0, length) }
  } catch {
    return { ok: false, message: "extension.json could not be read." }
  } finally {
    await handle.close().catch(() => undefined)
  }
}

// The folder's real path, extension.json's hash and what it declares.
async function readExtension(folder: string): Promise<Read> {
  if (!path.isAbsolute(folder)) return { ok: false, error: "bad_folder", message: "Give the folder's full path." }
  let real: string
  try {
    real = await realpath(folder)
    if (!(await stat(real)).isDirectory()) return { ok: false, error: "bad_folder", message: "That is not a folder." }
  } catch {
    return { ok: false, error: "bad_folder", message: "That folder does not exist." }
  }
  const read = await readManifestBytes(path.join(real, MANIFEST))
  if (!read.ok) return { ok: false, error: "bad_manifest", message: read.message, folder: real }
  const { bytes } = read
  const hash = createHash("sha256").update(bytes).digest("hex")
  let json: unknown
  try {
    json = JSON.parse(bytes.toString("utf8"))
  } catch {
    return { ok: false, error: "bad_manifest", message: "extension.json is not valid JSON.", folder: real, hash }
  }
  const parsed = parseManifest(json)
  return parsed.ok ? { ok: true, folder: real, hash, manifest: parsed.value } : { ok: false, error: "bad_manifest", message: parsed.error, folder: real, hash }
}

// A panel's "run again now" button is ignored this soon after its last run.
export const MIN_RERUN_SECONDS = 10

// reply: which reply it last ran with, so a new one runs the panel again at once.
type PanelCache ={ hash: string; reply: string; at: number; view: PanelView | null; pending: Promise<PanelView> | null; stop: AbortController | null }

export async function openExtensions(deps: ExtensionsDeps): Promise<Extensions> {
  const env = deps.env ?? process.env
  const platform = deps.platform ?? process.platform
  const execPath = deps.execPath ?? process.execPath
  const now = deps.now ?? Date.now
  const run = deps.run ?? runCommand
  const startOptions = deps.startOptions ?? (() => [])
  const file = path.join(deps.dir, "extensions", "extensions.json")
  const dataFolder = (name: string): string => path.join(deps.dir, "extension-data", name)
  let data = parseExtensionsData(await readOptional(file))
  let writes: Promise<void> = Promise.resolve()
  const cache = new Map<string, PanelCache>()
  // Actions preparing now, by extension, so turning one off or removing it stops them.
  const running = new Map<string, Set<AbortController>>()
  // One setup per extension at a time.
  const setups = new Map<string, AbortController>()
  const stopListeners: ((name: string | null) => void)[] = []

  const save = (next: Data): Promise<void> => {
    data = next
    const text = `${JSON.stringify(next, null, 2)}\n`
    writes = writes.then(async () => {
      await mkdir(path.dirname(file), { recursive: true })
      await writeAtomically(file, text)
    })
    return writes
  }

  // Drops cached answers and stops runs still going; all of them for null.
  const forget = (name: string | null): void => {
    for (const [key, entry] of cache) {
      if (name !== null && !key.startsWith(`${name}/`)) continue
      entry.stop?.abort()
      cache.delete(key)
    }
    for (const [key, stops] of running) if (name === null || key === name) for (const stop of stops) stop.abort()
    for (const [key, stop] of setups) if (name === null || key === name) stop.abort()
    for (const listener of stopListeners) listener(name)
  }

  // extension-data/<name> itself, a real folder (not a link) inside extension-data; else nothing is deleted.
  const removeData = async (name: string): Promise<void> => {
    const target = dataFolder(name)
    try {
      const root = await realpath(path.join(deps.dir, "extension-data"))
      const entry = await lstat(target)
      if (entry.isSymbolicLink() || !entry.isDirectory()) return
      const real = await realpath(target)
      if (path.dirname(real) !== root || path.basename(real) !== name) return
      await rm(real, { recursive: true, force: true })
    } catch {
      // Already gone.
    }
  }

  const programs = (names: readonly string[]): ProgramCheck[] =>
    names.map((name) => {
      const found = findProgram(name, env, platform, execPath)
      return { name, state: found.ok ? "found" : found.reason }
    })

  const summaryOf = (folder: string, manifest: Manifest): ExtensionSummary => ({
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    folder,
    commands: Object.entries(manifest.commands).map(([id, argv]) => ({ id, argv })),
    panels: manifest.panels.map(({ id, title, command, refreshSeconds, reads }) => ({ id, title, command, refreshSeconds, ...(reads === undefined ? {} : { reads }) })),
    actions: manifest.actions,
    settings: manifest.settings,
    setup: manifest.setup,
    startOptions: manifest.actions.length > 0 ? startOptions() : [],
    programs: programs(manifest.programs),
    unused: manifest.unused,
  })

  const stateOf = (record: LinkedExtension, read: Read): ExtensionState => {
    if (!read.ok && read.hash === undefined) return "missing"
    if (read.hash !== record.hash) return "changed"
    return read.ok ? "ready" : "invalid"
  }

  // One declared command, in the extension folder, with the owner's settings and this input on stdin.
  const runDeclared = async (record: LinkedExtension, manifest: Manifest, command: string, input: object, timeoutSeconds: number, signal: AbortSignal): Promise<CommandResult> => {
    const argv = Object.hasOwn(manifest.commands, command) ? manifest.commands[command] : undefined
    const resolved = resolveCommand(argv ?? [], record.folder, { env, platform, execPath })
    if (!resolved.ok) return panelFailure("setup", resolved.message)
    const folder = dataFolder(record.name)
    await mkdir(folder, { recursive: true }).catch(() => undefined)
    return run(resolved.launch, resolved.args, {
      cwd: record.folder,
      input: { api: EXTENSION_API, settings: { ...record.settings }, ...input },
      timeoutMs: timeoutSeconds * 1000,
      env: { ...env, GOT6_EXTENSION_DATA: folder },
      platform,
      signal,
    })
  }

  // Forgets the agent an action started, unless a newer start replaced it meanwhile.
  // Saves a change to the agent an action started, unless a newer start replaced it meanwhile.
  const updateStarted = async (name: string, action: string, agent: StartedAgent, next: StartedAgent): Promise<void> => {
    const record = data.installed.find((entry) => entry.name === name)
    if (record?.started?.[action] !== agent) return
    await save({ ...data, installed: data.installed.map((entry) => (entry === record ? { ...entry, started: { ...record.started, [action]: next } } : entry)) })
  }

  // The reply a panel reads: the last full reply of the agent its action last started. Once that agent is gone, its last
  // reply stays, without a pane to open.
  const readReply = async (record: LinkedExtension, panel: ManifestPanel): Promise<{ paneId: string | null; reply: PanelReply } | null> => {
    const action = panel.reads
    const agent = action === undefined ? undefined : record.started?.[action]
    if (action === undefined || agent === undefined) return null
    const found = agent.ended === true ? "gone" : (deps.replyOf?.(agent) ?? null)
    if (found === "gone") {
      if (agent.ended !== true) await updateStarted(record.name, action, agent, { ...agent, ended: true }).catch(() => undefined)
      return agent.lastReply === undefined ? null : { paneId: null, reply: agent.lastReply }
    }
    const reply = found === null ? (agent.lastReply ?? null) : { text: found.text.slice(0, MAX_REPLY_CHARS), at: found.at }
    if (reply !== null && (reply.text !== agent.lastReply?.text || reply.at !== agent.lastReply.at)) {
      await updateStarted(record.name, action, agent, { ...agent, lastReply: reply }).catch(() => undefined)
    }
    return reply === null ? null : { paneId: agent.paneId, reply }
  }

  const runPanel = async (record: LinkedExtension, manifest: Manifest, panel: ManifestPanel, reply: PanelReply | null, signal: AbortSignal): Promise<PanelView> => {
    const result = await runDeclared(record, manifest, panel.command, { input: {}, ...(reply === null ? {} : { reply }) }, panel.timeoutSeconds, signal)
    return result.ok ? parsePanelAnswer(result.value, manifest.actions) : panelFailure(result.error, result.message)
  }

  // The record that is on, and its extension.json as confirmed; null otherwise.
  const ready = async (name: string): Promise<{ record: LinkedExtension; manifest: Manifest } | null> => {
    const record = data.installed.find((entry) => entry.name === name)
    if (record === undefined) return null
    const read = await readExtension(record.folder)
    return read.ok && read.hash === record.hash ? { record, manifest: read.manifest } : null
  }

  const checkSettings = (manifest: Manifest, values: unknown): { ok: true; values: Record<string, string> } | { ok: false; message: string } => {
    if (!isRecord(values)) return { ok: false, message: "Settings must be an object." }
    const kept: Record<string, string> = {}
    for (const [id, raw] of Object.entries(values)) {
      const setting = manifest.settings.find((entry) => entry.id === id)
      if (setting === undefined) return { ok: false, message: `It has no setting named ${id}.` }
      const text = typeof raw === "string" ? raw.trim() : null
      if (text === null || text.length > MAX_SETTING_LENGTH || /[\x00-\x1f\x7f]/.test(text)) return { ok: false, message: `${setting.label}: plain text of up to ${MAX_SETTING_LENGTH} characters.` }
      if (setting.type === "folder" && text !== "" && !path.isAbsolute(text)) return { ok: false, message: `${setting.label}: give the folder's full path.` }
      if (text !== "") kept[id] = text
    }
    return { ok: true, values: kept }
  }

  // At most one run per panel at a time; a cached answer until refreshSeconds pass, then the last one while the next runs.
  const panelView = (record: LinkedExtension, manifest: Manifest, panel: ManifestPanel, read: { reply: PanelReply } | null): Promise<PanelView> => {
    const key = `${record.name}/${panel.id}`
    // Not the pane: a closed agent's same reply does not run the panel again.
    const replyKey = read === null ? "" : `${read.reply.at} ${read.reply.text.length}`
    let entry = cache.get(key)
    if (entry === undefined || entry.hash !== record.hash) {
      entry = { hash: record.hash, reply: replyKey, at: 0, view: null, pending: null, stop: null }
      cache.set(key, entry)
    }
    const current = entry
    // A new reply waits for its run: the old answer would show the last brief.
    const newReply = current.reply !== replyKey
    const fresh = current.view !== null && !newReply && now() - current.at < panel.refreshSeconds * 1000
    if (!fresh && current.pending === null) {
      const stop = new AbortController()
      current.stop = stop
      current.reply = replyKey
      current.pending = runPanel(record, manifest, panel, read?.reply ?? null, stop.signal)
        .catch(() => panelFailure("failed"))
        .then((view) => {
          current.view = view
          current.at = now()
          current.pending = null
          current.stop = null
          return view
        })
    }
    return current.view !== null && (!newReply || current.pending === null) ? Promise.resolve(current.view) : (current.pending as Promise<PanelView>)
  }

  return {
    enabled: () => data.enabled,
    active: (name) => data.enabled && data.installed.some((record) => record.name === name && record.on),
    onStop(listener) {
      stopListeners.push(listener)
    },
    async setEnabled(on) {
      if (!on) forget(null)
      await save({ ...data, enabled: on })
    },
    async list() {
      return Promise.all(
        data.installed.map(async (record) => {
          const read = await readExtension(record.folder)
          return { name: record.name, folder: record.folder, on: record.on, state: stateOf(record, read), summary: read.ok ? summaryOf(read.folder, read.manifest) : null, values: { ...record.settings } }
        }),
      )
    },
    async preview(folder) {
      const read = await readExtension(folder)
      if (!read.ok) return { ok: false, error: read.error, message: read.message }
      return { ok: true, summary: summaryOf(read.folder, read.manifest), hash: read.hash }
    },
    async install(folder, hash) {
      const read = await readExtension(folder)
      if (!read.ok) return { ok: false, error: read.error, message: read.message }
      if (read.hash !== hash) return { ok: false, error: "changed", message: "extension.json changed since you looked. Check it again." }
      const { name } = read.manifest
      const other = data.installed.find((record) => record.name === name)
      if (other !== undefined && other.folder !== read.folder) return { ok: false, error: "name_taken", message: `An extension named ${name} is already installed from ${other.folder}.` }
      await mkdir(dataFolder(name), { recursive: true })
      forget(name)
      // Checking a changed one again keeps its on or off, and the settings it still declares.
      const declared = new Set(read.manifest.settings.map((setting) => setting.id))
      const settings = Object.fromEntries(Object.entries(other?.settings ?? {}).filter(([id]) => declared.has(id)))
      const record: LinkedExtension = { name, folder: read.folder, hash, on: other?.on ?? true, settings }
      await save({ ...data, installed: [...data.installed.filter((entry) => entry.name !== name), record] })
      return { ok: true }
    },
    async setOn(name, on) {
      if (!data.installed.some((record) => record.name === name)) return false
      forget(name)
      await save({ ...data, installed: data.installed.map((record) => (record.name === name ? { ...record, on } : record)) })
      return true
    },
    async remove(name, deleteData) {
      if (!isExtensionName(name) || !data.installed.some((record) => record.name === name)) return false
      forget(name)
      await save({ ...data, installed: data.installed.filter((record) => record.name !== name) })
      if (deleteData) await removeData(name)
      return true
    },
    async panels() {
      if (!data.enabled) return []
      const lists = await Promise.all(
        data.installed
          .filter((record) => record.on)
          .map(async (record) => {
            const read = await readExtension(record.folder)
            if (!read.ok || read.hash !== record.hash) return []
            return Promise.all(
              read.manifest.panels.map(async (panel) => {
                const reply = await readReply(record, panel)
                const view = await panelView(record, read.manifest, panel, reply)
                return {
                  extension: record.name,
                  id: panel.id,
                  title: panel.title,
                  view,
                  setup: read.manifest.setup?.label ?? null,
                  ...(reply?.paneId == null ? {} : { chat: reply.paneId }),
                  ...(reply === null ? {} : { at: reply.reply.at }),
                  ...(panel.refresh === undefined ? {} : { refresh: panel.refresh }),
                }
              }),
            )
          }),
      )
      return lists.flat()
    },
    async refreshPanel(name, panelId) {
      const record = data.installed.find((entry) => entry.name === name)
      if (!data.enabled || record === undefined || !record.on) return false
      const read = await readExtension(record.folder)
      const panel = read.ok && read.hash === record.hash ? read.manifest.panels.find((entry) => entry.id === panelId && entry.refresh !== undefined) : undefined
      if (!read.ok || panel === undefined) return false
      const entry = cache.get(`${name}/${panelId}`)
      if (entry !== undefined && entry.pending === null && now() - entry.at >= MIN_RERUN_SECONDS * 1000) entry.at = 0
      // Waits for the run, so the page's next read has the new answer.
      await panelView(record, read.manifest, panel, await readReply(record, panel))
      await cache.get(`${name}/${panelId}`)?.pending
      return true
    },
    async started(name, action, agent) {
      const record = data.installed.find((entry) => entry.name === name)
      const entry = parseStartedAgent({ paneId: agent.paneId, name: agent.name, workspaceId: agent.workspaceId, ...(agent.sessionId === undefined ? {} : { sessionId: agent.sessionId }), at: new Date(now()).toISOString() })
      if (record === undefined || !isExtensionName(action) || entry === null) return
      await save({ ...data, installed: data.installed.map((other) => (other.name === name ? { ...other, started: { ...other.started, [action]: entry } } : other)) })
    },
    async setSettings(name, values) {
      const record = data.installed.find((entry) => entry.name === name)
      if (record === undefined) return { ok: false, error: "not_found", message: "Not found. It may have been removed." }
      const read = await readExtension(record.folder)
      if (!read.ok || read.hash !== record.hash) return { ok: false, error: "changed", message: "Its extension.json changed. Check it again first." }
      const checked = checkSettings(read.manifest, values)
      if (!checked.ok) return { ok: false, error: "bad_settings", message: checked.message }
      forget(name)
      await save({ ...data, installed: data.installed.map((entry) => (entry.name === name ? { ...entry, settings: checked.values } : entry)) })
      return { ok: true }
    },
    async runAction(name, actionId, input, agent) {
      if (!data.enabled) return { ok: false, error: "not_found", message: "Extensions (beta) is off." }
      const found = await ready(name)
      if (found === null || !found.record.on) return { ok: false, error: "not_found", message: `${name} is not installed, is off, or changed since you confirmed it.` }
      const { record, manifest } = found
      const action = manifest.actions.find((entry) => entry.id === actionId)
      if (action === undefined) return { ok: false, error: "not_found", message: `${name} has no action named ${actionId}.` }
      const stops = running.get(name) ?? new Set<AbortController>()
      if (stops.size >= MAX_RUNNING_ACTIONS) return { ok: false, error: "busy", message: `${name} is still preparing ${stops.size} others. Try again in a moment.` }
      const stop = new AbortController()
      stops.add(stop)
      running.set(name, stops)
      try {
        const result = await runDeclared(record, manifest, action.command, { action: action.id, agent, input }, action.timeoutSeconds, stop.signal)
        if (!result.ok) return result
        const roots = manifest.settings.filter((setting) => setting.type === "folder").flatMap((setting) => record.settings[setting.id] ?? [])
        return { ok: true, value: result.value, roots, dataFolder: dataFolder(name) }
      } catch {
        return panelFailure("failed")
      } finally {
        stops.delete(stop)
        if (stops.size === 0) running.delete(name)
      }
    },
    async runSetup(name, confirmed) {
      if (!data.enabled) return { ok: false, error: "not_found", message: "Extensions (beta) is off." }
      const found = await ready(name)
      if (found === null || !found.record.on) return { ok: false, error: "not_found", message: `${name} is not installed, is off, or changed since you confirmed it.` }
      const { record, manifest } = found
      if (manifest.setup === null) return { ok: false, error: "not_found", message: `${name} has no setup.` }
      if (setups.has(name)) return { ok: false, error: "busy", message: `${name} is already setting up.` }
      const stop = new AbortController()
      setups.set(name, stop)
      let answer: SetupResult
      try {
        const input = { setup: { confirmed: [...confirmed] }, ...(deps.workspace === undefined ? {} : { workspace: deps.workspace }) }
        const result = await runDeclared(record, manifest, manifest.setup.command, input, manifest.setup.timeoutSeconds, stop.signal)
        answer = result.ok ? parseSetupAnswer(result.value) : panelFailure(result.error, result.message)
      } catch {
        answer = panelFailure("failed")
      } finally {
        setups.delete(name)
      }
      if (!answer.ok || answer.state === "confirm") return answer
      // Its panels ask again, now set up.
      for (const [key, entry] of cache) if (key.startsWith(`${name}/`) && entry.pending === null) cache.delete(key)
      if (Object.keys(answer.settings).length === 0) return answer
      // Saved only if it is still the extension that ran; the values merge into the owner's others.
      const current = data.installed.find((entry) => entry.name === name)
      if (current === undefined || current.hash !== record.hash || !current.on) return { ok: false, error: "not_found", message: `${name} was turned off or changed while setting up.` }
      const checked = checkSettings(manifest, answer.settings)
      if (!checked.ok) return { ok: false, error: "bad_settings", message: `Setup answered a bad setting. ${checked.message}` }
      // Setup only fills empty settings; a value the owner set (a folder root above all) is never changed behind their back.
      const filled = Object.fromEntries(Object.entries(checked.values).filter(([id]) => (current.settings[id] ?? "").trim() === ""))
      forget(name)
      await save({ ...data, installed: data.installed.map((entry) => (entry.name === name ? { ...entry, settings: { ...entry.settings, ...filled } } : entry)) })
      return { ...answer, settings: filled }
    },
  }
}
