import os from "node:os"
import path from "node:path"
import { SUPPORTED_AGENT_TYPES, type EffortOption, type KindFacts, type KindFeature, type ModelOption, type TranscriptItem } from "../../shared/types.js"
import { SOURCE_LABELS, type ConnectionsFacts } from "../../shared/connections.js"
import { CLAUDE_PLAN_USAGE } from "./claude/claudePlanUsage.js"
import type { PlanAccount, PlanUsageSource } from "./planUsage.js"
import { accountOwnerLabel, type AccountStatus } from "../../shared/accounts.js"
import { COMMAND_NAME, type AgentCommand, type Got6Action } from "../../shared/agentCommand.js"
import type { ContextMeter, ContextReading } from "../../shared/contextMeter.js"
import { claudeConfigDir, claudeGot6Command, createClaudeCommands } from "./claude/claudeCommands.js"
import { claudeFolder } from "./claude/claudeFolderSource.js"
import { AGY_EFFORTS, AGY_HEADLESS, agyAddDirArgs } from "./antigravity/antigravityHeadless.js"
import { agyLaunch } from "./antigravity/antigravityProgram.js"
import { AGY_INSTALL } from "./antigravity/antigravityInstall.js"
import { CLAUDE_INSTALL } from "./claude/claudeInstall.js"
import { claudeAvailable } from "./claude/claudeLaunch.js"
import { CODEX_INSTALL } from "./codex/codexInstall.js"
import type { InstallSpec } from "../shell/installTypes.js"
import type { CheckId } from "../../shared/firstRun.js"
import type { Runnable, ToolAnswer } from "../../shared/toolAnswer.js"
import { describeGrok } from "./grok/grokSetup.js"
import { CLAUDE_HEADLESS, CLAUDE_WORKTREE_TOOL, claudeAddDirArgs, claudeConnectorsOffNote, claudeLeadConnectorsNote, isClaudeSessionId } from "./claude/claudeHeadless.js"
import { CODEX_LEAD_CONNECTORS_NOTE } from "./codex/codexLead.js"
import { BRANCH_TYPES } from "../../shared/branchName.js"
import type { HeadlessAgent } from "./headless.js"
import { findSkill, listSkillFiles, parseSkillMeta, type InstalledSkill } from "./skillFinder.js"
import { readHead } from "./agentCommands.js"
import { claudeSessionExists } from "./claude/resumeSession.js"
import { copyClaudeSessions, readLastAssistantText, readTranscript } from "./claude/transcript.js"
import { claudeRecentFolders } from "./claude/recentFolders.js"
import { codexRecentFolders } from "./codex/recentFolders.js"
import type { SeenFolder } from "../../shared/foundProjects.js"
import { codexBranch, codexBranchPrefix, codexWorktreeFolder } from "./codex/codexRoots.js"
import { codexAskWorktreeText, codexWorktreeToolText } from "./codex/codexFolderText.js"
import { CODEX_HEADLESS, codexConfig, codexDirArgs, codexIntegrationArgs, codexLaunch } from "./codex/codexAppServer.js"
import { codexSessionReader, codexTranscriptRef } from "./codex/codexSessions.js"
import { codexGot6Command, codexIsRawCommand, codexListSkills, codexSkillCommand, listCodexCommands } from "./codex/codexCommands.js"
import { CODEX_PLAN_USAGE } from "./codex/codexPlanUsage.js"
import { KIMI_HEADLESS, kimiIntegrationArgs, kimiLaunch } from "./kimi/kimiAcp.js"
import { GROK_HEADLESS, grokLaunch } from "./grok/grokAcp.js"
import type { BuiltInId } from "../../shared/presets.js"
import type { Role } from "../../shared/roleModels.js"
import { createModelList, type ModelList } from "./modelList.js"
import { claudeFamilyOf, loadClaudeModelIds, newestPerFamily } from "./claude/claudeModels.js"
import { artifactsOffNow, artifactsSeen } from "./artifactsSeen.js"
// The picker's provider places, for engine/placeRoutes.ts.
export { checkModelId, defaultLabel, PROVIDER_PLACE, providerHidden, type ProviderType } from "./claude/claudeProviders.js"

export interface AgentModels {
  options: readonly ModelOption[]
  // Extra agent arguments at start and at each resume.
  startArgs: (id: string) => string[]
  // The label for a model id the agent reports, when the adapter recognises it.
  labelFor: (reportedId: string) => string | null
  // The full name to show (family, version and any variant); labelFor is what a chosen option's label is compared with.
  displayFor?: (reportedId: string) => string | null
  // Short names saved agents may hold ("opus"), each mapped to the id of the option it stands for.
  aliases?: Readonly<Record<string, string>>
  // A full id the list does not have (an older model a saved agent pinned), kept as it is; null when it is not one of the
  // kind's ids. The agent itself decides whether it still takes it.
  pinned?: (id: string) => ModelOption | null
  // A live list, when the kind has one: started once at server start.
  list?: ModelList
}

export interface AgentEfforts {
  options: readonly EffortOption[]
  // Extra agent arguments at start and at each resume, like a model's.
  startArgs: (id: string) => string[]
}

