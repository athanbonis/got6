import { isRecord } from "../../shared/guards.js"
import { HIDDEN_CHARS } from "../../shared/hiddenText.js"

// run_command's input and the card the owner answers. Pure: nothing here touches the disk or a process.

// Short enough for the whole card to show; a command that doesn't fit is refused, never cut.
export const MAX_CARD_CHARS = 6000
export const MAX_ARGS = 100

export interface CommandInput {
  program: string
  args: string[]
  folder: string
}

export type ParsedCommand = { ok: true; input: CommandInput } | { ok: false; message: string }

export const REFUSED_HIDDEN = "Refused: the command has a control character, a text-direction mark or an invisible character in it, which the owner could not see on the card."
export const REFUSED_LINES = "Refused: an argument has a line break in it, which the card can't show plainly. Write the text with write_note (mode replace) and pass the absolute path it answers with, such as gh pr create --body-file <path> or git commit -F <path>."
export const REFUSED_TOO_LONG = `Refused: the command is too long to show in full on the card (at most ${MAX_CARD_CHARS} characters and ${MAX_ARGS} arguments). Use fewer or shorter arguments.`
export const REFUSED_SHAPE = "Refused: give program (a string), args (a list of strings, each one argument) and folder (an absolute path). There is no shell: pipes, quotes and globs are not interpreted."

const HIDDEN_ONE = new RegExp(HIDDEN_CHARS.source, "u")
// Controls, format marks (bidi, zero-width), private and unassigned code points, half characters (lone surrogates), and every space but the plain one.
const LOOKALIKE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Z}]/u

// True when the owner could not tell what the text says: any control character (a newline too), bidi or invisible character, or a space that is not a plain one.
export function hasHiddenChars(text: string): boolean {
  const plain = text.replaceAll(" ", "")
  return HIDDEN_ONE.test(plain) || LOOKALIKE.test(plain) || text.includes("�")
}

export function parseCommandInput(value: unknown): ParsedCommand {
  if (!isRecord(value)) return { ok: false, message: REFUSED_SHAPE }
  const { program, folder } = value
  const args = value.args ?? []
  if (typeof program !== "string" || program === "" || typeof folder !== "string" || folder === "") return { ok: false, message: REFUSED_SHAPE }
  if (!Array.isArray(args) || !args.every((arg): arg is string => typeof arg === "string")) return { ok: false, message: REFUSED_SHAPE }
  if (args.length > MAX_ARGS) return { ok: false, message: REFUSED_TOO_LONG }
  if ([program, folder, ...args].some((text) => hasHiddenChars(text.replace(/\r?\n/g, "")))) return { ok: false, message: REFUSED_HIDDEN }
  if (args.some((arg) => arg.includes("\n"))) return { ok: false, message: REFUSED_LINES }
  if ([program, folder].some(hasHiddenChars)) return { ok: false, message: REFUSED_HIDDEN }
  return { ok: true, input: { program, args, folder } }
}

// What a card shows for a started command: the program as given and where it was found, each argument on a line of its own
// in quotes (so an empty one or one with spaces is plain), and the real folder.
export interface CardParts {
  program: string
  // The real path of the file that runs, plus any script it is given first (a Windows npm shim).
  file: string
  prefix: readonly string[]
  args: readonly string[]
  folder: string
}

export function cardText(parts: CardParts): string {
  const lines = [`Program: ${JSON.stringify(parts.program)}`, `Runs this file: ${JSON.stringify(parts.file)}`]
  if (parts.prefix.length > 0) lines.push(`With the script: ${parts.prefix.map((entry) => JSON.stringify(entry)).join(" ")}`)
  lines.push(parts.args.length === 0 ? "Arguments: none" : `Arguments (${parts.args.length}), one per line:`)
  parts.args.forEach((arg, at) => lines.push(`  ${at + 1}: ${JSON.stringify(arg)}`))
  lines.push(`Starts in the folder: ${JSON.stringify(parts.folder)}`, "No shell: each argument goes to the program as it is shown. The folder is where it starts, not a sandbox: it can do what your account can.")
  return lines.join("\n")
}

export type Card = { ok: true; toolName: string; description: string } | { ok: false; message: string }

export function buildCard(parts: CardParts): Card {
  const description = cardText(parts)
  if (description.length > MAX_CARD_CHARS || hasHiddenChars(description.replaceAll("\n", ""))) return { ok: false, message: description.length > MAX_CARD_CHARS ? REFUSED_TOO_LONG : REFUSED_HIDDEN }
  return { ok: true, toolName: "Run command", description }
}
