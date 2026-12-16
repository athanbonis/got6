/// <reference types="vite/client" />
import type { CheckId } from "../../src/shared/firstRun.js"
import gitLogo from "./logos/git.svg?no-inline"
import githubBlack from "./logos/github-black.svg?no-inline"
import githubWhite from "./logos/github-white.svg?no-inline"
import tmuxLogo from "./logos/tmux.svg?no-inline"

// Each tool's real name, with its own logo only where its owner lets us ship it (see src/shared/logoCredits.ts).
// The rest get a plain line icon of ours, never an imitation of their logo.
// The logo files are the owners' own, unchanged: never edit or recolour them. ?no-inline keeps them as files.
export type ToolMarkArt =
  // On dark backgrounds use onDark. tile: the art has dark parts, so it needs a light tile behind it there.
  | { kind: "logo"; onLight: string; onDark: string; tile: boolean }
  // A 16x16 line path in the text colour.
  | { kind: "icon"; path: string }

// The apps "Your projects" can read from: marks for their rows only, never a tool row.
export type SourceMarkId = "herdr" | "tmux" | "orca"
// Agents and API providers Setup offers that have no check of their own.
export type AgentMarkId = "grok" | "openrouter" | "custom"
export type MarkId = CheckId | SourceMarkId | AgentMarkId

export const TOOL_MARKS: Readonly<Record<MarkId, { name: string; art: ToolMarkArt }>> = {
  claude: { name: "Claude Code", art: { kind: "icon", path: "M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2zM5.5 7h5" } },
  gh: { name: "GitHub", art: { kind: "logo", onLight: githubBlack, onDark: githubWhite, tile: false } },
  git: { name: "Git", art: { kind: "logo", onLight: gitLogo, onDark: gitLogo, tile: false } },
  agy: { name: "Antigravity", art: { kind: "icon", path: "M8 13V3.5M4.5 7L8 3.5 11.5 7M3 13h10" } },
  codex: { name: "Codex", art: { kind: "icon", path: "M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" } },
  grok: { name: "Grok", art: { kind: "icon", path: "M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM5 11l6-6" } },
  openrouter: { name: "OpenRouter", art: { kind: "icon", path: "M2.5 4.5h4l3 7h4M9.5 4.5h4M2.5 11.5h4" } },
  custom: { name: "Your own API", art: { kind: "icon", path: "M6 3.5c-1.5 0-1.5.5-1.5 2S4 8 2.5 8c1.5 0 2 .5 2 2s0 2 1.5 2M10 3.5c1.5 0 1.5.5 1.5 2S12 8 13.5 8c-1.5 0-2 .5-2 2s0 2-1.5 2" } },
  herdr: { name: "herdr", art: { kind: "icon", path: "M2.5 2.5h4.5v4.5h-4.5zM9 2.5h4.5v4.5h-4.5zM2.5 9h4.5v4.5h-4.5zM9 9h4.5v4.5h-4.5z" } },
  tmux: { name: "tmux", art: { kind: "logo", onLight: tmuxLogo, onDark: tmuxLogo, tile: true } },
  orca: { name: "Orca", art: { kind: "icon", path: "M2 3h12v8H2zM6 13.5h4M8 11v2.5" } },
}