export interface AgentAdapter {
  // What kind of agent this is, one short word as the owner reads it; also names whose usage limits it reports.
  label: string
  readLastText(path: string): Promise<string | null>
  readTranscript(path: string): Promise<TranscriptItem[]>
  // What a stored reply keeps as its transcript path for a session, when the agent's history is found by session id
  // rather than a path; absent or empty means no history link.
  // accountId: the added account the session ran on (none: the usual login), so its history is read from that account's own folder.
  transcriptRef?: (sessionId: string, accountId?: string) => string
  worktreeArgs?: (name: string) => string[]
  // The new branch the agent creates for its worktree; required with worktreeArgs for Got6 to offer cleanup.
  worktreeBranch?: (name: string) => string
  // Every branch of this agent's worktrees in a plain space folder starts with this (Codex: its own branch folder).
  branchPrefix?: (name: string) => string
  // Where the agent puts that worktree in the repo's main checkout; Got6 makes it there itself when it must set it up first.
  worktreeFolder?: (repoTop: string, name: string) => string
  // True when the agent cannot make its own worktree: Got6 makes it (worktreeBranch in worktreeFolder) before the start and
  // starts the agent in it; worktreeArgs then add nothing. If Got6 cannot make it, the agent does not start.
  got6MakesWorktree?: boolean
  // The file in the repo's top folder listing ignored files the agent copies into each worktree it makes (gitignore syntax).
  worktreeIncludeFile?: string
  // Start arguments giving the agent access to other folders: its worktrees in the space's extra repos.
  dirArgs?: (folders: readonly string[]) => string[]
  // For an agent that starts in the main checkout: how it makes its worktree (same branch and folder as worktreeArgs), and how it gets back in.
  // Absent means it always starts in a worktree.
  enterWorktreeText?: (name: string) => string
  returnToWorktreeText?: (folder: string) => string
  // For an agent in a plain space folder (Spaces as folders): how it asks Got6 for a worktree, in its first message and when
  // the guard stops an edit in a repo's main checkout. Absent means it gets no repos there.
  worktreeToolText?: () => string
  askWorktreeText?: (repo: string) => string
  // The agent's own sandbox keeps it out of a repo's main checkout there, in place of guard hooks (Codex).
  guardedBySandbox?: boolean
  // Its models; startArgs also apply a switched model on the next resume. Absent means no model choice or switch.
  models?: AgentModels
  // Its effort levels, set and switched like the model. Absent means no effort choice.
  efforts?: AgentEfforts
  // The built-in presets' picks on this kind's own login (model ids or aliases, effort ids); the first kind that has them
  // fills the built-ins (server/presets/presetStore.ts). A role left out uses the kind's default.
  presetPicks?: Record<BuiltInId, Partial<Record<Role, { model?: string; effort?: string }>>>
  // Research first's models (ids or aliases), cheapest that reads well first: the first is the default. Absent: the builder's model.
  researchModels?: readonly string[]
  // The message text plus attached images' absolute paths, as the agent reads them; absent means no images.
  withImages?: (text: string, paths: readonly string[]) => string
  // Takes pictures apart from the text instead (the engine gets their paths); the text carries no path.
  imagesApart?: boolean
  // Reads plan usage with the agent's default saved login, read-only.
  planUsage?: PlanUsageSource
  // The agent's own slash commands and skills for an agent working in cwd; read only, never run.
  // engineNames: what the agent itself reported at its last start, or null before it has; Claude lists only those.
  commands?: (cwd: string, engineNames?: readonly string[] | null) => Promise<AgentCommand[]>
  // Text the agent runs as its own command, typed exactly as written with nothing added.
  isRawCommand?: (text: string) => boolean
  // The agent's own command that would change what Got6 tracks (its model, effort, name or session): Got6 does it
  // itself and never sends it. Null sends the text as usual.
  got6Command?: (text: string) => { action: Got6Action; arg: string | null } | null
  // The text that runs an installed skill by name, found read-only; null when it is not installed.
  skillCommand?: (name: string) => Promise<string | null>
  // The installed skills with what their SKILL.md declares and the text that runs each; read only. Absent means none listed.
  listSkills?: () => Promise<InstalledSkill[]>
  // How Got6 runs the agent as a process it owns; absent means it cannot.
  headless?: HeadlessAgent
  // Its run takes a message while in a turn and handles it once, after that turn's work (never while it waits on an
  // Allow / Deny). Absent: messages wait until the turn ends.
  takesMidTurn?: boolean
  // Start arguments an integration asks for (such as an extension action's review limits), checked; null refuses them all.
  // Absent means the agent starts without them.
  integrationArgs?: (args: readonly string[]) => string[] | null
  // The options integrationArgs takes, in one line for the owner; absent means none.
  integrationArgsHelp?: string
  // The context percent as the agent itself shows it; absent means the reported percent as is.
  contextMeter?: (reading: ContextReading) => ContextMeter
  // Whether a new agent of this kind can start on this machine (its program is found); absent means always.
  available?: () => boolean
  // What "Lead uses my connectors" does for this kind's lead, in plain words; viaProvider: on an API provider. Absent: none.
  leadConnectorsNote?: (viaProvider: boolean) => string
  // How its CLI is installed from Setup (its vendor's own command per OS) and where the installer puts it.
  install?: InstallSpec
  // Still in beta: the New agent dialog marks it so.
  beta?: boolean
  // Offered in Setup's "which agents do you use", and how it is checked. label: its name there, when not the usual
  // one; checkId: one of Setup's own checks; describe: its answer from whether its program can start (and the environment, never a login file).
  setup?: { label?: string; checkId?: CheckId; describe?: (found: Runnable, env: NodeJS.ProcessEnv) => ToolAnswer }
  // What Got6 can tell about its connectors (Settings > Connections); absent means it is not listed there.
  connections?: ConnectionsFacts
  // The Got6 features beyond the common ones that reach this kind (Settings page); absent means none.
  honours?: readonly KindFeature[]
  // After Got6 moved a project folder on start: copies the agent's own saved sessions so a resume in the new place
  // finds them. Absent when its sessions do not depend on the folder, or that is not known.
  folderMoved?: (from: string, to: string) => Promise<void>
  // Start with an existing session of the agent (the start route's `resume`): validId is the id's shape; exists reads the
  // agent's own saved sessions in the account's login folder (null: the usual login's own, also when an added account is the default), read-only. Absent means the kind cannot be started on a session.
  resumeSession?: { validId: (id: string) => boolean; exists: (id: string, accountFolder: string | null) => Promise<boolean> }
  // Setup's "Your projects": folders the agent's own history says it worked in since then, read-only. Only folder
  // paths and dates; never chat text. Absent means none are found for this kind.
  recentFolders?: (since: number) => Promise<SeenFolder[]>
}

// used_percentage is Claude's own number (input tokens of the last reply against the full window, per
// https://code.claude.com/docs/en/statusline). The compaction point is the run's known one (CLAUDE_CODE_AUTO_COMPACT_WINDOW
// or Got6's --autocompact, less the margin), capped at the window; otherwise none is shown. Claude's own default is not
// guessed: since Claude Code 2.1.334 (changelog, 2026-12-01) it moved from about 967K to near 400K on most 1M models,
// rolling out in stages (https://code.claude.com/docs/en/model-config), and settings and /autocompact are not visible here.
export function claudeContextMeter(reading: ContextReading): ContextMeter {
  const { size, usedPercentage, compactWindow: compactAt } = reading
  const compactAtPercent = size === null || compactAt === null || compactAt >= size ? null : (compactAt / size) * 100
  return { percent: usedPercentage, compactAtPercent }
}

