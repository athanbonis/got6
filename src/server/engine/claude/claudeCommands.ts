import { readdir } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { COMMAND_NAME, commandParts, type AgentCommand, type Got6Action } from "../../../shared/agentCommand.js"
import { isRecord } from "../../../shared/guards.js"
import { cleanHint, cleanText, createTimedCache, findFiles, firstLine, isWithin, mergeCommands, parseFrontmatter, readHead, realOrNull } from "../../agentCommands.js"

const CACHE_MS = 60_000
const MAX_FILES_PER_SOURCE = 200
const MAX_PLUGINS = 50
const MAX_INSTALLED_BYTES = 256 * 1024
const MAX_MANIFEST_BYTES = 64 * 1024
const PLUGIN_SOURCE = "plugin (may be off)"

// What Got6 knows about Claude's commands, by name: a description for the list the engine reports, and the four Got6 does
// itself (CLAUDE_GOT6_COMMANDS). A name here is never listed unless the engine reports it or Got6 does it.
export const CLAUDE_BUILT_INS: readonly AgentCommand[] = [
  { name: "add-dir", description: "Add a working directory for file access", source: "built-in", argumentHint: "<path>" },
  { name: "advisor", description: "Enable or disable the advisor tool, which consults a second model for guidance at key…", source: "built-in", argumentHint: "[model|off]" },
  { name: "agents", description: "Print a reminder to ask Claude to create or manage subagents, or to edit .claude/agents/…", source: "built-in" },
  { name: "artifact-capabilities", description: "Load the reference for the runtime capabilities a published artifact can use, such as…", source: "bundled skill" },
  { name: "artifact-diagramming", description: "Load diagramming guidance for Claude to follow in artifacts: when a diagram helps, what…", source: "bundled skill" },
  { name: "auto-mode-setup", description: "Draft autoMode.environment entries from your project and recent sessions, then review…", source: "built-in" },
  { name: "autocompact", description: "Set the auto-compact window: how full the context window gets before Claude Code…", source: "built-in", argumentHint: "[auto|<tokens>]" },
  { name: "autofix-pr", description: "Spawn a cloud session that watches the current branch's PR and pushes fixes when CI…", source: "built-in", argumentHint: "[prompt]" },
  { name: "background", description: "Detach the current session to run as a background agent and free this terminal", source: "built-in", argumentHint: "[prompt]" },
  { name: "batch", description: "Orchestrate large-scale changes across a codebase in parallel", source: "bundled skill", argumentHint: "<instruction>" },
  { name: "branch", description: "Create a branch of the current conversation at this point, so you can try a different…", source: "built-in", argumentHint: "[name]" },
  { name: "bug", description: "Report a bug or share your conversation", source: "built-in", argumentHint: "[report]" },
  { name: "cd", description: "Move this session to a new working directory, keeping the conversation", source: "built-in", argumentHint: "<path>" },
  { name: "chrome", description: "Configure Claude in Chrome settings", source: "built-in" },
  { name: "claude-api", description: "Load Claude API and Managed Agents reference material for your project's language", source: "bundled skill", argumentHint: "[migrate|upgrade|api-version|managed-agents-onboard|managed …" },
  { name: "claude-approvals", description: "Edit, explain, or tune a Claude Approvals policy file or classifier", source: "bundled skill", argumentHint: "[what to change or explain]" },
  { name: "claude-in-chrome", description: "Have Claude carry out a task in your browser, such as testing a page, filling a form, or…", source: "bundled skill", argumentHint: "[task]" },
  { name: "clear", description: "End this conversation; Got6 starts the agent fresh", source: "built-in", warning: "Starts fresh: the agent forgets this conversation.", got6: "fresh" },
  { name: "code-review", description: "Review the current diff, or a PR number, branch, or path you pass, for correctness bugs", source: "bundled skill", argumentHint: "[low|medium|high|xhigh|max|ultra] [--fix] [--comment] …" },
  { name: "color", description: "Set the prompt bar color for the current session", source: "built-in", argumentHint: "[color|default]" },
  { name: "compact", description: "Free up context by summarizing the conversation so far", source: "built-in", argumentHint: "[instructions]" },
  { name: "config", description: "Open the Settings interface to adjust preferences", source: "built-in", argumentHint: "[key=value ...]" },
  { name: "context", description: "Visualize current context usage as a colored grid", source: "built-in", argumentHint: "[all]" },
  { name: "copy", description: "Copy the last assistant response to clipboard", source: "built-in", argumentHint: "[N]" },
  { name: "cost", description: "Alias for /usage", source: "built-in" },
  { name: "dataviz", description: "Design guidance for charts, graphs, and dashboards", source: "bundled skill", argumentHint: "[request]" },
  { name: "debug", description: "Enable debug logging for the current session and troubleshoot issues by reading the…", source: "bundled skill", argumentHint: "[description]" },
  { name: "deep-research", description: "Fan out web searches on a question, fetch and cross-check sources, and synthesize a…", source: "bundled workflow", argumentHint: "<question>" },
  { name: "design", description: "Draft UI mockups, screen flows, landing pages, or posters as artboards on one canvas,…", source: "bundled skill", argumentHint: "[brief]" },
  { name: "design-login", description: "Authorize design-system access for /design-sync with your claude.ai account", source: "built-in" },
  { name: "design-sync", description: "Convert your repo's React design system and upload it to Claude Design, so designs it…", source: "bundled skill", argumentHint: "[hint]" },
  { name: "desktop", description: "Continue the current session in the Claude Code Desktop app", source: "built-in" },
  { name: "diff", description: "Review the changes in your working tree, including the edits Claude has made so far", source: "built-in" },
  { name: "doctor", description: "Run a setup checkup that diagnoses installation, settings, extension, and CLAUDE.md…", source: "bundled skill", argumentHint: "[prompt-audit [path]]" },
  { name: "effort", description: "Set the effort level with Got6's switch, when the agent is idle", source: "built-in", argumentHint: "[level]", got6: "effort" },
  { name: "exit", description: "Exit the CLI. In an attached background session, this detaches and the session keeps…", source: "built-in" },
  { name: "export", description: "Export the current conversation as plain text", source: "built-in", argumentHint: "[filename]" },
  { name: "fast", description: "Toggle fast mode on or off", source: "built-in", argumentHint: "[on|off]" },
  { name: "feedback", description: "Send product feedback about Claude Code", source: "built-in", argumentHint: "[report]" },
  { name: "fewer-permission-prompts", description: "Scan your transcripts for common read-only Bash and MCP tool calls, then add a…", source: "bundled skill" },
  { name: "focus", description: "Toggle the focus view, which shows only your last prompt, a one-line tool-call summary…", source: "built-in" },
  { name: "fork", description: "Copy the current conversation into a new background session and keep working here", source: "built-in", argumentHint: "[prompt]" },
  { name: "goal", description: "Set a goal: Claude keeps working across turns until the condition is met or the goal…", source: "built-in", argumentHint: "[condition|clear]" },
  { name: "heapdump", description: "Write a JavaScript heap snapshot and a memory breakdown to ~/Desktop, or your home…", source: "built-in" },
  { name: "help", description: "Show help and available commands", source: "built-in" },
  { name: "hooks", description: "View hook configurations", source: "built-in" },
  { name: "ide", description: "Manage IDE integrations and show status", source: "built-in" },
  { name: "import", description: "Bring configuration from OpenAI Codex, Google Gemini CLI, or Cursor on your machine into…", source: "built-in", argumentHint: "[codex|gemini|cursor] [--dry-run] [--yes]" },
  { name: "init", description: "Initialize project with a CLAUDE.md guide", source: "built-in" },
  { name: "insights", description: "Generate an HTML report analyzing your recent sessions on this machine: which projects…", source: "built-in" },
  { name: "install-github-app", description: "Install the Claude GitHub App for a repository, with an optional step to set up GitHub…", source: "built-in" },
  { name: "install-slack-app", description: "Install the Claude Slack app", source: "built-in" },
  { name: "keybindings", description: "Open your keyboard shortcuts file", source: "built-in" },
  { name: "list-agents", description: "List the subagents, agent team teammates, and other Claude Code sessions Claude can…", source: "built-in" },
  { name: "login", description: "Sign in to your Anthropic account", source: "built-in" },
  { name: "logout", description: "Sign out from your Anthropic account", source: "built-in" },
  { name: "loop", description: "Run a prompt repeatedly while the session stays open", source: "bundled skill", argumentHint: "[interval] [prompt]" },
  { name: "mcp", description: "Manage MCP server connections and OAuth authentication", source: "built-in", argumentHint: "[reconnect (<server>|all)|enable|disable [<server>|all]]" },
  { name: "memory", description: "Edit CLAUDE.md files, enable or disable auto memory, and view auto memory entries", source: "built-in" },
  { name: "mobile", description: "Show QR code to download the Claude mobile app", source: "built-in" },
  { name: "model", description: "Switch the model with Got6's switch, when the agent is idle", source: "built-in", argumentHint: "[model]", got6: "model" },
  { name: "motion", description: "Make a new animation from your brief as a Claude Motion artifact, for example /motion an…", source: "bundled skill", argumentHint: "[brief]" },
  { name: "output-style", description: "List output styles or switch to one, for example /output-style concise", source: "built-in", argumentHint: "[style]" },
  { name: "passes", description: "Share a free week of Claude Code with friends", source: "built-in" },
  { name: "permissions", description: "Manage allow, ask, and deny rules for tool permissions", source: "built-in" },
  { name: "plan", description: "Enter plan mode directly from the prompt", source: "built-in", argumentHint: "[description]" },
  { name: "plugin", description: "Manage Claude Code plugins", source: "built-in", argumentHint: "[subcommand]" },
  { name: "plugin-authoring", description: "Load the reference Claude works from to write a mod", source: "built-in" },
  { name: "powerup", description: "Discover Claude Code features through quick interactive lessons with animated demos", source: "built-in" },
  { name: "privacy-settings", description: "View and update your privacy settings or get a link to them on claude.ai", source: "built-in" },
  { name: "radio", description: "Open Claude FM lo-fi radio in your browser", source: "built-in" },
  { name: "rate-limit-options", description: "Show ways to keep working when a claude.ai usage limit blocks a request: wait and…", source: "built-in" },
  { name: "recap", description: "Generate a one-line summary of the current session on demand", source: "built-in" },
  { name: "release-notes", description: "View the changelog in an interactive version picker", source: "built-in" },
  { name: "reload-plugins", description: "Reload all active plugins to apply pending changes without restarting", source: "built-in", argumentHint: "[--force]" },
  { name: "reload-skills", description: "Re-scan skill and command directories so skills added or changed on disk during the…", source: "built-in" },
  { name: "remote-control", description: "Make this session available for Remote Control from claude.ai", source: "built-in" },
  { name: "remote-env", description: "Choose the default cloud environment for cloud sessions you start from the CLI", source: "built-in" },
  { name: "rename", description: "Rename this agent in Got6", source: "built-in", argumentHint: "<name>", got6: "rename" },
  { name: "restart", description: "Restart Claude Code and resume this session, which applies an installed update", source: "built-in" },
  { name: "resume", description: "Resume a conversation by ID or name, or open the session picker", source: "built-in", argumentHint: "[session]" },
  { name: "review", description: "Alias of /code-review: reviews the current diff, or a PR number, branch, or path you…", source: "built-in", argumentHint: "[low|medium|high|xhigh|max|ultra] [--fix] [--comment] …" },
  { name: "rewind", description: "Rewind the conversation and/or code to a previous point, or summarize from a selected…", source: "built-in" },
  { name: "run", description: "Launch and drive your project's app to see a change working, not only passing tests", source: "bundled skill" },
  { name: "run-skill-generator", description: "Teach /run and /verify how to build, launch, and drive your project's app from a clean…", source: "bundled skill" },
  { name: "sandbox", description: "Toggle sandbox mode", source: "built-in" },
  { name: "schedule", description: "Create, update, list, or run cloud scheduled tasks, formerly routines", source: "built-in", argumentHint: "[description]" },
  { name: "scroll-speed", description: "Adjust mouse wheel scroll speed interactively", source: "built-in" },
  { name: "security-review", description: "Analyze the changes on your current branch for security vulnerabilities", source: "built-in" },
  { name: "setup-bedrock", description: "Configure Amazon Bedrock authentication, region, and model pins through an interactive…", source: "built-in" },
  { name: "setup-vertex", description: "Configure Google Cloud's Agent Platform authentication, project, region, and model pins…", source: "built-in" },
  { name: "ship", description: "Commit and push your work where /ship can, open a GitHub pull request for your branch if…", source: "bundled skill", argumentHint: "[level] [pr] [+bot]" },
  { name: "ship:review", description: "Alias for /code-review", source: "built-in" },
  { name: "simplify", description: "Review the changed code for cleanup opportunities and apply the fixes", source: "bundled skill", argumentHint: "[target]" },
  { name: "skill-doctor", description: "Show what each of your skills costs in context and how often it gets used, so you can…", source: "built-in" },
  { name: "skills", description: "List available skills", source: "built-in" },
  { name: "slides", description: "Make a new presentation as a Claude Slides artifact filled from your brief, for example…", source: "bundled skill", argumentHint: "[brief]" },
  { name: "stats", description: "Alias for /usage", source: "built-in" },
  { name: "status", description: "Open the Settings interface on the Status tab, showing version, model, account, and…", source: "built-in" },
  { name: "statusline", description: "Configure Claude Code's status line", source: "built-in" },
  { name: "steward", description: "Watch your open GitHub pull request in this session and push fixes for review feedback…", source: "bundled skill", argumentHint: "[pr] [+bot]" },
  { name: "stickers", description: "Check Claude Code sticker availability", source: "built-in" },
  { name: "stop", description: "Stop the background session you're attached to, or the one you send it to as a peek…", source: "built-in" },
  { name: "subtask", description: "Spawn a forked subagent: a background subagent that inherits the full conversation and…", source: "built-in", argumentHint: "<task>" },
  { name: "tasks", description: "View and manage background work in the current session, including subagents that have…", source: "built-in" },
  { name: "team-onboarding", description: "Generate a team onboarding guide from your Claude Code usage history", source: "built-in" },
  { name: "teleport", description: "Pull a cloud session into this terminal", source: "built-in" },
  { name: "terminal-setup", description: "Install a Shift+Enter keybinding for newlines in VS Code, Cursor, Devin Desktop,…", source: "built-in" },
  { name: "theme", description: "Change the color theme", source: "built-in" },
  { name: "tui", description: "Set the terminal UI renderer and relaunch into it", source: "built-in", argumentHint: "[classic|fullscreen]" },
  { name: "ultrareview", description: "Run a deep, multi-agent code review in a cloud sandbox with ultrareview", source: "built-in", argumentHint: "[PR or branch]" },
  { name: "update-config", description: "Describe a settings change, such as allowing a command, setting an environment variable,…", source: "bundled skill", argumentHint: "[request]" },
  { name: "upgrade", description: "Open the upgrade page in your browser to switch to a higher plan tier", source: "built-in" },
  { name: "usage", description: "Show session cost, plan usage limits, and activity stats", source: "built-in" },
  { name: "usage-credits", description: "Configure usage credits, or request them from your admin, when you hit a limit", source: "built-in" },
  { name: "verify", description: "Confirm a code change does what it should by building your project's app, running it,…", source: "bundled skill" },
  { name: "voice", description: "Toggle voice dictation, or enable it in a specific mode", source: "built-in", argumentHint: "[hold|tap|off]" },
  { name: "web-setup", description: "Connect your GitHub account for cloud sessions using your local gh CLI credentials", source: "built-in" },
  { name: "whiteboard", description: "Make a new whiteboard from your brief as a Claude Whiteboards artifact, for example…", source: "bundled skill", argumentHint: "[brief]" },
  { name: "workflow-authoring", description: "Load the reference for writing dynamic workflow scripts: the script API, resume…", source: "bundled skill" },
  { name: "workflows", description: "Open the workflow progress view to watch, pause, resume, or save running and completed…", source: "built-in" },
]

