import { execFile } from "node:child_process"

// What is running on this machine: processes with parent and start time, and who listens on which TCP port.
// Commands run with argument arrays, never through a shell, and take no outside input.

export interface ProcInfo {
  pid: number
  ppid: number
  // Start time in ms, cut to whole seconds so both lists agree on it.
  startMs: number
  name: string
  command: string
}
export interface PortInfo {
  pid: number
  port: number
}
export interface ProcessTools {
  // null when the list cannot be read.
  processes(): Promise<ProcInfo[] | null>
  ports(): Promise<PortInfo[]>
}

const wholeSeconds = (ms: number): number => Math.floor(ms / 1000) * 1000

function nameOf(command: string): string {
  const first = (/^"([^"]+)"/.exec(command) ?? /^(\S+)/.exec(command))?.[1] ?? ""
  return first.split(/[\\/]/).pop() ?? first
}

// Lines of: pid TAB parent TAB start in ms TAB name TAB command.
export function parseWindowsProcesses(text: string): ProcInfo[] {
  const out: ProcInfo[] = []
  for (const line of text.split(/\r?\n/)) {
    const [pid, ppid, start, name, ...rest] = line.split("\t")
    const [p, pp, ms] = [Number(pid), Number(ppid), Number(start)]
    if (![p, pp, ms].every(Number.isFinite) || p <= 0 || name === undefined) continue
    out.push({ pid: p, ppid: pp, startMs: wholeSeconds(ms), name, command: rest.join("\t").trim() || name })
  }
  return out
}

// ps -axo pid=,ppid=,lstart=,args=
export function parseUnixProcesses(text: string): ProcInfo[] {
  const out: ProcInfo[] = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+\d\d:\d\d:\d\d\s+\d{4})\s+(.*)$/.exec(line)
    if (!match) continue
    const ms = Date.parse(match[3])
    if (!Number.isFinite(ms)) continue
    out.push({ pid: Number(match[1]), ppid: Number(match[2]), startMs: wholeSeconds(ms), name: nameOf(match[4]), command: match[4].trim() })
  }
  return out
}

// netstat -ano: "  TCP  0.0.0.0:5173  0.0.0.0:0  LISTENING  1234"
export function parseNetstat(text: string): PortInfo[] {
  const out: PortInfo[] = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i.exec(line)
    if (match) out.push({ pid: Number(match[3]), port: Number(match[2]) })
  }
  return out
}

// lsof -F pn: "p123" then "n*:5173" lines for that process.
export function parseLsof(text: string): PortInfo[] {
  const out: PortInfo[] = []
  let pid = 0
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("p")) pid = Number(line.slice(1))
    else if (line.startsWith("n") && pid > 0) {
      const port = Number(line.slice(line.lastIndexOf(":") + 1))
      if (Number.isInteger(port) && port > 0) out.push({ pid, port })
    }
  }
  return out
}

// A fixed script; the start time comes out as Unix ms.
const WINDOWS_SCRIPT =
  "Get-CimInstance Win32_Process | ForEach-Object { $ms = if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 }; ($_.ProcessId, $_.ParentProcessId, $ms, $_.Name, ($_.CommandLine -replace '[\\r\\n\\t]+', ' ')) -join \"`t\" }"

export function run(file: string, args: readonly string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, [...args], { windowsHide: true, timeout: 20_000, maxBuffer: 32 * 1024 * 1024, encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }, (error, stdout) => resolve(error && stdout === "" ? null : stdout))
  })
}

export function realProcessTools(platform: NodeJS.Platform = process.platform): ProcessTools {
  if (platform === "win32") {
    return {
      processes: async () => {
        const text = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_SCRIPT])
        return text === null ? null : parseWindowsProcesses(text)
      },
      ports: async () => parseNetstat((await run("netstat.exe", ["-ano", "-p", "TCP"])) ?? ""),
    }
  }
  return {
    processes: async () => {
      const text = await run("ps", ["-axo", "pid=,ppid=,lstart=,args="])
      return text === null ? null : parseUnixProcesses(text)
    },
    ports: async () => parseLsof((await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"])) ?? ""),
  }
}