// One line starting with "/name", as Claude Code reads a slash command.
export function claudeIsRawCommand(text: string): boolean {
  return /^\/[A-Za-z0-9][A-Za-z0-9_.:-]*(?:[ \t][^\r\n]*)?$/.test(text.trim())
}

// User skills and installed plugins (their cache; a marketplace copy alone is not installed). The settings file is never read.
// A plugin's skill runs as /plugin:skill; the cache holds <marketplace>/<plugin>/<version>/skills/<skill>.
// folder: the Claude folder to read, now; default ~/.claude.
export function claudeSkillCommand(home: string, folder: () => string = () => path.join(home, ".claude")): (name: string) => Promise<string | null> {
  return async (name) => {
    const root = folder()
    const found = await findSkill(name, { direct: [path.join(root, "skills")], nested: [path.join(root, "plugins", "cache")] })
    if (found === null) return null
    const plugin = found.kind === "nested" ? found.between[1] : undefined
    return plugin === undefined ? `/${name}` : `/${plugin}:${name}`
  }
}

// Installed skills (user and plugin cache), by their SKILL.md name and description. A plugin's skill runs as /plugin:skill.
export function claudeListSkills(home: string, folder: () => string = () => path.join(home, ".claude")): () => Promise<InstalledSkill[]> {
  return async () => {
    const root = folder()
    const files = await listSkillFiles({ direct: [path.join(root, "skills")], nested: [path.join(root, "plugins", "cache")] })
    const skills = new Map<string, InstalledSkill>()
    for (const entry of files) {
      const meta = parseSkillMeta((await readHead(entry.file, 8 * 1024)) ?? "")
      if (meta === null) continue
      const plugin = entry.between === null ? undefined : entry.between[1]
      // The plugin part is a folder name; only a plain command name goes into a prompt.
      if (plugin !== undefined && !COMMAND_NAME.test(plugin)) continue
      const command = plugin === undefined ? `/${meta.name}` : `/${plugin}:${meta.name}`
      skills.set(command, { ...meta, command })
    }
    return [...skills.values()]
  }
}

// https://code.claude.com/docs/en/cli-reference. Only flags that tighten what a session loads or may do, each once with
// one plain value: never allowing more tools, editing without asking, or loading a checkout's own settings.
const CLAUDE_INTEGRATION_FLAGS: Readonly<Record<string, (value: string) => boolean>> = {
  "--setting-sources": (value) => value === "user",
  "--disallowedTools": (value) => value.length <= 16_000,
  "--permission-mode": (value) => ["default", "plan"].includes(value),
}

export const CLAUDE_INTEGRATION_HELP = "--disallowedTools <tools>, --permission-mode plan|default, --setting-sources user"

export function claudeIntegrationArgs(args: readonly string[]): string[] | null {
  if (args.length % 2 !== 0) return null
  const seen = new Set<string>()
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index] ?? ""
    const value = args[index + 1] ?? ""
    const valid = Object.hasOwn(CLAUDE_INTEGRATION_FLAGS, flag) ? CLAUDE_INTEGRATION_FLAGS[flag] : undefined
    if (valid === undefined || seen.has(flag)) return null
    if (value === "" || value.startsWith("-") || /[\x00-\x1f\x7f]/.test(value) || !valid(value)) return null
    seen.add(flag)
  }
  return [...args]
}

// Claude reads an image from a plain absolute path in the prompt.
export function claudeWithImages(text: string, paths: readonly string[]): string {
  return [text.trim(), ...paths].filter((part) => part !== "").join("\n")
}

// Reported ids look like "claude-<family>-<version>", optionally with a "[1m]" suffix.
function familyOf(reportedId: string): string | null {
  return /^claude-([a-z]+)(?:-|\[|$)/.exec(reportedId)?.[1] ?? null
}

const CLAUDE_FAMILIES: Readonly<Record<string, string>> = { fable: "Fable", opus: "Opus", sonnet: "Sonnet", haiku: "Haiku" }

// The fixed list, used until the live list loads and whenever it cannot: https://code.claude.com/docs/en/model-config (read
// 2026-11-29), "To pin to a specific version, use the full model name, for example claude-opus-5-5".
export const CLAUDE_FIXED_MODELS: readonly string[] = ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]

// The live list (claude/claudeModels.ts), kept a day. Nothing is fetched until startModelLists().
const CLAUDE_MODEL_LIST = createModelList({ fallback: CLAUDE_FIXED_MODELS, load: () => loadClaudeModelIds(process.env, fetch) })

// The picker's options: the newest model of each family the label parser knows, in family order. Only the aliases point at
// those; an exact id stays pinned (claudePinned).
export function claudeModelsFrom(ids: readonly string[]): Pick<AgentModels, "options" | "aliases"> {
  const newest = newestPerFamily(ids, Object.keys(CLAUDE_FAMILIES))
  const options = newest.flatMap((id) => {
    const label = claudeModelLabel(id)
    return label === null ? [] : [{ id, label }]
  })
  return { options, aliases: Object.fromEntries(options.map((option) => [claudeFamilyOf(option.id) ?? "", option.id])) }
}

// A full Claude id of a known family ("claude-opus-5-5"), passed through unchanged even when the live list no longer has it.
export function claudePinned(id: string): ModelOption | null {
  const family = claudeFamilyOf(id)
  const label = family === null || !Object.hasOwn(CLAUDE_FAMILIES, family) ? null : claudeModelLabel(id)
  return label === null ? null : { id, label }
}

// Worked out again only when the list changes.
let claudeShown: { ids: readonly string[]; models: ReturnType<typeof claudeModelsFrom> } | null = null
function claudeModelsNow(): ReturnType<typeof claudeModelsFrom> {
  const ids = CLAUDE_MODEL_LIST.ids()
  if (claudeShown?.ids !== ids) claudeShown = { ids, models: claudeModelsFrom(ids) }
  return claudeShown.models
}

