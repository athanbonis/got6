import { redactKeyShapes } from "../core/keyShapes.js"

// Small checks for the Auto list: names that look like secrets, branches that deploy, and texts that could start a bot. Pure.

const NOT_SECRET = /^\.env\.(example|sample|template|dist|defaults?)$/i
const SECRET_DIRS = new Set([".aws", ".ssh", ".gnupg", ".docker", ".kube"])
const SECRET_BASE = [
  /^\.env(\..+)?$/,
  /\.(pem|key|p12|pfx|keystore|jks|kdbx|ovpn)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(?!.*\.pub$)/,
  /^(credentials?|secrets?)([._-]|$)/,
  /(^|[._-])(credentials?|secrets?)\.(json|ya?ml|toml|ini|txt|env)$/,
  /^\.?(npmrc|netrc|pypirc|pgpass|htpasswd|git-credentials|yarnrc\.yml)$/,
  /^_netrc$/,
  /(^|[._-])kubeconfig$/,
  /service[-_]?account.*\.json$/,
  /^client_secret.*\.json$/,
  /^terraform\.tfstate/,
  /\.(tfvars|tfstate)$/,
]

// A file name (a path, with / or \) that looks like it holds a secret. .env.example and the like are fine.
export function secretLooking(file: string): boolean {
  const parts = file.split(/[\\/]/).filter((part) => part !== "")
  const base = (parts[parts.length - 1] ?? "").toLowerCase()
  if (NOT_SECRET.test(base)) return false
  if (parts.slice(0, -1).some((part) => SECRET_DIRS.has(part.toLowerCase()))) return true
  return SECRET_BASE.some((pattern) => pattern.test(base))
}

// Branch names that mean a deploy or a release: a push there may ship the code.
const DEPLOY = /(^|[/_.-])(prod|production|gh-pages|pages|deploy|deploys|deployment|deployments|release|releases|live|stable|staging|publish)($|[/_.-])/i
export const deployLike = (branch: string): boolean => DEPLOY.test(branch)

// A comment, title or body that a bot may act on: a line starting with "/", a known slash command, or a bot named.
const BOT_NAMES = "dependabot|renovate|mergify|claude|copilot|codex|github-actions|bors|kodiak|probot|sweep|coderabbit|codecov|sonarcloud|snyk|stale|allcontributors"
const SLASH_WORDS = "approve|lgtm|merge|retest|test|rebase|squash|assign|unassign|label|unlabel|close|reopen|hold|unhold|override|cherry-?pick|ok-to-test|retitle|kind|area|priority|lifecycle|skip|rerun|deploy|release|bot|help|review|ship|land|queue|dequeue|backport"
const NAMED_BOT = new RegExp(`(^|[\\s>"'(])@(${BOT_NAMES})(\\[bot\\])?(?![A-Za-z0-9_-])|\\[bot\\]`, "i")
const SLASH_WORD = new RegExp(`(^|[\\s>"'(])/(${SLASH_WORDS})(?![A-Za-z0-9_-])`, "i")
const SLASH_LINE = /^[\s>*_-]*\//m

export const botSafeText = (text: string): boolean => !SLASH_LINE.test(text) && !SLASH_WORD.test(text) && !NAMED_BOT.test(text)

// A text for a message, title or body: no key shape (it would be published), and nothing a bot may act on.
export function publishable(text: string): boolean {
  return redactKeyShapes(text) === text && botSafeText(text)
}
