import { isRecord } from "./guards.js"
import {
  isGroupExtras,
  isItemExtras,
  isPanelExtras,
  isChip,
  MAX_CHIPS,
  parseChip,
  parseGroupExtras,
  parseItemExtras,
  parsePanelExtras,
  type GroupExtras,
  type ItemExtras,
  type PanelChip,
  type PanelExtras,
} from "./panelFields.js"
import { httpsLink, plainLine } from "./panelText.js"

// Extensions (beta): the extension.json shape, the panel and action JSON contracts and the views the page gets. Agent-neutral.

export const EXTENSION_API = 1
export const PANEL_ERRORS = ["sign_in", "setup", "failed"] as const
export type PanelError = (typeof PANEL_ERRORS)[number]
export const SETTING_TYPES = ["folder", "text"] as const
export type SettingType = (typeof SETTING_TYPES)[number]

export const MIN_REFRESH_SECONDS = 60
export const DEFAULT_TIMEOUT_SECONDS = 30
export const MAX_TIMEOUT_SECONDS = 180
// Setup may install things and wait for a sign-in in the browser.
export const MAX_SETUP_TIMEOUT_SECONDS = 600
export const MAX_PANEL_ITEMS = 50
export const MAX_ACTION_INPUT_BYTES = 2048
export const MAX_SETTING_LENGTH = 1024
const MAX_LINES = 3
const MAX_LINE = 200
const MAX_GROUPS = 6
const MAX_GROUP_TITLE = 60
const MAX_ITEM_ACTIONS = 4
const MAX_PANEL_ACTIONS = 2
const MAX_ACTION_LABEL = 30
const MAX_TITLE = 200
const MAX_MESSAGE = 200
const MAX_COMMANDS = 20
const MAX_ARGS = 64
const MAX_ARG_LENGTH = 1000
const MAX_PANELS = 10
const MAX_ACTIONS = 10
const MAX_SETTINGS = 10
const MAX_SETTING_LABEL = 80
const MAX_PROGRAMS = 20
// Contribution points later steps add; listed on the confirm screen as not used yet.
const LATER_POINTS = ["slash", "jobs"] as const

export interface ManifestPanel {
  id: string
  title: string
  command: string
  refreshSeconds: number
  timeoutSeconds: number
  // One of its own actions: the panel gets the last full reply of the agent that action last started.
  reads?: string
  // Label of a button in the panel's head that runs the panel again now ("Recompute").
  refresh?: string
}

// "Prepare a folder, then start an agent there": the command answers the folder, space, prompt and start options.
export interface ManifestAction {
  id: string
  label: string
  command: string
  timeoutSeconds: number
}

// Set by the owner on the Extensions page and sent to every command. Folder settings are also where an action's folder may be.
export interface ManifestSetting {
  id: string
  label: string
  type: SettingType
}

// "Set up": a command the owner clicks. It may ask to confirm steps first, and may answer settings values and a message.
export interface ManifestSetup {
  label: string
  command: string
  timeoutSeconds: number
}

export interface Manifest {
  name: string
  version: string
  description: string
  programs: string[]
  commands: Record<string, string[]>
  panels: ManifestPanel[]
  actions: ManifestAction[]
  settings: ManifestSetting[]
  setup: ManifestSetup | null
  // Contribution points it declares that this version does not run.
  unused: string[]
}

// A button on an item: runs one of the extension's declared actions with this input.
export interface ItemAction {
  action: string
  label: string
  input: Record<string, unknown>
  // Drawn filled: there is something to do.
  primary?: true
}

export type PanelItem = {
  title: string
  // https only; null when missing or not https.
  link: string | null
  chips: PanelChip[]
  // Plain lines under the title.
  lines: string[]
  // One of the answer's group ids; null shows it before any group.
  group: string | null
  actions: ItemAction[]
} & ItemExtras

// A heading items are shown under, and what it says when none are.
export type PanelGroup = {
  id: string
  title: string
  empty: string
} & GroupExtras

// actions: buttons in the panel's head.
export type PanelView = ({ ok: true; note: string | null; groups: PanelGroup[]; items: PanelItem[]; actions?: ItemAction[] } & PanelExtras) | { ok: false; error: PanelError; message: string }