const CLAUDE_MODELS: AgentModels = {
  get options() {
    return claudeModelsNow().options
  },
  get aliases() {
    return claudeModelsNow().aliases
  },
  pinned: claudePinned,
  list: CLAUDE_MODEL_LIST,
  startArgs: (id) => ["--model", id],
  labelFor: (reportedId) => claudeModelLabel(reportedId.replace(/\[1m\]$/i, "")),
  displayFor: (reportedId) => claudeModelLabel(reportedId),
}

// https://code.claude.com/docs/en/model-config: --effort takes these levels; without it the model's own default applies.
const CLAUDE_EFFORTS: AgentEfforts = {
  options: ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: id })),
  startArgs: (id) => ["--effort", id],
}

// "claude-opus-5-5" → "Opus 5.5", "claude-sonnet-4-5-20250929" → "Sonnet 4.5", a "[1m]" suffix adds "(1M)".
export function claudeModelLabel(reportedId: string): string | null {
  const id = familyOf(reportedId)
  const family = id !== null && Object.hasOwn(CLAUDE_FAMILIES, id) ? CLAUDE_FAMILIES[id] : undefined
  if (family === undefined) return null
  const version = /^claude-[a-z]+-(\d{1,2})(?:-(\d{1,2}))?(?=-|\[|$)/.exec(reportedId)
  const number = version ? (version[2] ? `${version[1]}.${version[2]}` : version[1]) : null
  const wide = /\[1m\]$/i.test(reportedId) ? " (1M)" : ""
  return `${family}${number ? ` ${number}` : ""}${wide}`
}

// OpenAI Codex (fully supported since 0.179.0, see docs/engines.md): the models its docs list for -m (https://learn.chatgpt.com/docs/models, read 2026-11-29), set with
// the model config key. A reported id the list does not know is shown as reported.
const CODEX_MODELS: AgentModels = {
  options: [
    { id: "gpt-6.2-astra", label: "GPT-6.2 Astra" },
    { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
    { id: "gpt-6.1-sol", label: "GPT-6.1 Sol" },
    { id: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
    { id: "gpt-6-luna", label: "GPT-6 Luna" },
  ],
  startArgs: (id) => codexConfig("model", id),
  labelFor: (reportedId) => CODEX_MODELS.options.find((option) => option.id === reportedId)?.label ?? null,
}

// ReasoningEffort wire values (codex-rs/protocol/src/openai_models.rs); not every model takes every level.
const CODEX_EFFORTS: AgentEfforts = {
  options: ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: id })),
  startArgs: (id) => codexConfig("model_reasoning_effort", id),
}

// Where an added account's login folder is, for the history of an agent that ran on it. Bound once at start (main.ts) to the
// accounts store; until then, and for an id the store does not know, nothing is read.
let accountFolders: (kind: string, id: string) => string | null = () => null
export function bindAccountFolders(find: (kind: string, id: string) => string | null): void {
  accountFolders = find
}
const CODEX_SESSIONS = codexSessionReader({ env: process.env, homedir: os.homedir(), accountFolder: (id) => accountFolders("codex", id) })