export const CLAUDE_GOT6_COMMANDS: Readonly<Record<string, Got6Action>> = Object.fromEntries(
  CLAUDE_BUILT_INS.flatMap((command) => (command.got6 === undefined ? [] : [[command.name, command.got6]])),
)

// What Got6 does instead of sending this text to Claude; null sends it as typed.
export function claudeGot6Command(text: string): { action: Got6Action; arg: string | null } | null {
  const parts = commandParts(text)
  if (parts === null) return null
  const action = Object.hasOwn(CLAUDE_GOT6_COMMANDS, parts.name.toLowerCase()) ? CLAUDE_GOT6_COMMANDS[parts.name.toLowerCase()] : undefined
  return action === undefined ? null : { action, arg: parts.arg }
}

// Commands that only work in Claude's interactive screen, hidden even if the engine lists them. /btw is gone from Got6 and
// /artifacts is Got6's own.
export const CLAUDE_SCREEN_ONLY: readonly string[] = ["config", "login", "logout", "theme", "vim", "terminal-setup", "ide", "resume", "doctor", "permissions", "statusline", "voice", "help", "exit", "quit", "btw", "artifacts"]

// The engine's names that work here: well formed, not screen-only, each once, in the engine's order.
export function usableEngineNames(names: readonly string[]): string[] {
  const seen = new Set<string>()
  return names.flatMap((raw) => {
    const name = raw.replace(/^\//, "")
    const key = name.toLowerCase()
    if (!COMMAND_NAME.test(name) || CLAUDE_SCREEN_ONLY.includes(key) || seen.has(key)) return []
    seen.add(key)
    return [name]
  })
}

export function claudeConfigDir(env: Readonly<Record<string, string | undefined>>, homedir: string): string {
  const configDir = env.CLAUDE_CONFIG_DIR?.trim()
  return configDir ? configDir : path.join(homedir, ".claude")
}

// Built from one file's head; null when it is hidden from the user or has no usable name.
export function commandFromFile(text: string, fallbackName: string, source: string, namespace: string | null, skill: boolean): AgentCommand | null {
  const { fields, body } = parseFrontmatter(text)
  if (fields["user-invocable"] === "false") return null
  const ownName = skill && fields.name && COMMAND_NAME.test(fields.name) ? fields.name : fallbackName
  const name = namespace === null ? ownName : `${namespace}:${ownName}`
  if (!COMMAND_NAME.test(name)) return null
  const description = fields.description ? cleanText(fields.description) : firstLine(body)
  const argumentHint = cleanHint(fields["argument-hint"])
  return { name, description, source, ...(argumentHint === undefined ? {} : { argumentHint }) }
}

async function readCommands(dir: string, source: string, namespace: string | null): Promise<AgentCommand[]> {
  const files = await findFiles(dir, { depth: 3, limit: MAX_FILES_PER_SOURCE, wanted: (name) => name.toLowerCase().endsWith(".md") })
  const commands = await Promise.all(
    files.map(async (file) => {
      const text = await readHead(file)
      return text === null ? null : commandFromFile(text, path.basename(file, path.extname(file)), source, namespace, false)
    }),
  )
  return commands.filter((command) => command !== null)
}

async function readSkills(dir: string, source: string, namespace: string | null): Promise<AgentCommand[]> {
  const realDir = await realOrNull(dir)
  const files = await findFiles(dir, { depth: 1, limit: MAX_FILES_PER_SOURCE, wanted: (name) => name === "SKILL.md" })
  const skills = await Promise.all(
    files
      // Only <skill>/SKILL.md, never a SKILL.md lying in the skills folder itself.
      .filter((file) => path.dirname(file) !== realDir)
      .map(async (file) => {
        const text = await readHead(file)
        return text === null ? null : commandFromFile(text, path.basename(path.dirname(file)), source, namespace, true)
      }),
  )
  return skills.filter((skill) => skill !== null)
}

interface InstalledPlugin {
  name: string
  dir: string
}

// installed_plugins.json: { plugins: { "name@marketplace": [{ installPath }] } }, or one object per key in older files.
export function installedPluginPaths(text: string): InstalledPlugin[] {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return []
  }
  const plugins = isRecord(value) ? value.plugins : undefined
  if (!isRecord(plugins)) return []
  return Object.entries(plugins).flatMap(([key, entry]) => {
    const name = key.split("@")[0]
    const installs = Array.isArray(entry) ? entry : [entry]
    const install = installs.find((candidate) => isRecord(candidate) && typeof candidate.installPath === "string")
    return isRecord(install) && typeof install.installPath === "string" ? [{ name, dir: install.installPath }] : []
  })
}

