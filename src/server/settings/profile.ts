import { lstat, mkdir, readlink } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { isAvatarChoice, type AvatarChoice } from "../../shared/avatars.js"
import { checkDisplayName } from "../../shared/displayName.js"
import { isRecord } from "../../shared/guards.js"
import { isRemotePath, readBoundedFile, readOptional, writeAtomically } from "../core/folders.js"

export interface Me {
  displayName: string
  // null shows my initials.
  avatar: AvatarChoice | null
}

export interface Profile {
  me(): Me
  // null forgets the saved name, so the default shows again.
  setDisplayName(name: string | null): Promise<void>
  setAvatar(avatar: AvatarChoice | null): Promise<void>
  // True once a name or avatar was saved.
  hasSaved(): boolean
}

export interface ProfileOptions {
  readGitConfig?: () => Promise<string | null>
  userName?: () => string
  timeoutMs?: number
}

const PROFILE_FILE = "profile.json"
const FALLBACK_NAME = "You"
const MAX_GITCONFIG_BYTES = 64 * 1024
const GITCONFIG_TIMEOUT_MS = 1000
export const MAX_LINK_HOPS = 8
const SECTION = /^\[\s*([^\]\s"]+)\s*("[^"]*")?\s*\]/
const NAME_KEY = /^name\s*=(.*)$/i

export function readGitConfigFile(file: string): Promise<string | null> {
  return readBoundedFile(file, MAX_GITCONFIG_BYTES)
}

export interface LinkFs {
  lstat(file: string): Promise<{ isSymbolicLink(): boolean }>
  readlink(file: string): Promise<string>
}

const NODE_LINK_FS: LinkFs = { lstat, readlink }

// Follows symlinks by hand, so a link to a share is refused before anything opens it.
export async function localGitConfigPath(file: string, linkFs: LinkFs = NODE_LINK_FS): Promise<string | null> {
  let current = file
  for (let hop = 0; hop <= MAX_LINK_HOPS; hop++) {
    if (isRemotePath(current)) return null
    const info = await linkFs.lstat(current).catch(() => null)
    if (!info) return null
    if (!info.isSymbolicLink()) return current
    const target = await linkFs.readlink(current).catch(() => null)
    // Checked before resolving too: on POSIX path.resolve folds a leading // into /.
    if (target === null || isRemotePath(target)) return null
    current = path.resolve(path.dirname(current), target)
  }
  return null
}

async function readHomeGitConfig(): Promise<string | null> {
  const file = await localGitConfigPath(path.join(os.homedir(), ".gitconfig"))
  return file === null ? null : readGitConfigFile(file)
}

// Quotes, backslash escapes and trailing # or ; comments, as git reads a value.
function configValue(raw: string): string {
  let value = ""
  let quoted = false
  for (let index = 0; index < raw.length; index++) {
    const char = raw[index]
    if (char === "\\" && index + 1 < raw.length) {
      const next = raw[++index]
      value += next === "n" ? "\n" : next === "t" ? "\t" : next
    } else if (char === '"') quoted = !quoted
    else if (!quoted && (char === "#" || char === ";")) break
    else value += char
  }
  return value.trim()
}

// user.name from a git config file's text; only the plain [user] section counts.
export function gitUserName(config: string): string | null {
  let inUser = false
  let name: string | null = null
  for (const rawLine of config.split(/\r?\n/)) {
    const line = rawLine.trim()
    const section = SECTION.exec(line)
    if (section) {
      inUser = section[1].toLowerCase() === "user" && section[2] === undefined
      continue
    }
    if (line.startsWith("[")) inUser = false
    if (!inUser) continue
    const entry = NAME_KEY.exec(line)
    if (entry) name = configValue(entry[1])
  }
  return name === "" ? null : name
}

export function defaultDisplayName(gitName: string | null, userName: () => string): string {
  const fromGit = gitName === null ? null : checkDisplayName(gitName)
  if (fromGit !== null) return fromGit
  try {
    return checkDisplayName(userName()) ?? FALLBACK_NAME
  } catch {
    return FALLBACK_NAME
  }
}

async function readGitNameWithin(read: () => Promise<string | null>, timeoutMs: number): Promise<string | null> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  try {
    const config = await Promise.race([read().catch(() => null), timeout])
    return config === null ? null : gitUserName(config)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

interface Saved {
  displayName: string | null
  avatar: AvatarChoice | null
}

const NOTHING_SAVED: Saved = { displayName: null, avatar: null }

function parseSaved(raw: string | null): Saved {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!isRecord(parsed)) return NOTHING_SAVED
    return {
      displayName: typeof parsed.displayName === "string" ? checkDisplayName(parsed.displayName) : null,
      avatar: isAvatarChoice(parsed.avatar) ? parsed.avatar : null,
    }
  } catch {
    return NOTHING_SAVED
  }
}

function savedJson(saved: Saved): string {
  return JSON.stringify({
    ...(saved.displayName === null ? {} : { displayName: saved.displayName }),
    ...(saved.avatar === null ? {} : { avatar: saved.avatar }),
  })
}

export async function openProfile(dir: string, options: ProfileOptions = {}): Promise<Profile> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, PROFILE_FILE)
  const readGitConfig = options.readGitConfig ?? readHomeGitConfig
  const gitName = await readGitNameWithin(readGitConfig, options.timeoutMs ?? GITCONFIG_TIMEOUT_MS)
  const fallback = defaultDisplayName(gitName, options.userName ?? (() => os.userInfo().username))
  let saved = parseSaved(await readOptional(file))

  let queue: Promise<unknown> = Promise.resolve()
  const update = (change: Partial<Saved>): Promise<void> => {
    const write = async (): Promise<void> => {
      const next = { ...saved, ...change }
      await writeAtomically(file, savedJson(next))
      saved = next
    }
    const next = queue.then(write)
    queue = next.catch(() => undefined)
    return next
  }
  return {
    me: () => ({ displayName: saved.displayName ?? fallback, avatar: saved.avatar }),
    setDisplayName: (displayName) => update({ displayName }),
    setAvatar: (avatar) => update({ avatar }),
    hasSaved: () => saved.displayName !== null || saved.avatar !== null,
  }
}
