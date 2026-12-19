// Which shell commands are "heavy" (test runs, builds, typecheck, installs), from the command text alone. Agent-neutral and pure.
// A command is heavy when one of its parts (split on ; && || | & and newlines, outside quotes) starts with a known heavy program,
// after env assignments and wrappers like time. Text that only mentions one (echo, git commit -m, grep) is not heavy.

const MAX_LABEL = 80
const MAX_DEPTH = 2

const JS_MANAGERS = new Set(["pnpm", "npm", "yarn", "bun"])
const JS_RUNNERS = new Set(["npx", "pnpx", "bunx"])
// Scripts every project names the same way; "test:server" and "build:web" count too.
const HEAVY_SCRIPT = /^(test|tests|build|typecheck|type-check|check-types|compile|e2e|ci)(:|$)/
const JS_INSTALLS = new Set(["install", "i", "ci", "add", "update", "up", "upgrade", "rebuild", "dedupe"])
const JS_DIRECT = new Set(["test", "t", "tst"])
// Flags of the package managers that take a value as the next word.
const VALUE_FLAGS = new Set(["--filter", "-f", "-c", "--dir", "--prefix", "-w", "--workspace", "--cwd", "--registry"])
const JS_TOOLS = new Set(["vitest", "jest", "mocha", "ava", "webpack", "rollup", "tsup", "electron-builder", "turbo"])
const WRAPPERS = new Set(["time", "env", "nice", "cross-env", "call", "exec", "command", "start"])
const SHELLS = new Set(["bash", "sh", "zsh", "cmd", "powershell", "pwsh"])

export function splitParts(command: string): string[] {
  const parts: string[] = []
  let current = ""
  let quote: string | null = null
  for (let at = 0; at < command.length; at++) {
    const ch = command[at] ?? ""
    if (quote !== null) {
      if (ch === quote) quote = null
      current += ch
    } else if (ch === "'" || ch === '"') {
      quote = ch
      current += ch
    } else if (ch === ";" || ch === "&" || ch === "|" || ch === "\n" || ch === "\r") {
      parts.push(current)
      current = ""
    } else current += ch
  }
  parts.push(current)
  return parts.map((part) => part.trim()).filter((part) => part !== "")
}

export function words(text: string): string[] {
  return text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []
}

export function programName(word: string): string {
  const base = word.replace(/^["'(]+|["')]+$/g, "").split(/[\\/]/).pop() ?? ""
  return base.toLowerCase().replace(/\.(cmd|exe|bat|ps1)$/, "")
}

export function withoutWrappers(list: string[]): string[] {
  let at = 0
  while (at < list.length) {
    const word = list[at] ?? ""
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word) || WRAPPERS.has(programName(word))) at++
    else break
  }
  return list.slice(at)
}

// The first word that is not a flag, skipping the value of flags that take one.
function firstOperand(rest: string[]): { word: string; after: string[] } | null {
  for (let at = 0; at < rest.length; at++) {
    const word = rest[at] ?? ""
    if (!word.startsWith("-")) return { word: word.toLowerCase(), after: rest.slice(at + 1) }
    if (VALUE_FLAGS.has(word.toLowerCase())) at++
  }
  return null
}

function jsToolHeavy(tool: string, after: string[]): boolean {
  if (tool === "tsc") return !after.some((word) => /^(-v|--version|-h|--help)$/.test(word))
  if (tool === "vite" || tool === "next" || tool === "ng") return after[0]?.toLowerCase() === "build"
  if (tool === "playwright") return after[0]?.toLowerCase() === "test"
  if (tool === "cypress") return after[0]?.toLowerCase() === "run"
  if (tool === "turbo") return ["run", "build", "test"].includes(after[0]?.toLowerCase() ?? "")
  return JS_TOOLS.has(tool)
}

function managerHeavy(rest: string[]): boolean {
  const first = firstOperand(rest)
  if (first === null) return false
  if (first.word === "run" || first.word === "run-script") {
    const script = firstOperand(first.after)
    return script !== null && HEAVY_SCRIPT.test(script.word)
  }
  if (first.word === "exec" || first.word === "dlx" || first.word === "x") {
    const tool = firstOperand(first.after)
    return tool !== null && jsToolHeavy(programName(tool.word), tool.after)
  }
  return JS_DIRECT.has(first.word) || JS_INSTALLS.has(first.word) || HEAVY_SCRIPT.test(first.word)
}

function otherHeavy(program: string, rest: string[]): boolean {
  const sub = (rest.find((word) => !word.startsWith("-")) ?? "").toLowerCase()
  switch (program) {
    case "cargo":
      return ["build", "test", "check", "clippy", "bench", "install", "doc"].includes(sub)
    case "go":
      return ["build", "test", "vet", "install"].includes(sub)
    case "dotnet":
      return ["build", "test", "restore", "publish", "pack"].includes(sub)
    case "swift":
      return sub === "build" || sub === "test"
    case "mvn":
    case "mvnw":
      return rest.some((word) => /^(clean|compile|test|package|verify|install)$/i.test(word))
    case "gradle":
    case "gradlew":
      return rest.some((word) => /^(build|test|assemble|check|clean|install)$/i.test(word))
    case "pytest":
    case "py.test":
    case "msbuild":
      return true
    case "python":
    case "python3":
    case "py": {
      const mod = rest.indexOf("-m")
      const name = mod === -1 ? "" : (rest[mod + 1] ?? "").toLowerCase()
      return name === "pytest" || (name === "pip" && rest[mod + 2]?.toLowerCase() === "install")
    }
    case "pip":
    case "pip3":
    case "bundle":
    case "composer":
    case "poetry":
      return sub === "install"
    case "uv":
      return sub === "sync" || (sub === "pip" && rest.some((word) => word.toLowerCase() === "install"))
    case "docker":
      return sub === "build" || (sub === "compose" && rest.some((word) => word.toLowerCase() === "build"))
    default:
      return false
  }
}

function partIsHeavy(part: string, depth: number): boolean {
  const list = withoutWrappers(words(part.replace(/^[\s(]+/, "")))
  const first = list[0]
  if (first === undefined) return false
  const program = programName(first)
  const rest = list.slice(1)
  if (SHELLS.has(program)) {
    const flag = rest.findIndex((word) => /^(-c|-command|\/c)$/i.test(word))
    const inner = flag === -1 ? undefined : rest.slice(flag + 1).join(" ").replace(/^["']|["']$/g, "")
    return inner !== undefined && depth < MAX_DEPTH && heavyPart(inner, depth + 1) !== null
  }
  if (JS_MANAGERS.has(program)) return managerHeavy(rest)
  if (JS_RUNNERS.has(program)) {
    const tool = firstOperand(rest)
    return tool !== null && jsToolHeavy(programName(tool.word), tool.after)
  }
  if (jsToolHeavy(program, rest)) return true
  return otherHeavy(program, rest)
}

function heavyPart(command: string, depth: number): string | null {
  return splitParts(command).find((part) => partIsHeavy(part, depth)) ?? null
}

// The first heavy part of the command, trimmed and cut for display; null when none is heavy.
export function heavySegment(command: string): string | null {
  const part = heavyPart(command, 0)
  return part === null ? null : part.replace(/\s+/g, " ").slice(0, MAX_LABEL)
}

export function isHeavyCommand(command: string): boolean {
  return heavyPart(command, 0) !== null
}
