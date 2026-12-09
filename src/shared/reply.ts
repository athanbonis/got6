// Markdown emphasis, quotes and brackets may close a question after its "?".
export const QUESTION_END = /\?["'”’)\]}*_]*$/

function nonEmptyLines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim() !== "")
}

export function endsWithQuestion(text: string): boolean {
  const last = nonEmptyLines(text).at(-1)
  return last !== undefined && QUESTION_END.test(last.trim())
}
