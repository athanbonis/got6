// The short, plain reason an install did not end with the tool found. Pure.

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g
const MAX_LINE = 160
const NETWORK = /could not resolve host|failed to connect|network is unreachable|connection (?:refused|timed out)|curl: \((?:5|6|7|28|35|52|56)\)|wget: unable|unable to resolve|getaddrinfo|ENOTFOUND/i
// curl: (22) is an HTTP error (a 403, a 404): the download failed, but not for the network.
const HTTP = /curl: \(22\)/i
const DENIED = /permission denied|EACCES|operation not permitted|access is denied/i

// Output as plain text: colour codes and control characters out, a carriage return starts the line over.
export function plainOutput(raw: string): string {
  return raw
    .replace(ANSI, "")
    .split("\n")
    .map((line) => line.split("\r").filter((part) => part !== "").pop() ?? "")
    .join("\n")
    .replace(CONTROL, "")
}

export function lastLine(output: string): string {
  const lines = plainOutput(output)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
  const line = lines[lines.length - 1] ?? ""
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 3)}...` : line
}

export interface Ending {
  code: number | null
  // Why the program could not start at all (a spawn error code).
  error: string | null
  stopped: "cancel" | "timeout" | null
  output: string
  label: string
  timeoutMinutes: number
}

export function installReason(ending: Ending): string {
  if (ending.stopped === "cancel") return "You stopped it."
  if (ending.stopped === "timeout") return `It took longer than ${ending.timeoutMinutes} minutes, so it was stopped.`
  if (ending.error !== null) return `The installer could not start (${ending.error}).`
  const text = plainOutput(ending.output)
  if (NETWORK.test(text)) return "The download failed. Check your network."
  if (HTTP.test(text)) return "The download failed."
  if (DENIED.test(text)) return "Permission denied. Got6 never uses sudo; run the command yourself if it needs admin rights."
  const line = lastLine(ending.output)
  if (ending.code === 0) return line === "" ? `The installer ended but ${ending.label} was not found. Check your network.` : `The installer ended but ${ending.label} was not found.`
  return line === "" ? `The installer stopped with code ${ending.code ?? "?"}.` : line
}