const ADAPTERS: ReadonlyMap<string, AgentAdapter> = new Map<string, AgentAdapter>([
  [
    "claude",
    {
      label: "Claude",
      setup: { label: "Claude Code", checkId: "claude" },
      researchModels: ["sonnet", "haiku"],
      presetPicks: {
        thrifty: { lead: { model: "sonnet", effort: "medium" }, builder: { model: "sonnet", effort: "medium" }, reviewer: { model: "sonnet", effort: "low" }, quiet: { model: "haiku", effort: "low" } },
        standard: { lead: { model: "opus", effort: "high" }, builder: { model: "opus", effort: "medium" }, reviewer: { model: "sonnet", effort: "medium" }, quiet: { model: "haiku", effort: "low" } },
        deep: { lead: { model: "fable", effort: "high" }, builder: { model: "opus", effort: "high" }, reviewer: { model: "fable", effort: "high" }, quiet: { model: "sonnet", effort: "low" } },
      },
      connections: {
        label: "Claude Code",
        learns: "reported",
        enable: (source) => `Sign in or add the ${SOURCE_LABELS[source]} connector in claude.ai connector settings, then check again.`,
        startHint: "Not known yet. Start a Claude Code agent, then check again.",
        warning: () => claudeConnectorsOffNote(process.env),
        viaProvider: { enable: (source) => `claude.ai connectors don't work through a provider (assumed). Add a ${SOURCE_LABELS[source]} MCP server to Claude Code.` },
      },
      readLastText: readLastAssistantText,
      readTranscript,
      worktreeArgs: (name) => ["--worktree", name],
      folderMoved: async (from, to) => void (await copyClaudeSessions(claudeFolder(), from, to)),
      resumeSession: { validId: isClaudeSessionId, exists: (id, accountFolder) => claudeSessionExists(accountFolder ?? claudeConfigDir(process.env, os.homedir()), id) },
      recentFolders: (since) => claudeRecentFolders({ env: { ...process.env, CLAUDE_CONFIG_DIR: claudeFolder() }, homedir: os.homedir() }, since),
      // Claude names the worktree's new branch worktree-<name>.
      worktreeBranch: (name) => `worktree-${name}`,
      // https://code.claude.com/docs/en/worktrees: .claude/worktrees/<name>; it copies .worktreeinclude matches itself.
      worktreeFolder: (repoTop, name) => path.join(repoTop, ".claude", "worktrees", name),
      worktreeIncludeFile: ".worktreeinclude",
      // https://code.claude.com/docs/en/cli-reference: --add-dir, one per folder.
      dirArgs: claudeAddDirArgs,
      // The EnterWorktree tool: a name makes .claude/worktrees/<name> on a new branch, a path enters an existing one.
      enterWorktreeText: (name) => `You start in the repo's main checkout. Reading is fine, but before your first edit or any command that changes files, call EnterWorktree with name "${name}". Work only in that worktree.`,
      returnToWorktreeText: (folder) => `Your worktree already exists: call EnterWorktree with path "${folder}" to go back into it, then go on.`,
      worktreeToolText: () =>
        `Before your first edit in a repo, call the ${CLAUDE_WORKTREE_TOOL} tool with repo (its name), type (${BRANCH_TYPES.join(", ")}) and shortName (lowercase words with dashes; a ticket key like ABC-123 may go first). It answers with your worktree folder in that repo; make every change to that repo there.`,
      askWorktreeText: (repo) => `That is the main checkout of ${repo}. First call ${CLAUDE_WORKTREE_TOOL} with repo "${repo}", a type and a shortName, then make the change in the folder it gives you.`,
      models: CLAUDE_MODELS,
      efforts: CLAUDE_EFFORTS,
      withImages: claudeWithImages,
      planUsage: CLAUDE_PLAN_USAGE,
      commands: createClaudeCommands({ configDir: claudeFolder }),
      isRawCommand: claudeIsRawCommand,
      got6Command: claudeGot6Command,
      skillCommand: claudeSkillCommand(os.homedir(), claudeFolder),
      listSkills: claudeListSkills(os.homedir(), claudeFolder),
      headless: CLAUDE_HEADLESS,
      leadConnectorsNote: claudeLeadConnectorsNote,
      // Also what OpenRouter and your own API run: the same Claude Code program.
      available: () => claudeAvailable(),
      install: CLAUDE_INSTALL,
      // stream-json input takes a user line mid-turn; Claude reads it once, after the current step.
      takesMidTurn: true,
      integrationArgs: claudeIntegrationArgs,
      integrationArgsHelp: CLAUDE_INTEGRATION_HELP,
      contextMeter: claudeContextMeter,
      honours: ["subagentModel", "helperCap", "cacheTtl", "keepGoing", "autocompact", "autoHandover", "stepList", "chrome", "artifacts"],
    },
  ],
  [
    "codex",
    {
      label: "Codex",
      setup: { checkId: "codex" },
      connections: { label: "Codex", learns: "unknown", unknownHint: "Unknown. Got6 can't see Codex's MCP servers. Check again." },
      available: () => codexLaunch() !== null,
      leadConnectorsNote: () => CODEX_LEAD_CONNECTORS_NOTE,
      install: CODEX_INSTALL,
      // History: only this agent's own session file under $CODEX_HOME/sessions (default ~/.codex), read-only, found by its thread id.
      readLastText: CODEX_SESSIONS.readLastText,
      readTranscript: CODEX_SESSIONS.readTranscript,
      transcriptRef: codexTranscriptRef,
      recentFolders: (since) => codexRecentFolders({ env: process.env, homedir: os.homedir() }, since),
      // codex has no worktree flag: Got6 makes the worktree (same place and branch pattern as Claude's) and starts it there.
      got6MakesWorktree: true,
      worktreeArgs: () => [],
      worktreeBranch: codexBranch,
      branchPrefix: codexBranchPrefix,
      worktreeFolder: codexWorktreeFolder,
      worktreeIncludeFile: ".worktreeinclude",
      // A plain space folder with repos: no guard hooks, its sandbox writes only the agent's own worktrees (codex/codexRoots.ts).
      dirArgs: codexDirArgs,
      guardedBySandbox: true,
      worktreeToolText: () => codexWorktreeToolText(),
      askWorktreeText: (repo) => codexAskWorktreeText(repo),
      models: CODEX_MODELS,
      efforts: CODEX_EFFORTS,
      imagesApart: true,
      planUsage: CODEX_PLAN_USAGE,
      commands: listCodexCommands,
      isRawCommand: codexIsRawCommand,
      got6Command: codexGot6Command,
      skillCommand: codexSkillCommand(os.homedir()),
      listSkills: codexListSkills(os.homedir()),
      headless: CODEX_HEADLESS,
      // Its app-server session holds a message sent mid-turn and starts it once the turn ends.
      takesMidTurn: true,
      // No integration start limit is known safe for Codex yet: all are refused.
      integrationArgs: codexIntegrationArgs,
      // Its app-server reports the context window, so handover has a size to act on.
      honours: ["autoHandover"],
    },
  ],
  [
    // Kimi Code CLI (`kimi acp`), beta: built from the ACP and Kimi docs, not tried on a real install. See docs/engines.md.
    "kimi",
    {
      label: "Kimi",
      beta: true,
      // Got6 starts it with mcpServers: [].
      connections: { label: "Kimi Code", learns: "none", noneHint: "Got6 starts Kimi Code without connectors." },
      available: () => kimiLaunch() !== null,
      // Its sessions are kept by Kimi, which Got6 does not read.
      readLastText: async () => null,
      readTranscript: async () => [],
      // Kimi has no guard hooks and no worktree flag: Got6 makes its worktree (like Antigravity's), so it never
      // works in a repo's main checkout. No extra folders.
      got6MakesWorktree: true,
      worktreeArgs: () => [],
      worktreeBranch: (name) => `worktree-${name}`,
      worktreeFolder: (repoTop, name) => path.join(repoTop, ".claude", "worktrees", name),
      worktreeIncludeFile: ".worktreeinclude",
      headless: KIMI_HEADLESS,
      // Its session holds a message sent mid-turn and starts it once the turn ends.
      takesMidTurn: true,
      // No integration start limit is known safe for Kimi: all are refused.
      integrationArgs: kimiIntegrationArgs,
    },
  ],
  [
    // Google Antigravity CLI, beta: built from its docs, untested with the real CLI. See docs/engines.md.
    "antigravity",
    {
      label: "Antigravity",
      beta: true,
      setup: { checkId: "agy" },
      // Run headless only: there is no transcript file Got6 reads.
      readLastText: async () => null,
      readTranscript: async () => [],
      // agy has no worktree flag: Got6 makes the worktree, in the same place and on the same branch pattern as Claude's,
      // so cleanup and the page treat both alike, and starts agy in it.
      got6MakesWorktree: true,
      worktreeArgs: () => [],
      worktreeBranch: (name) => `worktree-${name}`,
      worktreeFolder: (repoTop, name) => path.join(repoTop, ".claude", "worktrees", name),
      worktreeIncludeFile: ".worktreeinclude",
      // https://antigravity.google/docs/cli/reference: --add-dir, repeatable.
      dirArgs: agyAddDirArgs,
      // https://antigravity.google/docs/cli/headless: --effort, low to max depending on the model.
      efforts: { options: AGY_EFFORTS.map((id) => ({ id, label: id })), startArgs: (id) => ["--effort", id] },
      headless: AGY_HEADLESS,
      available: () => agyLaunch() !== null,
      install: AGY_INSTALL,
    },
  ],
  [
    // xAI Grok CLI, beta and read-only: built from its docs, untested with the real CLI. See docs/engines.md.
    "grok",
    {
      label: "Grok",
      beta: true,
      setup: { describe: describeGrok },
      // Got6 starts it with mcpServers: [].
      connections: { label: "Grok", learns: "none", noneHint: "Got6 starts Grok without connectors.", blocked: { sources: ["slack", "gmail"], hint: "Grok may not read Slack or Gmail. Got6 starts it without connectors." } },
      available: () => grokLaunch() !== null,
      readLastText: async () => null,
      readTranscript: async () => [],
      // grok has no worktree flag: Got6 makes the worktree like Claude's and starts grok in it.
      got6MakesWorktree: true,
      worktreeArgs: () => [],
      worktreeBranch: (name) => `worktree-${name}`,
      worktreeFolder: (repoTop, name) => path.join(repoTop, ".claude", "worktrees", name),
      worktreeIncludeFile: ".worktreeinclude",
      headless: GROK_HEADLESS,
      // No integration start option is known safe for a read-only run: all are refused.
      integrationArgs: () => null,
    },
  ],
])

