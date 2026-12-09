// Long pastes kept aside for this page, by id; drafts hold only their placeholders.
const kept = new Map<number, string>()
let nextId = 1

export function keepPaste(text: string): number {
  const id = nextId++
  kept.set(id, text)
  return id
}

export function keptPaste(id: number): string | undefined {
  return kept.get(id)
}

export function isKeptPaste(id: number): boolean {
  return kept.has(id)
}
