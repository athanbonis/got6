// The "How Got6 works" page: docs/faq.md split into its groups ("## ") and questions ("### ").
// The page title ("# ") and the intro before the first group are left out; the dialog has its own.

export interface GuideQuestion {
  question: string
  answer: string
}

export interface GuideSection {
  title: string
  questions: GuideQuestion[]
}

export function guideSections(markdown: string): GuideSection[] {
  const sections: GuideSection[] = []
  let answer: string[] | null = null
  const finish = (): void => {
    const last = sections.at(-1)?.questions.at(-1)
    if (last && answer) last.answer = answer.join("\n").trim()
    answer = null
  }
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      finish()
      sections.push({ title: line.slice(3).trim(), questions: [] })
    } else if (line.startsWith("### ") && sections.length > 0) {
      finish()
      sections.at(-1)?.questions.push({ question: line.slice(4).trim(), answer: "" })
      answer = []
    } else if (answer) {
      answer.push(line)
    }
  }
  finish()
  return sections
}