// The kinds whose runs can use an added account (multiple accounts, beta).
export function accountKinds(): string[] {
  return SUPPORTED_AGENT_TYPES.filter((kind) => adapterFor(kind)?.headless?.accountEnv !== undefined)
}

// What the per-account usage reads need for each kind that has accounts.
export function accountKindFacts(): { kind: string; label: string; source: PlanUsageSource; accountEnv: (folder: string) => Record<string, string> }[] {
  return accountKinds().flatMap((kind) => {
    const adapter = adapterFor(kind)
    const accountEnv = adapter?.headless?.accountEnv
    return adapter?.planUsage && accountEnv ? [{ kind, label: adapter.label, source: adapter.planUsage, accountEnv }] : []
  })
}

// The label an agent on an added account reports its limits under; undefined on the default account.
export function accountOwner(store: { startedAccount(agent: { paneId: string; name: string }, kind: string): { label: string } | null }, agent: { paneId: string; name: string; agentType: string }): string | undefined {
  const account = store.startedAccount(agent, agent.agentType)
  const label = adapterFor(agent.agentType)?.label
  return account && label ? accountOwnerLabel(label, account.label) : undefined
}

// How the owner signs in into an account's own folder: the agent's own login command, run with the folder's env.
// Got6 only shows it; the agent writes its login there. Claude: claude, then /login if it asks.
export function accountSignIn(kind: string, folder: string): { command: string; env: Record<string, string> } | null {
  const adapter = adapterFor(kind)
  const env = adapter?.headless?.accountEnv?.(folder)
  if (!adapter?.headless || !env) return null
  // The window runs the plain name; when the program is only in its installer's folder, that folder goes first on PATH.
  const launch = adapter.headless.launch?.() ?? null
  const bin = launch !== null && launch.prefix.length === 0 && path.isAbsolute(launch.file) ? path.dirname(launch.file) : null
  const current = process.env.PATH ?? ""
  return { command: adapter.headless.command, env: bin === null ? env : { ...env, PATH: current === "" ? bin : `${bin}${path.delimiter}${current}` } }
}

// Browser sign-in into an account's folder: the agent's own login command with the folder's env, and the hosts its
// printed link may point at. null when the kind has none.
export function accountLoginRun(kind: string, folder: string): { command: string; args: string[]; env: Record<string, string>; hosts: readonly string[]; exclusive?: string } | null {
  const headless = adapterFor(kind)?.headless
  const env = headless?.accountEnv?.(folder)
  if (!headless?.login || !env) return null
  const run = launched(headless, headless.login.command, headless.login.args)
  // exclusive: set by an agent whose sign-in page uses one fixed local port, so only one of its sign-ins runs at a time.
  return { ...run, env, hosts: headless.login.hosts, ...(headless.login.exclusive === undefined ? {} : { exclusive: headless.login.exclusive }) }
}

// The kind's own command started the way its runs are (launch: e.g. an npm shim's program on Windows), never a shell.
function launched(headless: HeadlessAgent, command: string, args: readonly string[]): { command: string; args: string[] } {
  const launch = command === headless.command && headless.launch ? headless.launch() : null
  return launch === null ? { command, args: [...args] } : { command: launch.file, args: [...launch.prefix, ...args] }
}

// Who is signed in: the agent's read-only status command, with the folder's env (null folder: the default account).
export function accountStatusRun(kind: string, folder: string | null): { command: string; args: string[]; env: Record<string, string>; stderr?: true; parse: (output: string, code: number | null) => AccountStatus | null } | null {
  const headless = adapterFor(kind)?.headless
  const status = headless?.authStatus
  if (!status) return null
  const env = folder === null ? {} : headless.accountEnv?.(folder)
  return env ? { ...launched(headless, status.command, status.args), env, ...(status.stderr ? { stderr: true as const } : {}), parse: status.parse } : null
}

// The account name a home folder entry's name suggests for the kind (".claude-smt": "smt"); null when it is not one.
export function accountFolderLabel(kind: string, name: string): string | null {
  return adapterFor(kind)?.headless?.accountFolderLabel?.(name) ?? null
}

// The line shown once where accounts of the kind are added; null when the kind has none.
export function accountNote(kind: string): string | null {
  return adapterFor(kind)?.headless?.accountNote?.(process.env) ?? null
}

// The kind's default login folder (its main account), so it is not added again as an account; null when not known.
export function accountDefaultFolder(kind: string): string | null {
  return adapterFor(kind)?.headless?.defaultAccountFolder?.(process.env, os.homedir()) ?? null
}

// The agents that declare connections facts, in list order, for Settings > Connections.
export function connectionAdapters(): { kind: string; facts: ConnectionsFacts; canProvider: boolean }[] {
  return SUPPORTED_AGENT_TYPES.flatMap((kind) => {
    const adapter = adapterFor(kind)
    return adapter?.connections === undefined ? [] : [{ kind, facts: adapter.connections, canProvider: adapter.headless?.apiProviders === true }]
  })
}

// The install recipes of the agents whose CLI Setup can install, by tool id.
export function installSpecs(): InstallSpec[] {
  return [...ADAPTERS.values()].flatMap((adapter) => (adapter.install ? [adapter.install] : []))
}

