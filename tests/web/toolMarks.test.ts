import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { CHECK_IDS } from "../../src/shared/firstRun.js"
import { LOGO_CREDITS } from "../../src/shared/logoCredits.js"
import { TOOL_MARKS } from "../../web/src/toolMarks.js"

const root = path.join(import.meta.dirname, "../..")
const logos = path.join(root, "web/src/logos")

// Downloaded 2026-12-16; sources in third-party/README.md.
const SUMS = {
  "git.svg": "1080a5430edb6278dc03e4b04efc16c8bed5b943408d648ad721a28836814220",
  "github-black.svg": "693d7abe6f899646cc2e96856723b45e95f71885a54910b2749f6decdf7e1ee1",
  "github-white.svg": "ccd84c89b1056345608fc3489357f8acc7397e49a3cdc2d418b6c8016911d47b",
  "tmux.svg": "bdc956f2193c3cf4a49d304b76f43d6c6e69670224a45e0422b3e8066de8e358",
}

test("only GitHub, Git and tmux show their own logo; every tool and source has a name", () => {
  const ids = [...CHECK_IDS, "grok", "openrouter", "custom", "herdr", "tmux", "orca"] as const
  expect(ids.filter((id) => TOOL_MARKS[id].art.kind === "logo")).toEqual(["gh", "git", "tmux"])
  for (const id of ids) expect(TOOL_MARKS[id].name).not.toBe("")
})

test("the logo files are the owners' own, byte for byte", () => {
  const sums = Object.fromEntries(readdirSync(logos).map((file) => [file, createHash("sha256").update(readFileSync(path.join(logos, file))).digest("hex")]))
  expect(sums).toEqual(SUMS)
})

test("each logo is credited, and each notice named there ships in third-party/", () => {
  expect(LOGO_CREDITS.map((credit) => credit.key)).toEqual(["git-logo", "tmux-logo", "github-logo"])
  expect(LOGO_CREDITS[0]?.text).toContain("Jason Long")
  const named = LOGO_CREDITS.flatMap((credit) => [...credit.text.matchAll(/third-party\/[\w.-]+\.txt/g)].map((match) => match[0]))
  expect(named).toHaveLength(2)
  for (const file of named) expect(existsSync(path.join(root, file)), file).toBe(true)
})
