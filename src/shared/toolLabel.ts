// A tool call as a short plain phrase for a permission card: "save a Slack draft to Tiago Ling".
// The tool name is only a string; input values are untrusted, so they are shown as cut plain text. Agent-neutral.

const MAX_VALUE = 60

// One input value as safe plain text: no control characters or newlines, no angle brackets, cut at ~60 characters.
export function plainValue(value: unknown): string {
  if (typeof value !== "string") return ""
  const text = value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/[<>]/g, "").replace(/\s+/g, " ").trim()
  return text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE - 1).trimEnd()}…` : text
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// The input of a call from a card's shown text: the whole JSON, or a naming line, a blank line, then the JSON. Anything else: none.
export function inputFromDescription(description: string): Record<string, unknown> | undefined {
  const text = description.trim()
  const starts = [0]
  const gap = text.indexOf("\n\n")
  if (gap >= 0) starts.push(gap + 2)
  for (const start of starts) {
    if (text[start] !== "{") continue
    try {
      const parsed: unknown = JSON.parse(text.slice(start))
      if (isRecord(parsed)) return parsed
    } catch {
      // Not JSON (cut, or plain text): try the next start.
    }
  }
  return undefined
}

function field(input: Record<string, unknown> | undefined, keys: readonly string[]): string {
  if (input === undefined) return ""
  for (const key of keys) {
    const raw = input[key]
    const value = plainValue(Array.isArray(raw) ? raw.find((item) => typeof item === "string") : raw)
    if (value !== "") return value
  }
  return ""
}

const baseName = (path: string): string => path.split(/[\\/]/).filter((part) => part !== "").pop() ?? path
const withTarget = (verb: string, target: string): string => (target === "" ? verb : `${verb} to ${target}`)
const isOpaqueId = (value: string): boolean => /^[A-Z][A-Z0-9]{8,}$/.test(value)

function host(url: string): string {
  try {
    return plainValue(new URL(url).hostname)
  } catch {
    return ""
  }
}

function builtIn(toolName: string, input: Record<string, unknown> | undefined): string | undefined {
  const path = field(input, ["file_path", "notebook_path", "path"])
  const file = path === "" ? "" : baseName(path)
  switch (toolName) {
    case "Bash":
    case "Command": {
      const first = field(input, ["command"]).split(" ")[0] ?? ""
      return first === "" ? "run a command" : `run a command (${first})`
    }
    // The lead's run_command: its card shows the program and every argument.
    case "Run command":
      return "run a command"
    case "Edit":
    case "MultiEdit":
    case "Write":
      return file === "" ? "edit a file" : `edit ${file}`
    case "File change":
      return "change files"
    case "NotebookEdit":
      return file === "" ? "edit a notebook" : `edit ${file}`
    case "Read":
      return file === "" ? "read a file" : `read ${file}`
    case "Glob":
    case "Grep":
      return "search the files"
    case "WebFetch": {
      const name = host(field(input, ["url"]))
      return name === "" ? "open a web page" : `open ${name}`
    }
    case "WebSearch": {
      const query = field(input, ["query"])
      return query === "" ? "search the web" : `search the web for ${query}`
    }
    case "Task":
    case "Agent":
      return "start a helper"
    default:
      return undefined
  }
}

const words = (text: string): string => text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-\s]+/g, " ").trim().toLowerCase()
const title = (text: string): string => words(text).replace(/\b[a-z]/g, (letter) => letter.toUpperCase())

const TARGET_KEYS = ["recipient_name", "user_name", "recipient", "to", "channel_name", "channel"] as const

// Known verbs, by the server's name and the tool's name with underscores and case dropped ("slacksendmessagedraft").
function knownMcp(server: string, tool: string, input: Record<string, unknown> | undefined): string | undefined {
  const s = server.toLowerCase()
  const key = tool.toLowerCase().replace(/[_\-\s]/g, "")
  const target = (): string => {
    const value = field(input, TARGET_KEYS)
    return isOpaqueId(value) ? "" : value
  }
  if (s.includes("slack")) {
    if (key === "slacksendmessagedraft") return withTarget("save a Slack draft", target())
    if (key === "slacksendmessage") return withTarget("send a Slack message", target())
    if (key === "slackschedulemessage") return withTarget("schedule a Slack message", target())
  }
  if (s.includes("mail")) {
    if (key === "createdraft") return withTarget("save an email draft", target())
    if (key === "sendmessage" || key === "send") return withTarget("send an email", target())
  }
  if (s.includes("atlassian") || s.includes("jira") || s.includes("confluence")) {
    if (key === "createjiraissue") return "create a Jira issue"
    if (key === "editjiraissue") return "update a Jira issue"
    if (key === "createconfluencepage") return "create a Confluence page"
    if (key === "updateconfluencepage") return "update a Confluence page"
  }
  return undefined
}

// What the call does, to follow "<agent> wants to": "run a command (git)", "use Slack: read channel".
export function toolLabel(toolName: string, input?: Record<string, unknown>): string {
  const name = plainValue(toolName)
  const own = builtIn(name, input)
  if (own !== undefined) return own
  // "mcp__<server>__<tool>"; the server's "claude_ai_" prefix is only how one product lists it.
  const match = /^mcp__(.+?)__(.+)$/.exec(name)
  if (match !== null) {
    const server = (match[1] ?? "").replace(/^claude_ai_/, "")
    const tool = match[2] ?? ""
    const known = knownMcp(server, tool, input)
    if (known !== undefined) return known
    const toolWords = words(tool)
    return `use ${title(server)}${toolWords === "" ? "" : `: ${toolWords}`}`
  }
  return name === "" ? "use a tool" : `use ${name}`
}
