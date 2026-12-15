// Markdown emphasis, quotes and brackets may close a question after its "?".
export const QUESTION_END = /\?["'”’)\]}*_]*$/

function nonEmptyLines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim() !== "")
}

export function endsWithQuestion(text: string): boolean {
  const last = nonEmptyLines(text).at(-1)
  return last !== undefined && QUESTION_END.test(last.trim())
}

// How many questions a message asks: each run of "?" that ends a sentence; code blocks and "?" inside links don't count.
export function questionCount(text: string): number {
  const prose = text.replace(/```[\s\S]*?(```|$)/g, " ").replace(/`[^`\n]*`/g, " ")
  return prose.match(/\?+["'”’)\]}*_]*(?=\s|$)/g)?.length ?? 0
}