// Installed plugins, from Claude Code's install list, else one folder per plugin in its cache.
async function installedPlugins(pluginsRoot: string): Promise<InstalledPlugin[]> {
  const realRoot = await realOrNull(pluginsRoot)
  if (realRoot === null) return []
  const listed = await readHead(path.join(realRoot, "installed_plugins.json"), MAX_INSTALLED_BYTES)
  const candidates = listed !== null ? installedPluginPaths(listed) : await cachedPlugins(realRoot)
  const inside = await Promise.all(
    candidates.slice(0, MAX_PLUGINS).map(async (plugin) => {
      const real = await realOrNull(plugin.dir)
      return real !== null && isWithin(realRoot, real) ? { name: plugin.name, dir: real } : null
    }),
  )
  return inside.filter((plugin) => plugin !== null)
}

// cache/<marketplace>/<plugin>/<version>/: the last version folder by name.
async function cachedPlugins(realRoot: string): Promise<InstalledPlugin[]> {
  const found: InstalledPlugin[] = []
  for (const marketplace of await subfolders(path.join(realRoot, "cache"))) {
    for (const plugin of await subfolders(marketplace)) {
      const version = (await subfolders(plugin)).at(-1)
      if (version !== undefined) found.push({ name: path.basename(plugin), dir: version })
      if (found.length >= MAX_PLUGINS) return found
    }
  }
  return found
}

