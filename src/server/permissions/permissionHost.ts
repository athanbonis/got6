import { randomBytes } from "node:crypto"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { GOT6_MCP_TOKEN_ENV, type HeadlessPermissions, type PermissionAsk } from "../engine/headless.js"
import { PERMISSION_TIMEOUT_MS, type PermissionOutcome, type PermissionRequests } from "./permissions.js"
import { safeEqual } from "../core/tokens.js"

// Lets each agent run reach Got6's permission endpoint with a token of its own.
// The token is only in memory and in that run's environment; the config file the agent loads holds a ${VARIABLE}
// reference to it, never the token. Got6 never sees or passes the agent's login.
const TOKEN_PLACEHOLDER = `\${${GOT6_MCP_TOKEN_ENV}}`

export const UNREADABLE_REQUEST = "Got6 could not read this request, so it was denied."
const CLOSED_CHANNEL = "The agent was stopped, so it was denied."
const RUNS_FOLDER = "engine-runs"
// Longer than Got6's own wait, so Got6's timeout (a deny) always answers first.
const AGENT_WAIT_MARGIN_MS = 60_000

export interface PermissionChannel {
  // The config file to give the agent; it holds the token. Empty when the run has no prompt tool (no file is written).
  configFile: string
  // Got6's MCP endpoint and this run's token, for an agent that reaches the endpoint without a config file.
  url?: string
  token?: string
  // Asks the owner directly, for an agent that asks in its own protocol; denies once the channel is closed.
  ask?(ask: PermissionAsk): Promise<PermissionOutcome>
  // Denies what is waiting and refuses the token from now on.
  close(): void
}

export interface PermissionHost {
  // null when Got6 cannot take requests yet (not listening) or the file cannot be written.
  // permissions: the agent's MCP prompt tool; null when it asks another way (through ask) and only uses Got6's other MCP tools.
  open(paneId: string, permissions: HeadlessPermissions | null, onChange: (waiting: number) => void): PermissionChannel | null
}

export interface PermissionEndpoint {
  // The tool call for the run holding this token; null for an unknown or closed token.
  find(token: string): ((args: unknown) => Promise<string>) | null
  // The agent an open run's token belongs to; null for an unknown or closed token.
  paneOf?(token: string): string | null
}

export interface PermissionTokens {
  // The open runs' tokens, so they can be kept out of logs.
  tokens(): string[]
}

export interface PrivateFiles {
  write(file: string, text: string): void
  remove(file: string): void
  // Removes the folder's leftovers from an earlier run of Got6.
  clear(dir: string): void
}

const REAL_FILES: PrivateFiles = {
  write(file, text) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text, { mode: 0o600 })
  },
  remove(file) {
    rmSync(file, { force: true })
  },
  clear(dir) {
    rmSync(dir, { recursive: true, force: true })
  },
}

export interface PermissionHostDeps {
  requests: PermissionRequests
  dir: string
  // The endpoint's full URL once Got6 listens; null before.
  url: () => string | null
  files?: PrivateFiles
  newToken?: () => string
  timeoutMs?: number
  // Told each answered request, for the agent's "What it did" log.
  answered?: (paneId: string, ask: PermissionAsk, outcome: PermissionOutcome) => void
  // Allows a request without asking the owner: the reason it is allowed, or null to ask as usual. A failure asks.
  autoAllow?: (paneId: string, ask: PermissionAsk) => Promise<string | null>
}

interface Channel {
  token: string
  paneId: string
  permissions: HeadlessPermissions | null
  onChange: (waiting: number) => void
  open: boolean
}

export function createPermissionHost(deps: PermissionHostDeps): PermissionHost & PermissionEndpoint & PermissionTokens {
  const files = deps.files ?? REAL_FILES
  const newToken = deps.newToken ?? (() => randomBytes(32).toString("hex"))
  const timeoutMs = deps.timeoutMs ?? PERMISSION_TIMEOUT_MS
  const folder = path.join(deps.dir, RUNS_FOLDER)
  const channels = new Set<Channel>()
  files.clear(folder)

  deps.requests.onChange((paneId, waiting) => {
    for (const channel of channels) if (channel.paneId === paneId && channel.open) channel.onChange(waiting)
  })

  return {
    open(paneId, permissions, onChange) {
      const url = deps.url()
      if (url === null) return null
      const token = newToken()
      const configFile = permissions === null ? "" : path.join(folder, `${randomBytes(8).toString("hex")}.json`)
      if (permissions !== null) {
        try {
          // The file names the variable, not the token: the run gets the token in its environment (see processEngine).
          files.write(configFile, permissions.config(url, TOKEN_PLACEHOLDER, timeoutMs + AGENT_WAIT_MARGIN_MS))
        } catch {
          return null
        }
      }
      const channel: Channel = { token, paneId, permissions, onChange, open: true }
      channels.add(channel)
      return {
        configFile,
        url,
        token,
        ask: (ask) => askOwner(channel, ask),
        close() {
          if (!channel.open) return
          channel.open = false
          channels.delete(channel)
          deps.requests.cancel(paneId)
          if (configFile === "") return
          try {
            files.remove(configFile)
          } catch {
            // A leftover is cleared at the next start; its token is refused already.
          }
        },
      }
    },
    tokens: () => [...channels].map((channel) => channel.token),
    paneOf(token) {
      return [...channels].find((candidate) => candidate.open && safeEqual(token, candidate.token))?.paneId ?? null
    },
    // Only a run with a prompt tool has one to call.
    find(token) {
      const channel = [...channels].find((candidate) => safeEqual(token, candidate.token))
      const permissions = channel?.permissions ?? null
      if (!channel || permissions === null) return null
      return async (args) => {
        const ask = permissions.parse(args)
        if (ask === null) return permissions.answer(false, UNREADABLE_REQUEST)
        const outcome = await askOwner(channel, ask)
        return permissions.answer(outcome.allow, outcome.reason)
      }
    },
  }

  async function askOwner(channel: Channel, ask: PermissionAsk): Promise<PermissionOutcome> {
    if (!channel.open) return { allow: false, reason: CLOSED_CHANNEL }
    // Without the rule, the request is queued in this same tick.
    const why = deps.autoAllow ? await deps.autoAllow(channel.paneId, ask).catch(() => null) : null
    const outcome = typeof why === "string" ? { allow: true, reason: why } : await deps.requests.ask(channel.paneId, ask)
    try {
      deps.answered?.(channel.paneId, ask, outcome)
    } catch {
      // The log must never keep an answer from its agent.
    }
    return outcome
  }
}