export interface PanelEntry {
  extension: string
  id: string
  title: string
  view: PanelView
  // The extension's setup label, offered when the panel says setup or sign-in is needed; null when it has none.
  setup: string | null
  // The agent whose reply the panel read, for "Open chat"; only for a panel that reads one.
  chat?: string
  // When that reply was written (ISO), for "from this morning's brief"; only for a panel that reads one.
  at?: string
  // Label of its "run again now" button, when the panel declares one.
  refresh?: string
}

export interface PanelsView {
  enabled: boolean
  panels: PanelEntry[]
}

// "missing": a needed program is not on PATH; "refused": only a Windows .cmd/.bat Got6 will not run.
export type ProgramCheck = { name: string; state: "found" | "missing" | "refused" }

// What the confirm screen and the list show.
export interface ExtensionSummary {
  name: string
  version: string
  description: string
  folder: string
  commands: { id: string; argv: string[] }[]
  panels: { id: string; title: string; command: string; refreshSeconds: number; reads?: string }[]
  actions: ManifestAction[]
  settings: ManifestSetting[]
  setup: ManifestSetup | null
  // The start options Got6 lets an action pass, per agent kind.
  startOptions: { kind: string; text: string }[]
  programs: ProgramCheck[]
  unused: string[]
}

// "changed": its extension.json is not what was confirmed; "missing": the folder or file is gone.
export type ExtensionState = "ready" | "changed" | "missing" | "invalid"

export interface InstalledExtension {
  name: string
  folder: string
  on: boolean
  state: ExtensionState
  // Null when the extension.json cannot be read or no longer parses.
  summary: ExtensionSummary | null
  // The owner's setting values, by setting id.
  values: Record<string, string>
}

// One that ships with Got6: a single on/off switch.
export interface BuiltInExtension {
  name: string
  description: string
  version: string
  on: boolean
  // Programs it needs that were not found.
  missing: string[]
}

export interface ExtensionsView {
  enabled: boolean
  extensions: InstalledExtension[]
  builtIn: BuiltInExtension[]
}

const NAME = /^[a-z][a-z0-9-]{0,31}$/
const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

export const isExtensionName = (value: unknown): value is string => typeof value === "string" && NAME.test(value)

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

// A file inside the extension folder: relative, with a slash, no "..", no Windows script.
function isFileCommand(first: string): boolean {
  return first.includes("/") || first.includes("\\")
}

function checkProgram(first: string, programs: readonly string[]): string | null {
  if (first === "node") return null
  if (/\.(cmd|bat)$/i.test(first)) return `"${first}": Windows .cmd and .bat files are not run.`
  if (isFileCommand(first)) {
    const parts = first.split(/[\\/]/)
    if (first.startsWith("/") || first.startsWith("\\") || /^[A-Za-z]:/.test(first) || parts.includes("..")) return `"${first}": a file must be inside the extension folder.`
    return null
  }
  if (!PROGRAM.test(first)) return `"${first}" is not a program name.`
  return programs.includes(first) ? null : `"${first}" must be listed in needs.programs.`
}

function parseCommands(value: unknown, programs: readonly string[]): Parsed<Record<string, string[]>> {
  if (!isRecord(value)) return fail("commands must be an object.")
  const entries = Object.entries(value)
  if (entries.length > MAX_COMMANDS) return fail(`At most ${MAX_COMMANDS} commands.`)
  const commands: Record<string, string[]> = {}
  for (const [id, argv] of entries) {
    if (!NAME.test(id)) return fail(`"${id}" is not a command id.`)
    if (!Array.isArray(argv) || argv.length === 0 || argv.length > MAX_ARGS) return fail(`Command "${id}" must be a list of 1 to ${MAX_ARGS} arguments.`)
    if (!argv.every((arg) => typeof arg === "string" && arg.length <= MAX_ARG_LENGTH && !arg.includes("\0"))) return fail(`Command "${id}" has an argument that is not plain text.`)
    const problem = checkProgram(argv[0] as string, programs)
    if (problem !== null) return fail(`Command "${id}": ${problem}`)
    commands[id] = argv as string[]
  }
  return { ok: true, value: commands }
}

const seconds = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback)
const timeoutOf = (value: unknown): number => Math.min(MAX_TIMEOUT_SECONDS, Math.max(1, seconds(value, DEFAULT_TIMEOUT_SECONDS)))
const namesCommand = (value: unknown, commands: Record<string, string[]>): value is string => typeof value === "string" && NAME.test(value) && Object.hasOwn(commands, value)