async function subfolders(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((name) => path.join(dir, name))
  } catch {
    return []
  }
}

export function manifestName(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) && typeof value.name === "string" && value.name !== "" ? value.name : null
  } catch {
    return null
  }
}

// Components go under the manifest's name (https://code.claude.com/docs/en/plugins-reference), else the install name.
// A name Claude Code would refuse (":" or other odd characters) skips the plugin.
async function pluginNamespace(plugin: InstalledPlugin): Promise<string | null> {
  const real = await realOrNull(path.join(plugin.dir, ".claude-plugin", "plugin.json"))
  const text = real !== null && isWithin(plugin.dir, real) ? await readHead(real, MAX_MANIFEST_BYTES) : null
  const name = (text === null ? null : manifestName(text)) ?? plugin.name
  return COMMAND_NAME.test(name) && !name.includes(":") ? name : null
}

async function readPlugin(plugin: InstalledPlugin): Promise<AgentCommand[]> {
  const namespace = await pluginNamespace(plugin)
  if (namespace === null) return []
  const [commands, skills] = await Promise.all([
    readCommands(path.join(plugin.dir, "commands"), PLUGIN_SOURCE, namespace),
    readSkills(path.join(plugin.dir, "skills"), PLUGIN_SOURCE, namespace),
  ])
  return [...commands, ...skills]
}

