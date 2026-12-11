import { stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { COMMAND_NAME, commandParts, type AgentCommand, type Got6Action } from "../../../shared/agentCommand.js"
import { cleanHint, cleanText, createTimedCache, findFiles, firstLine, mergeCommands, parseFrontmatter, readHead, realOrNull } from "../../agentCommands.js"
import { parseSkillMeta } from "../../gates/gateDetect.js"
import { findSkill, listSkillFiles, type InstalledSkill } from "../../skillFinder.js"

// OpenAI Codex's skills as Got6's "/" commands (beta, untested with the real CLI). Read only, never run.
// https://learn.chatgpt.com/docs/skills: skills live in .agents/skills in the working folder and each folder above it up to
// the repo's top, and in ~/.agents/skills for the user. Codex runs one when the text names it as "$name"; Got6 sends
// "/name" that way (codexInputText). Codex's own slash commands are for its terminal UI and are not listed, except the ones
// Got6 does itself.

const CACHE_MS = 60_000
const MAX_FILES_PER_SOURCE = 200
// Folders walked up from the working folder looking for the repo's top.
const MAX_UP = 12

export const CODEX_BUILT_INS: readonly AgentCommand[] = [
  { name: "model", description: "Switch the model with Got6's switch, when the agent is idle", source: "built-in", argumentHint: "[model]", got6: "model" },
  { name: "new", description: "Start a new conversation; Got6 starts the agent fresh", source: "built-in", warning: "Starts fresh: the agent forgets this conversation.", got6: "fresh" },
]

const CODEX_GOT6_COMMANDS: Readonly<Record<string, Got6Action>> = { ...Object.fromEntries(CODEX_BUILT_INS.flatMap((command) => (command.got6 === undefined ? [] : [[command.name, command.got6]]))), clear: "fresh" }

export function codexGot6Command(text: string): { action: Got6Action; arg: string | null } | null {
  const parts = commandParts(text)
  if (parts === null) return null
  const name = parts.name.toLowerCase()
  const action = Object.hasOwn(CODEX_GOT6_COMMANDS, name) ? CODEX_GOT6_COMMANDS[name] : undefined
  return action === undefined ? null : { action, arg: parts.arg }
}

// One line starting with "/name": a skill, sent as "$name".
export function codexIsRawCommand(text: string): boolean {
  return /^\/[A-Za-z0-9][A-Za-z0-9_.:-]*(?:[ \t][^\r\n]*)?$/.test(text.trim())
}

export function skillFromFile(text: string, folderName: string, source: string): AgentCommand | null {
  const { fields, body } = parseFrontmatter(text)
  const name = fields.name && COMMAND_NAME.test(fields.name) ? fields.name : folderName
  if (!COMMAND_NAME.test(name)) return null
  const description = fields.description ? cleanText(fields.description) : firstLine(body)
  const argumentHint = cleanHint(fields["argument-hint"])
  return { name, description, source, ...(argumentHint === undefined ? {} : { argumentHint }) }
}

async function readSkills(dir: string, source: string): Promise<AgentCommand[]> {
  const realDir = await realOrNull(dir)
  if (realDir === null) return []
  const files = await findFiles(dir, { depth: 1, limit: MAX_FILES_PER_SOURCE, wanted: (name) => name === "SKILL.md" })
  const skills = await Promise.all(
    files
      .filter((file) => path.dirname(file) !== realDir)
      .map(async (file) => {
        const text = await readHead(file)
        return text === null ? null : skillFromFile(text, path.basename(path.dirname(file)), source)
      }),
  )
  return skills.filter((skill) => skill !== null)
}

async function exists(target: string): Promise<boolean> {
  return (await stat(target).catch(() => null)) !== null
}

// The working folder and each one above it, up to the first that holds .git (the repo's top), or the working folder alone.
export async function projectFolders(cwd: string): Promise<string[]> {
  const folders: string[] = []
  let folder = path.resolve(cwd)
  for (let step = 0; step < MAX_UP; step++) {
    folders.push(folder)
    if (await exists(path.join(folder, ".git"))) return folders
    const parent = path.dirname(folder)
    if (parent === folder) break
    folder = parent
  }
  return [path.resolve(cwd)]
}

export async function readCodexCommands(home: string, cwd: string): Promise<AgentCommand[]> {
  const project = cwd === "" ? [] : await projectFolders(cwd)
  const groups = await Promise.all([...project.map((folder) => readSkills(path.join(folder, ".agents", "skills"), "project skill")), readSkills(path.join(home, ".agents", "skills"), "user skill")])
  return mergeCommands([CODEX_BUILT_INS, ...groups])
}

export function createCodexCommands(deps: { home: () => string; now?: () => number }): (cwd: string) => Promise<AgentCommand[]> {
  const cache = createTimedCache<AgentCommand[]>(CACHE_MS, deps.now)
  return (cwd) => {
    const home = deps.home()
    return cache.get(`${home}\n${cwd}`, () => readCodexCommands(home, cwd))
  }
}

export const listCodexCommands = createCodexCommands({ home: () => os.homedir() })

// A user skill by name, as the text that runs it.
export function codexSkillCommand(home: string): (name: string) => Promise<string | null> {
  return async (name) => ((await findSkill(name, { direct: [path.join(home, ".agents", "skills")], nested: [] })) === null ? null : `/${name}`)
}

// The user's skills by what their SKILL.md declares.
export function codexListSkills(home: string): () => Promise<InstalledSkill[]> {
  return async () => {
    const files = await listSkillFiles({ direct: [path.join(home, ".agents", "skills")], nested: [] })
    const skills: InstalledSkill[] = []
    for (const entry of files) {
      const meta = parseSkillMeta((await readHead(entry.file, 8 * 1024)) ?? "")
      if (meta !== null) skills.push({ ...meta, command: `/${meta.name}` })
    }
    return skills
  }
}