function parsePanels(value: unknown, commands: Record<string, string[]>, actions: readonly ManifestAction[]): Parsed<ManifestPanel[]> {
  if (value === undefined) return { ok: true, value: [] }
  if (!Array.isArray(value) || value.length > MAX_PANELS) return fail(`contributes.panels must be a list of at most ${MAX_PANELS}.`)
  const panels: ManifestPanel[] = []
  for (const panel of value) {
    if (!isRecord(panel) || !NAME.test(String(panel.id)) || panels.some((other) => other.id === panel.id)) return fail("Each panel needs its own id.")
    const title = typeof panel.title === "string" ? panel.title.trim() : ""
    if (title === "" || title.length > 60) return fail(`Panel "${panel.id}" needs a title of up to 60 characters.`)
    if (!namesCommand(panel.command, commands)) return fail(`Panel "${panel.id}" names a command that is not declared.`)
    const { reads } = panel
    if (reads !== undefined && !actions.some((action) => action.id === reads)) return fail(`Panel "${panel.id}" reads an action that is not declared.`)
    const refreshSeconds = Math.max(MIN_REFRESH_SECONDS, seconds(panel.refreshSeconds, MIN_REFRESH_SECONDS))
    const refresh = typeof panel.refresh === "string" ? plainLine(panel.refresh, MAX_ACTION_LABEL) : ""
    panels.push({
      id: panel.id as string,
      title,
      command: panel.command,
      refreshSeconds,
      timeoutSeconds: timeoutOf(panel.timeoutSeconds),
      ...(typeof reads === "string" ? { reads } : {}),
      ...(refresh === "" ? {} : { refresh }),
    })
  }
  return { ok: true, value: panels }
}

function parseActions(value: unknown, commands: Record<string, string[]>): Parsed<ManifestAction[]> {
  if (value === undefined) return { ok: true, value: [] }
  if (!Array.isArray(value) || value.length > MAX_ACTIONS) return fail(`contributes.actions must be a list of at most ${MAX_ACTIONS}.`)
  const actions: ManifestAction[] = []
  for (const action of value) {
    if (!isRecord(action) || !NAME.test(String(action.id)) || actions.some((other) => other.id === action.id)) return fail("Each action needs its own id.")
    const label = typeof action.label === "string" ? action.label.trim() : ""
    if (label === "" || label.length > MAX_ACTION_LABEL) return fail(`Action "${action.id}" needs a label of up to ${MAX_ACTION_LABEL} characters.`)
    if (!namesCommand(action.command, commands)) return fail(`Action "${action.id}" names a command that is not declared.`)
    actions.push({ id: action.id as string, label, command: action.command, timeoutSeconds: timeoutOf(action.timeoutSeconds) })
  }
  return { ok: true, value: actions }
}

const isSettingType = (value: unknown): value is SettingType => typeof value === "string" && (SETTING_TYPES as readonly string[]).includes(value)

function parseSettings(value: unknown): Parsed<ManifestSetting[]> {
  if (value === undefined) return { ok: true, value: [] }
  if (!Array.isArray(value) || value.length > MAX_SETTINGS) return fail(`contributes.settings must be a list of at most ${MAX_SETTINGS}.`)
  const settings: ManifestSetting[] = []
  for (const setting of value) {
    if (!isRecord(setting) || !NAME.test(String(setting.id)) || settings.some((other) => other.id === setting.id)) return fail("Each setting needs its own id.")
    const label = typeof setting.label === "string" ? setting.label.trim() : ""
    if (label === "" || label.length > MAX_SETTING_LABEL) return fail(`Setting "${setting.id}" needs a label of up to ${MAX_SETTING_LABEL} characters.`)
    if (!isSettingType(setting.type)) return fail(`Setting "${setting.id}" must be of type ${SETTING_TYPES.join(" or ")}.`)
    settings.push({ id: setting.id as string, label, type: setting.type })
  }
  return { ok: true, value: settings }
}

function parseSetup(value: unknown, commands: Record<string, string[]>): Parsed<ManifestSetup | null> {
  if (value === undefined) return { ok: true, value: null }
  if (!isRecord(value) || !namesCommand(value.command, commands)) return fail("contributes.setup must name a declared command.")
  const label = value.label === undefined ? "Set up" : typeof value.label === "string" ? value.label.trim() : ""
  if (label === "" || label.length > MAX_ACTION_LABEL) return fail(`contributes.setup needs a label of up to ${MAX_ACTION_LABEL} characters.`)
  const timeoutSeconds = Math.min(MAX_SETUP_TIMEOUT_SECONDS, Math.max(1, seconds(value.timeoutSeconds, DEFAULT_TIMEOUT_SECONDS)))
  return { ok: true, value: { label, command: value.command, timeoutSeconds } }
}

