// draft is the text in the name field, or null when the field is not open.
export function hasUnsavedName(draft: string | null, savedName: string): boolean {
  return draft !== null && draft.trim() !== savedName
}

// Closing the menu never drops typed text; only Esc in the field or a save does.
export function draftAfterClose(draft: string | null, savedName: string): string | null {
  return hasUnsavedName(draft, savedName) ? draft : null
}

// A save in flight keeps the field, so a failure can still show the draft and the error.
export function draftAfterEscape(draft: string | null, saving: boolean): string | null {
  return saving ? draft : null
}
