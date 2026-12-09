import type { ReactionEmoji } from "../../src/shared/types.js"
import { SHELL_TABS, type ShellTab } from "./shellTabs.js"

export type Step = 1 | -1

export type Section = "home" | "activity"

export type ShortcutAction =
  | { type: "focusSearch" }
  | { type: "goTab"; tab: ShellTab }
  | { type: "openActivity" }
  | { type: "stepTab"; step: Step }
  | { type: "stepSpace"; step: Step }
  | { type: "stepUnreadSpace"; step: Step }
  | { type: "moveSelection"; step: Step }
  | { type: "activate" }
  | { type: "reply" }
  | { type: "replyToMessage" }
  | { type: "react"; emoji: ReactionEmoji }
  | { type: "escape" }
  | { type: "toggleHelp" }

export interface KeyInput {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  // The physical key, so Alt+digit works where Alt changes the character.
  code?: string
  altGraph?: boolean
}

// "control" is a focused button or link: Enter belongs to it, other keys do not.
export type FocusKind = "text" | "control" | "other"

export interface ShortcutContext {
  focus: FocusKind
  dialogOpen: boolean
  hasSelection: boolean
  // On a Mac, Option+Left/Right move by word in a text field, so they stay there.
  mac?: boolean
}

export type Stop = { view: "activity" } | { view: "space"; id: string }

// By position only: the number pad sends Alt codes, and Option+key types characters on a Mac.
// Alt+1/2 follow the tabs; Alt+A opens Activity.
const POSITION_KEYS: ReadonlyArray<{ char: string; code: string; action: ShortcutAction }> = [
  ...SHELL_TABS.map(({ tab }, index) => ({ char: String(index + 1), code: `Digit${index + 1}`, action: { type: "goTab", tab } satisfies ShortcutAction })),
  { char: "a", code: "KeyA", action: { type: "openActivity" } },
]
const SPACE_STEP: Readonly<Record<string, Step>> = { ArrowUp: -1, ArrowDown: 1 }
const TAB_STEP: Readonly<Record<string, Step>> = { ArrowLeft: -1, ArrowRight: 1 }
const SELECT_STEP: Readonly<Record<string, Step>> = { ArrowUp: -1, k: -1, ArrowDown: 1, j: 1 }

function plainKeyAction(key: string, shiftKey: boolean, context: ShortcutContext): ShortcutAction | null {
  if (key === "?") return { type: "toggleHelp" }
  // "+" needs Shift on most layouts.
  if (key === "+") return context.dialogOpen || !context.hasSelection ? null : { type: "react", emoji: "👍" }
  if (context.dialogOpen || shiftKey) return null
  // Caps Lock sends "J" without Shift; treat it as "j".
  const plain = key.length === 1 ? key.toLowerCase() : key
  const step = SELECT_STEP[plain]
  if (step !== undefined) return { type: "moveSelection", step }
  if (key === "Enter" && context.hasSelection && context.focus === "other") return { type: "activate" }
  if (!context.hasSelection) return null
  if (plain === "r") return { type: "reply" }
  if (plain === "t") return { type: "replyToMessage" }
  if (plain === "e") return { type: "react", emoji: "✅" }
  return null
}

function altKeyAction(input: KeyInput, context: ShortcutContext): ShortcutAction | null {
  const { key, shiftKey, code, altGraph } = input
  if (context.dialogOpen || altGraph === true) return null
  const target = POSITION_KEYS.find((entry) => entry.code === code)
  if (target !== undefined) {
    const types = key.length === 1 && key.toLowerCase() !== target.char
    return shiftKey || (types && context.focus === "text") ? null : target.action
  }
  const tabStep = TAB_STEP[key]
  if (tabStep !== undefined) return shiftKey || (context.mac === true && context.focus === "text") ? null : { type: "stepTab", step: tabStep }
  const step = SPACE_STEP[key]
  if (step === undefined) return null
  return shiftKey ? { type: "stepUnreadSpace", step } : { type: "stepSpace", step }
}

export function shortcutFor(input: KeyInput, context: ShortcutContext): ShortcutAction | null {
  const { key, ctrlKey, metaKey, altKey, shiftKey } = input
  if (key === "Escape") return { type: "escape" }
  if ((ctrlKey || metaKey) && !altKey && !shiftKey && key.toLowerCase() === "k") return { type: "focusSearch" }
  if (ctrlKey || metaKey) return null
  if (altKey) return altKeyAction(input, context)
  if (context.focus === "text") return null
  return plainKeyAction(key, shiftKey, context)
}

export function sameStop(a: Stop, b: Stop): boolean {
  if (a.view === "activity" || b.view === "activity") return a.view === b.view
  return a.id === b.id
}

function startIndex(stops: Stop[], current: Stop, step: Step): number {
  const index = stops.findIndex((stop) => sameStop(stop, current))
  if (index !== -1) return index
  return step === 1 ? -1 : stops.length
}

export function stepStop(stops: Stop[], current: Stop, step: Step): Stop | null {
  if (stops.length === 0) return null
  const next = startIndex(stops, current, step) + step
  return stops[(next + stops.length) % stops.length]
}

export function nextUnreadStop(stops: Stop[], current: Stop, step: Step, hasUnread: (stop: Stop) => boolean): Stop | null {
  const start = startIndex(stops, current, step)
  for (let offset = 1; offset <= stops.length; offset++) {
    const stop = stops[(((start + offset * step) % stops.length) + stops.length) % stops.length]
    if (!sameStop(stop, current) && hasUnread(stop)) return stop
  }
  return null
}

export function moveSelection(ids: string[], current: string | null, step: Step): string | null {
  if (ids.length === 0) return null
  const index = current === null ? -1 : ids.indexOf(current)
  if (index === -1) return step === 1 ? ids[0] : ids[ids.length - 1]
  return ids[Math.min(Math.max(index + step, 0), ids.length - 1)]
}