// extension.json; the error is one short line for the confirm screen.
export function parseManifest(value: unknown): Parsed<Manifest> {
  if (!isRecord(value)) return fail("extension.json is not a JSON object.")
  if (value.api !== EXTENSION_API) return fail(`extension.json must say "api": ${EXTENSION_API}.`)
  const { name, version, description } = value
  if (!isExtensionName(name)) return fail("name must be lower case letters, digits and dashes, up to 32.")
  if (typeof version !== "string" || version.trim() === "" || version.length > 40) return fail("version is missing.")
  if (description !== undefined && (typeof description !== "string" || description.length > 300)) return fail("description must be text of up to 300 characters.")
  const needs = isRecord(value.needs) ? value.needs : {}
  const programs = needs.programs ?? []
  if (!Array.isArray(programs) || programs.length > MAX_PROGRAMS || !programs.every((program) => typeof program === "string" && PROGRAM.test(program) && !/\.(cmd|bat)$/i.test(program))) return fail("needs.programs must be a list of program names.")
  const commands = parseCommands(value.commands ?? {}, programs as string[])
  if (!commands.ok) return commands
  const contributes = isRecord(value.contributes) ? value.contributes : {}
  const actions = parseActions(contributes.actions, commands.value)
  if (!actions.ok) return actions
  const panels = parsePanels(contributes.panels, commands.value, actions.value)
  if (!panels.ok) return panels
  const settings = parseSettings(contributes.settings)
  if (!settings.ok) return settings
  const setup = parseSetup(contributes.setup, commands.value)
  if (!setup.ok) return setup
  const unused = LATER_POINTS.filter((point) => Array.isArray(contributes[point]) && (contributes[point] as unknown[]).length > 0)
  const text = typeof description === "string" ? description.trim() : ""
  return { ok: true, value: { name, version: version.trim(), description: text, programs: programs as string[], commands: commands.value, panels: panels.value, actions: actions.value, settings: settings.value, setup: setup.value, unused } }
}

// A plain JSON object of at most 2 KB, passed back to the extension's action command as is.
export function isActionInput(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length <= MAX_ACTION_INPUT_BYTES
  } catch {
    return false
  }
}

type DeclaredAction = Pick<ManifestAction, "id" | "label">

// Only actions the extension declared; the label defaults to the declared one.
function parseItemAction(value: unknown, declared: readonly DeclaredAction[]): ItemAction | null {
  if (!isRecord(value) || typeof value.action !== "string") return null
  const action = declared.find((entry) => entry.id === value.action)
  const input = value.input ?? {}
  if (action === undefined || !isActionInput(input)) return null
  const label = typeof value.label === "string" ? plainLine(value.label, MAX_ACTION_LABEL) : ""
  return { action: action.id, label: label === "" ? action.label : label, input, ...(value.primary === true ? { primary: true } : {}) }
}

function parseButtons(value: unknown, declared: readonly DeclaredAction[], max: number): ItemAction[] {
  return (Array.isArray(value) ? value.slice(0, max * 2) : [])
    .map((action) => parseItemAction(action, declared))
    .filter((action): action is ItemAction => action !== null)
    .slice(0, max)
}

function plainLines(value: unknown): string[] {
  const lines = Array.isArray(value) ? value.slice(0, MAX_LINES * 2) : []
  return lines
    .map((line) => (typeof line === "string" ? plainLine(line, MAX_LINE) : ""))
    .filter((line) => line !== "")
    .slice(0, MAX_LINES)
}

function parseItem(value: unknown, groups: readonly PanelGroup[], declared: readonly DeclaredAction[]): PanelItem | null {
  if (!isRecord(value) || typeof value.title !== "string") return null
  const title = plainLine(value.title, MAX_TITLE)
  if (title === "") return null
  const chips = (Array.isArray(value.chips) ? value.chips : []).map(parseChip).filter((chip): chip is PanelChip => chip !== null).slice(0, MAX_CHIPS)
  const group = typeof value.group === "string" && groups.some((entry) => entry.id === value.group) ? value.group : null
  const actions = parseButtons(value.actions, declared, MAX_ITEM_ACTIONS)
  return { title, link: httpsLink(value.link), chips, lines: plainLines(value.lines), group, actions, ...parseItemExtras(value) }
}

