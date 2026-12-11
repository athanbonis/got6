import { createHash } from "node:crypto"
import { isLogOutcome, type LogOutcome, type LogRow, type LogSpace, type LogView, type LogWarning } from "../../shared/decisionLogView.js"
import type { Decision } from "../../shared/leadDesk.js"
import { parseDecisionLine, parseEntries } from "./decisionLog.js"

// The decision log's rows from the decisions files, with the edited check and the outcome back-fill. Agent-neutral.

// What Got6 saw when it last wrote a file: a hash of each line it wrote and of the whole file.
export interface KnownHashes {
  lines: string[]
  file: string
}

export interface SourceFile {
  space: LogSpace
  file: string
  // null: no file, or it could not be read (then error says why).
  text: string | null
  error?: string
  // null: Got6 never wrote this file, so nothing is marked edited.
  known: KnownHashes | null
}

const sha = (text: string): string => createHash("sha256").update(text).digest("hex")

export const lineHash = (line: string): string => sha(line.trimEnd()).slice(0, 16)
export const fileHash = (text: string): string => sha(text).slice(0, 16)

// What an old card's answer was, from the card if it still exists: the lead's pick taken is approved, another answer a change.
export function cardOutcome(card: Decision | undefined): LogOutcome {
  if (card === undefined || card.answer === null || card.pick === null) return "answered"
  return card.answer.option === card.pick ? "approved" : "changed"
}

function outcomeOf(token: string | undefined, link: string, cardOf: (id: string) => Decision | undefined): LogOutcome {
  if (isLogOutcome(token)) return token
  if (link.startsWith("card ")) return cardOutcome(cardOf(link.slice(5).trim()))
  if (link.startsWith("#/space")) return "chat"
  return "answered"
}

export function buildLog(sources: readonly SourceFile[], cardOf: (id: string) => Decision | undefined): LogView {
  const rows: LogRow[] = []
  const warnings: LogWarning[] = []
  for (const source of sources) {
    const { space } = source
    if (source.text === null) {
      if (source.error !== undefined) warnings.push({ space: space.label, kind: "unreadable", text: `${space.label}: decisions file could not be read (${source.error}).` })
      continue
    }
    const written = source.known === null ? null : new Set(source.known.lines)
    if (source.known !== null && fileHash(source.text) !== source.known.file) warnings.push({ space: space.label, kind: "edited", text: `${space.label}: decisions file was changed outside Got6.` })
    parseEntries(source.text).forEach((entry, index) => {
      const parsed = parseDecisionLine(entry.line)
      rows.push({
        id: `${space.id}:${index}`,
        spaceId: space.id,
        space: space.label,
        archived: space.archived,
        at: parsed.at,
        question: parsed.question,
        answer: parsed.answer,
        reason: parsed.reason,
        who: parsed.who,
        link: parsed.link,
        outcome: outcomeOf(parsed.tokens.outcome, parsed.link, cardOf),
        pr: parsed.tokens.pr ?? "",
        commit: parsed.tokens.commit ?? "",
        msg: parsed.tokens.msg ?? "",
        raw: entry.line,
        edited: written !== null && !written.has(lineHash(entry.line)),
        malformed: parsed.malformed,
      })
    })
  }
  return { rows, warnings }
}