// engineNames: what the engine's init event listed, or null before it has. With it only those commands are listed (plus
// Got6's own four); without it, the agent's own commands on disk and Got6's four.
export async function readClaudeCommands(configDir: string, cwd: string, engineNames: readonly string[] | null = null): Promise<AgentCommand[]> {
  const project = cwd === "" ? null : path.join(cwd, ".claude")
  const plugins = await installedPlugins(path.join(configDir, "plugins"))
  const groups = await Promise.all([
    project === null ? [] : readCommands(path.join(project, "commands"), "project", null),
    project === null ? [] : readSkills(path.join(project, "skills"), "project skill", null),
    readCommands(path.join(configDir, "commands"), "user", null),
    readSkills(path.join(configDir, "skills"), "user skill", null),
    ...plugins.map(readPlugin),
  ])
  const own = CLAUDE_BUILT_INS.filter((command) => command.got6 !== undefined)
  const disk = mergeCommands([own, ...groups])
  if (engineNames === null) return disk
  const known = mergeCommands([disk, CLAUDE_BUILT_INS])
  const listed = usableEngineNames(engineNames).map((name) => known.find((command) => command.name.toLowerCase() === name.toLowerCase()) ?? { name, description: "", source: "built-in" })
  return mergeCommands([own, listed])
}

export interface ClaudeCommandDeps {
  configDir: () => string
  now?: () => number
}

export function createClaudeCommands(deps: ClaudeCommandDeps): (cwd: string, engineNames?: readonly string[] | null) => Promise<AgentCommand[]> {
  const cache = createTimedCache<AgentCommand[]>(CACHE_MS, deps.now)
  return (cwd, engineNames = null) => {
    const configDir = deps.configDir()
    return cache.get(`${configDir}\n${cwd}\n${engineNames === null ? "-" : engineNames.join(",")}`, () => readClaudeCommands(configDir, cwd, engineNames))
  }
}

export const listClaudeCommands = createClaudeCommands({ configDir: () => claudeConfigDir(process.env, os.homedir()) })