function parseGroups(value: unknown): PanelGroup[] {
  const groups: PanelGroup[] = []
  for (const group of Array.isArray(value) ? value.slice(0, MAX_GROUPS * 2) : []) {
    if (!isRecord(group) || !NAME.test(String(group.id)) || typeof group.title !== "string" || groups.some((other) => other.id === group.id)) continue
    const title = plainLine(group.title, MAX_GROUP_TITLE)
    if (title !== "") groups.push({ id: group.id as string, title, empty: typeof group.empty === "string" ? plainLine(group.empty, MAX_LINE) : "", ...parseGroupExtras(group) })
  }
  return groups.slice(0, MAX_GROUPS)
}

const DEFAULT_MESSAGES: Record<PanelError, string> = { sign_in: "Sign in needed.", setup: "Setup needed.", failed: "It did not work." }

export const isPanelError = (value: unknown): value is PanelError => typeof value === "string" && (PANEL_ERRORS as readonly string[]).includes(value)

export function panelFailure(error: PanelError, message?: unknown): { ok: false; error: PanelError; message: string } {
  const text = typeof message === "string" ? plainLine(message, MAX_MESSAGE) : ""
  return { ok: false, error, message: text === "" ? DEFAULT_MESSAGES[error] : text }
}

// A command's JSON answer, as an error ({ error, message }) or panel items ({ api: 1, items, groups?, note?, actions? } and the
// optional fields in panelFields.ts). Bad items are left out, and so are item actions the extension did not declare.
export function parsePanelAnswer(value: unknown, declared: readonly DeclaredAction[] = []): PanelView {
  if (!isRecord(value)) return panelFailure("failed", "The panel did not answer a JSON object.")
  if (value.error !== undefined) return panelFailure(isPanelError(value.error) ? value.error : "failed", value.message)
  if (value.api !== EXTENSION_API) return panelFailure("failed", `The panel answered an unknown version (expected "api": ${EXTENSION_API}).`)
  if (!Array.isArray(value.items)) return panelFailure("failed", "The panel answered no items.")
  const groups = parseGroups(value.groups)
  const items = value.items
    .slice(0, MAX_PANEL_ITEMS * 2)
    .map((item) => parseItem(item, groups, declared))
    .filter((item): item is PanelItem => item !== null)
    .slice(0, MAX_PANEL_ITEMS)
  const note = typeof value.note === "string" ? plainLine(value.note, MAX_LINE) : ""
  const actions = parseButtons(value.actions, declared, MAX_PANEL_ACTIONS)
  const extras = parsePanelExtras(value, groups.map((group) => group.id))
  return { ok: true, note: note === "" ? null : note, groups, items, ...(actions.length > 0 ? { actions } : {}), ...extras }
}

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === "string")

const isItemActions = (value: unknown): boolean => Array.isArray(value) && value.every((action) => isRecord(action) && typeof action.action === "string" && typeof action.label === "string" && isRecord(action.input))

function isPanelItem(item: unknown): item is PanelItem {
  return (
    isRecord(item) &&
    typeof item.title === "string" &&
    (item.link === null || typeof item.link === "string") &&
    Array.isArray(item.chips) &&
    item.chips.every(isChip) &&
    isStringList(item.lines) &&
    (item.group === null || typeof item.group === "string") &&
    isItemActions(item.actions) &&
    isItemExtras(item)
  )
}

function isPanelView(value: unknown): value is PanelView {
  if (!isRecord(value)) return false
  if (value.ok === false) return isPanelError(value.error) && typeof value.message === "string"
  return (
    value.ok === true &&
    (value.note === null || typeof value.note === "string") &&
    Array.isArray(value.groups) &&
    value.groups.every((group) => isRecord(group) && typeof group.id === "string" && typeof group.title === "string" && typeof group.empty === "string" && isGroupExtras(group)) &&
    Array.isArray(value.items) &&
    value.items.every(isPanelItem) &&
    (value.actions === undefined || isItemActions(value.actions)) &&
    isPanelExtras(value)
  )
}

export function isPanelsView(value: unknown): value is PanelsView {
  return isRecord(value) && typeof value.enabled === "boolean" && Array.isArray(value.panels) && value.panels.every((panel) => isRecord(panel) && typeof panel.extension === "string" && typeof panel.id === "string" && typeof panel.title === "string" && isPanelView(panel.view) && (panel.setup === null || typeof panel.setup === "string") && (panel.chat === undefined || typeof panel.chat === "string") && (panel.refresh === undefined || typeof panel.refresh === "string"))
}

