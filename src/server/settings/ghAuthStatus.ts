// Reads `gh auth status --json hosts`. gh exits 0 here whatever the sign-in, and names each account's own error.
// true: an active account works. false: no account, or GitHub turned its token down (401). null: not known
// (rate limit, network, timeout). "old": this gh has no --json, so its plain answer is needed.
export type GhAuthAnswer = boolean | null | "old"

type HostAccount = { state?: unknown; error?: unknown; active?: unknown }

export function readGhAuthJson(stdout: string, stderr: string): GhAuthAnswer {
  let body: unknown
  try {
    body = JSON.parse(stdout)
  } catch {
    return /unknown flag/i.test(stderr) ? "old" : null
  }
  const hosts = typeof body === "object" && body !== null ? (body as { hosts?: unknown }).hosts : undefined
  if (typeof hosts !== "object" || hosts === null) return null
  const accounts = Object.values(hosts).flatMap((list) => (Array.isArray(list) ? (list as HostAccount[]) : []))
  const active = accounts.filter((account) => account.active === true)
  if (active.length === 0) return accounts.length === 0 ? false : null
  if (active.some((account) => account.state === "success")) return true
  return active.every((account) => account.state === "error" && typeof account.error === "string" && /\bHTTP 401\b/.test(account.error)) ? false : null
}
