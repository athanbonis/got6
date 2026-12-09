// Each of these, first in the agent's input, can switch it into a special mode (command, shell, memory).
const SPECIAL_START = /^[\s\p{Cf}]*[/!#]/u

// Sent to every idle agent at once, such a question would run in all of them.
export function startsSpecialInput(text: string): boolean {
  return SPECIAL_START.test(text)
}