// What the page gets back from an action: a folder ready to become a space, granted for a short while. Nothing has started yet.
export type ActionError = PanelError | "refused" | "outside_roots" | "busy" | "not_found"
// kind: the agent kind the prompt is for (a skill's command); null when any kind may start.
export type ActionAnswer = { ok: true; grant: string; folder: string; space: string; prompt: string; notes: string[]; kind: string | null } | { ok: false; error: ActionError; message: string }

const ACTION_ERRORS: readonly string[] = [...PANEL_ERRORS, "refused", "outside_roots", "busy", "not_found"]

export function isActionAnswer(value: unknown): value is ActionAnswer {
  if (!isRecord(value)) return false
  if (value.ok === false) return ACTION_ERRORS.includes(value.error as string) && typeof value.message === "string"
  return value.ok === true && typeof value.grant === "string" && typeof value.folder === "string" && typeof value.space === "string" && typeof value.prompt === "string" && isStringList(value.notes) && (value.kind === null || typeof value.kind === "string")
}

// Setup: "confirm" lists the steps the extension says it will run, and nothing ran; the page asks the owner, then runs
// setup again with that id in `confirmed`. "done" carries the settings values Got6 saved and a message.
export type SetupError = PanelError | "busy" | "not_found" | "bad_settings"
export type SetupResult = { ok: true; state: "confirm"; id: string; title: string; steps: string[] } | { ok: true; state: "done"; message: string; settings: Record<string, string> } | { ok: false; error: SetupError; message: string }

const MAX_SETUP_STEPS = 10
const MAX_SETUP_STEP = 400
export const MAX_CONFIRMED = 5

// A setup command's answer: an error, a confirm request, or done with settings values (still to be checked like the form).
export function parseSetupAnswer(value: unknown): SetupResult {
  if (!isRecord(value)) return panelFailure("failed", "Setup did not answer a JSON object.")
  if (value.error !== undefined) return panelFailure(isPanelError(value.error) ? value.error : "failed", value.message)
  if (value.api !== EXTENSION_API) return panelFailure("failed", `Setup answered an unknown version (expected "api": ${EXTENSION_API}).`)
  if (value.confirm !== undefined) {
    const confirm = value.confirm
    if (!isRecord(confirm) || !NAME.test(String(confirm.id))) return panelFailure("failed", "Setup asked to confirm without an id.")
    const title = typeof confirm.title === "string" ? plainLine(confirm.title, MAX_TITLE) : ""
    const steps = (Array.isArray(confirm.steps) ? confirm.steps : []).map((step) => (typeof step === "string" ? plainLine(step, MAX_SETUP_STEP) : "")).filter((step) => step !== "")
    if (title === "" || steps.length === 0 || steps.length > MAX_SETUP_STEPS) return panelFailure("failed", `Setup must say what it will run, in 1 to ${MAX_SETUP_STEPS} steps.`)
    return { ok: true, state: "confirm", id: confirm.id as string, title, steps }
  }
  const settings: Record<string, string> = {}
  if (value.settings !== undefined) {
    if (!isRecord(value.settings)) return panelFailure("failed", "Setup answered settings that are not an object.")
    for (const [id, text] of Object.entries(value.settings)) {
      if (typeof text !== "string") return panelFailure("failed", `Setup answered a setting ${id} that is not text.`)
      settings[id] = text
    }
  }
  const message = typeof value.message === "string" ? plainLine(value.message, MAX_MESSAGE) : ""
  return { ok: true, state: "done", message: message === "" ? "Set up." : message, settings }
}

const SETUP_ERRORS: readonly string[] = [...PANEL_ERRORS, "busy", "not_found", "bad_settings"]

export function isSetupResult(value: unknown): value is SetupResult {
  if (!isRecord(value)) return false
  if (value.ok === false) return SETUP_ERRORS.includes(value.error as string) && typeof value.message === "string"
  if (value.ok !== true) return false
  if (value.state === "confirm") return typeof value.id === "string" && typeof value.title === "string" && isStringList(value.steps)
  return value.state === "done" && typeof value.message === "string" && isRecord(value.settings) && Object.values(value.settings).every((text) => typeof text === "string")
}
