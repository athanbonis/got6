import { AVATAR_IDS, INITIALS_CHOICE, type AvatarChoice } from "../../src/shared/avatars.js"

export const PICKER_COLUMNS = 5

// Every picture, then initials last.
export const PICKER_CHOICES: readonly AvatarChoice[] = [...AVATAR_IDS, INITIALS_CHOICE]

// The cell a key moves to in a grid of count cells, or null when the key is not a move.
export function gridMove(index: number, key: string, count: number, columns: number): number | null {
  const last = count - 1
  switch (key) {
    case "ArrowRight":
      return Math.min(index + 1, last)
    case "ArrowLeft":
      return Math.max(index - 1, 0)
    case "ArrowDown":
      return index + columns <= last ? index + columns : index
    case "ArrowUp":
      return index - columns >= 0 ? index - columns : index
    case "Home":
      return 0
    case "End":
      return last
    default:
      return null
  }
}

// Where focus starts: the current choice, else the first cell.
export function startIndex(current: AvatarChoice | null): number {
  const index = current === null ? -1 : PICKER_CHOICES.indexOf(current)
  return index < 0 ? 0 : index
}