// Folders where a tool's installer puts it; empty for any other program.
export function installFolders(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string[] {
  return installSpecs().find((spec) => spec.tool === name)?.folders(env, platform, home) ?? []
}

export function adapterFor(agentType: string): AgentAdapter | null {
  return ADAPTERS.get(agentType) ?? null
}

// Each kind's copy of its saved sessions for a moved folder; a failure in one does not stop the next.
export async function agentsFolderMoved(from: string, to: string, log: (line: string) => void): Promise<void> {
  for (const kind of SUPPORTED_AGENT_TYPES) {
    await adapterFor(kind)
      ?.folderMoved?.(from, to)
      .catch((error: unknown) => log(`Could not copy ${kind} sessions for ${to}: ${error instanceof Error ? error.message : String(error)}`))
  }
}

// Every kind's recent folders for setup's "Your projects"; a kind that fails adds none.
export async function agentsRecentFolders(since: number, log: (line: string) => void): Promise<SeenFolder[]> {
  const found: SeenFolder[] = []
  for (const kind of SUPPORTED_AGENT_TYPES) {
    const read = adapterFor(kind)?.recentFolders
    if (read === undefined) continue
    found.push(...(await read(since).catch((error: unknown) => (log(`Could not read ${kind} history folders: ${error instanceof Error ? error.message : String(error)}`), []))))
  }
  return found
}

// Spaces as folders: a kind that can work in a plain space folder with repos. Got6 makes its worktrees, guards it and
// tells it how to ask; any other kind starts there with no repos.
export function canWorkInFolder(kind: string): boolean {
  const adapter = adapterFor(kind)
  return adapter !== null && adapter.worktreeFolder !== undefined && adapter.dirArgs !== undefined && adapter.worktreeToolText !== undefined && (adapter.headless?.worktreeHookArgs !== undefined || adapter.guardedBySandbox === true)
}

// Lead desk (beta): a kind that reaches Got6's MCP server on every run and can pre-allow the lead tools.
export function canLead(kind: string): boolean {
  const headless = adapterFor(kind)?.headless
  if (headless === undefined) return false
  if (headless.permissions !== undefined && headless.leadArgs !== undefined) return true
  // A held lead: no prompt tool, but its tools come with the MCP server and its session holds it.
  return headless.heldLeadArgs !== undefined && headless.mcp !== undefined && headless.session !== undefined
}

// The lead of this kind runs held: no commands, no edits, and it reads files only through Got6's read tool.
export function leadIsHeld(kind: string): boolean {
  return adapterFor(kind)?.headless?.heldLeadArgs !== undefined
}

// Every run of this kind reaches Got6's MCP tools (ask_owner among them); others ask the owner in their replies.
export function hasGot6Tools(kind: string): boolean {
  return reachesGot6Tools(adapterFor(kind)?.headless)
}

const reachesGot6Tools = (headless: AgentAdapter["headless"]): boolean => headless?.permissions !== undefined || headless?.mcp?.agentTools === true

// The first kind that can lead and can start on this machine; null when none.
export function leadKind(): string | null {
  return SUPPORTED_AGENT_TYPES.find((kind) => canLead(kind) && (adapterFor(kind)?.available?.() ?? true)) ?? null
}

// What "Lead uses my connectors" does for a lead of this kind; null when it has no lead or says nothing.
export function leadConnectorsNote(kind: string, viaProvider: boolean): string | null {
  return adapterFor(kind)?.leadConnectorsNote?.(viaProvider) ?? null
}

// The include file of the first agent kind that has one; null when none does.
export function worktreeIncludeFile(): string | null {
  for (const kind of SUPPORTED_AGENT_TYPES) {
    const file = adapterFor(kind)?.worktreeIncludeFile
    if (file) return file
  }
  return null
}

export function usageOwner(agentType: string): string | null {
  return adapterFor(agentType)?.label ?? null
}

// The usual login of each agent kind that can read plan usage, labelled like its status line reports. Read with Got6's own
// environment, as an agent on the usual login runs, whichever account is the default: an added account has its own reading.
export function planAccounts(): PlanAccount[] {
  return SUPPORTED_AGENT_TYPES.flatMap((kind) => {
    const adapter = adapterFor(kind)
    const source = adapter?.planUsage
    if (adapter === null || source === undefined) return []
    return [{ accountLabel: adapter.label, kind, source }]
  })
}

// Only a declared model counts, so a client value never reaches the agent as free text. An alias gives the option it stands
// for now; an exact id of the kind stays pinned, even when the list no longer has it.
export function modelOption(agentType: string, id: unknown): ModelOption | null {
  const models = adapterFor(agentType)?.models
  if (!models || typeof id !== "string") return null
  const aliases = models.aliases
  const current = aliases && Object.hasOwn(aliases, id) ? aliases[id] : id
  const options = models.options
  const found = options.find((option) => option.id === current)
  if (found !== undefined) return found
  return models.pinned?.(id) ?? null
}

// Starts each kind's live model list (server start only; tests never fetch).
export function startModelLists(): void {
  for (const kind of SUPPORTED_AGENT_TYPES) adapterFor(kind)?.models?.list?.start()
}

export function modelLists(): Record<string, ModelOption[]> {
  return Object.fromEntries(SUPPORTED_AGENT_TYPES.map((agentType) => [agentType, (adapterFor(agentType)?.models?.options ?? []).map(({ id, label }) => ({ id, label }))]))
}

// Only a declared level counts, like a model.
export function effortOption(agentType: string, id: unknown): EffortOption | null {
  return adapterFor(agentType)?.efforts?.options.find((option) => option.id === id) ?? null
}

// Kinds without effort levels are left out.
export function effortLists(): Record<string, EffortOption[]> {
  return Object.fromEntries(SUPPORTED_AGENT_TYPES.flatMap((agentType) => {
    const options = adapterFor(agentType)?.efforts?.options ?? []
    return options.length > 0 ? [[agentType, options.map(({ id, label }) => ({ id, label }))]] : []
  }))
}

// The saved model and effort as the kind's own arguments, for a start or a resume; anything not declared is dropped.
// provider: the run uses an API provider. A model alias (for example "sonnet") stays, because the provider's own model answers
// to it. A full model id of the normal login is left out on OpenRouter and Bedrock, which do not know it, and on a custom
// address when a model is set for it (that one wins); a custom address with no model set may be a gateway to Anthropic, so it
// keeps the id. The effort always stays. One rule for a first start and a resume.
export function savedRunArgs(agentType: string, model: string | null, effort: string | null, provider: { id: string; modelSet: boolean; keepsModelId?: boolean } | null = null): string[] {
  const adapter = adapterFor(agentType)
  const chosenModel = model === null ? null : modelOption(agentType, model)
  const chosenEffort = effort === null ? null : effortOption(agentType, effort)
  const isAlias = model !== null && adapter?.models?.aliases !== undefined && Object.hasOwn(adapter.models.aliases, model)
  const keepsId = provider === null || (provider.keepsModelId === true && !provider.modelSet)
  const modelArgs = !chosenModel || !adapter?.models ? [] : keepsId ? adapter.models.startArgs(chosenModel.id) : isAlias ? adapter.models.startArgs(model) : []
  return [...modelArgs, ...(chosenEffort && adapter?.efforts ? adapter.efforts.startArgs(chosenEffort.id) : [])]
}

// Kinds a new agent can start as now: known, and its program found.
export function startKinds(): string[] {
  return SUPPORTED_AGENT_TYPES.filter((kind) => {
    const adapter = adapterFor(kind)
    return adapter !== null && (adapter.available?.() ?? true)
  })
}

// Kinds that could start agents here once installed, in order; the picker shows the missing ones as not installed.
export function knownKinds(): string[] {
  return SUPPORTED_AGENT_TYPES.filter((kind) => adapterFor(kind)?.headless !== undefined)
}

// What each kind can do, for the Settings page; every supported kind, installed or not.
export function kindFacts(): Record<string, KindFacts> {
  return Object.fromEntries(SUPPORTED_AGENT_TYPES.flatMap((kind) => {
    const adapter = adapterFor(kind)
    if (adapter === null) return []
    const facts: KindFacts = {
      label: adapter.label,
      installed: adapter.available?.() ?? true,
      beta: adapter.beta === true,
      models: (adapter.models?.options ?? []).map((option) => option.label),
      efforts: (adapter.efforts?.options ?? []).map((option) => option.label),
      worktree: adapter.worktreeBranch === undefined ? null : adapter.got6MakesWorktree === true ? "got6" : "agent",
      planUsage: adapter.planUsage !== undefined,
      commands: adapter.commands !== undefined,
      images: adapter.withImages !== undefined || adapter.imagesApart === true,
      got6Tools: hasGot6Tools(kind),
      honours: [...(adapter.honours ?? [])],
      ...(adapter.headless?.artifacts ? { artifactsOff: artifactsOffNow(adapter.headless.artifacts.offReason(process.env), artifactsSeen(kind), adapter.headless.artifacts.missingNote) } : {}),
    }
    return [[kind, facts]]
  }))
}

// What Setup's choices need of one kind, from its adapter alone.
export interface SetupKind {
  kind: string
  label: string
  beta: boolean
  hasGot6Tools: boolean
  // As the lead it runs held (see leadIsHeld).
  leadHeld: boolean
  readOnly: boolean
  honours: KindFeature[]
  // The program Got6 starts.
  command: string
  checkId: CheckId | null
  describe: ((found: Runnable, env: NodeJS.ProcessEnv) => ToolAnswer) | null
}

export function setupKindOf(kind: string, adapter: AgentAdapter): SetupKind | null {
  if (adapter.setup === undefined || adapter.headless === undefined) return null
  return {
    kind,
    label: adapter.setup.label ?? adapter.label,
    beta: adapter.beta === true,
    hasGot6Tools: reachesGot6Tools(adapter.headless),
    leadHeld: adapter.headless.heldLeadArgs !== undefined,
    readOnly: adapter.headless.readOnly === true,
    honours: [...(adapter.honours ?? [])],
    command: adapter.headless.command,
    checkId: adapter.setup.checkId ?? null,
    describe: adapter.setup.describe ?? null,
  }
}

// The kinds Setup offers.
export function setupKinds(): SetupKind[] {
  return [...ADAPTERS.entries()].flatMap(([kind, adapter]) => setupKindOf(kind, adapter) ?? [])
}

// The kind that runs API providers through its own program (providers use its facts), or null.
export function providerHostKind(): SetupKind | null {
  for (const [kind, adapter] of ADAPTERS) if (adapter.headless?.apiProviders === true) return setupKindOf(kind, { ...adapter, setup: adapter.setup ?? {} })
  return null
}

// The vendor's install command for this system and its page; for a kind with no install recipe, nothing.
export function kindInstall(kind: string, platform: NodeJS.Platform): { command: string | null; link: string | null } {
  const spec = adapterFor(kind)?.install
  return spec === undefined ? { command: null, link: null } : { command: spec.row(platform)?.command ?? null, link: spec.link }
}

// Kinds still in beta.
export function betaKinds(): string[] {
  return SUPPORTED_AGENT_TYPES.filter((kind) => adapterFor(kind)?.beta === true)
}

// The start options an extension action may pass to each agent kind, for the confirm screen.
export function startOptionsHelp(): { kind: string; text: string }[] {
  return SUPPORTED_AGENT_TYPES.map((kind) => ({ kind: adapterFor(kind)?.label ?? kind, text: adapterFor(kind)?.integrationArgsHelp ?? "none" }))
}

export function kindLabels(): Record<string, string> {
  return Object.fromEntries(SUPPORTED_AGENT_TYPES.flatMap((agentType) => {
    const label = adapterFor(agentType)?.label
    return label ? [[agentType, label]] : []
  }))
}


const MAX_REPORTED_LABEL = 24

// For display only: the full model name when the adapter knows it.
export function reportedModelDisplay(agentType: string, reportedId: string): string {
  return adapterFor(agentType)?.models?.displayFor?.(reportedId) ?? reportedModelLabel(agentType, reportedId)
}

export function reportedModelLabel(agentType: string, reportedId: string): string {
  const known = adapterFor(agentType)?.models?.labelFor(reportedId) ?? null
  if (known !== null) return known
  return reportedId.length > MAX_REPORTED_LABEL ? `${reportedId.slice(0, MAX_REPORTED_LABEL - 1)}…` : reportedId
}
