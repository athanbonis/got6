// A repo's own git config can be written by an agent, so reading must not start a program because of it. This looks at
// `git config --list --show-scope -z` (which runs nothing) and finds what could. The owner's own system and global config is trusted.
// Deny by default: only the repo-scope keys listed here are fine; any other is a card. Pure.

// Settings that only describe the repo or are plain choices. Matched on the lower-case key; a name in the middle is any text.
const SAFE_KEYS: readonly RegExp[] = [
  /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|longpaths|sparsecheckout|sparsecheckoutcone|protectntfs|protecthfs|quotepath|trustctime|checkstat|whitespace|commentchar|abbrev)$/,
  /^extensions\.(worktreeconfig|objectformat)$/,
  /^remote\.[^\n]+\.(url|pushurl|fetch|push|tagopt|prune|gh-resolved)$/,
  /^branch\.[^\n]+\.(remote|merge|rebase|description|pushremote|vscode-merge-base|vscode-merged-base|gh-merge-base|github-pr-owner-number)$/,
  /^user\.(name|email|signingkey)$/,
  /^init\.defaultbranch$/,
  /^submodule\.[^\n]+\.(url|active|branch)$/,
  /^submodule\.active$/,
  /^color\.[^\n]+$/,
  /^(pull\.(rebase|ff)|fetch\.prune|push\.(default|autosetupremote)|merge\.ff|rebase\.autostash|diff\.(renames|algorithm|colormoved|mnemonicprefix)|log\.date|status\.showuntrackedfiles|branch\.autosetuprebase)$/,
]

// A url that names a remote helper ("ext::sh -c ..." or "name::...") starts a program when it is used.
const HELPER_URL = /^[A-Za-z0-9+.-]+::/

export type ConfigVerdict = { ok: true } | { ok: false; key: string }

// A hooks folder in the repo's own config (husky): fine only for a run that has hooks turned off (readOnlyEnv's fixed core.hooksPath wins over it).
const HOOKS_KEY = "core.hookspath"

// output: the text of `git config --list --show-scope -z`: for each entry "scope", NUL, "key", newline, "value", NUL.
// hooksOff: the command, and every git it starts, runs with the fixed core.hooksPath.
export function repoConfigVerdict(output: string, hooksOff = false): ConfigVerdict {
  const parts = output.split("\0")
  for (let at = 0; at + 1 < parts.length; at += 2) {
    const scope = parts[at] as string
    if (scope !== "local" && scope !== "worktree") {
      if (scope === "system" || scope === "global" || scope === "command") continue
      // A scope it does not know is not trusted.
      return { ok: false, key: `(${scope})` }
    }
    const entry = parts[at + 1] as string
    const newline = entry.indexOf("\n")
    const key = (newline < 0 ? entry : entry.slice(0, newline)).toLowerCase()
    const value = newline < 0 ? "" : entry.slice(newline + 1)
    if (hooksOff && key === HOOKS_KEY) continue
    if (!SAFE_KEYS.some((pattern) => pattern.test(key))) return { ok: false, key }
    if (/\.(url|pushurl)$/.test(key) && HELPER_URL.test(value)) return { ok: false, key }
  }
  return { ok: true }
}

// `git ls-files --stage -z` shows a submodule as mode 160000. Git runs a child git there with the submodule's own config.
export function hasSubmodule(lsFilesStage: string): boolean {
  return lsFilesStage.split("\0").some((entry) => entry.startsWith("160000 "))
}
