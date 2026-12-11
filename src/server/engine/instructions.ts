import { DELEGATE_INSTRUCTION, REPLY_INSTRUCTION } from "../../shared/types.js"

// What accompanies an app prompt, inline or as hook context. The desk's lead gets no reply instruction: its role text
// carries its style. null when nothing goes.
export function instructionFor(delegate: boolean, reply = true): string | null {
  const parts = [reply ? REPLY_INSTRUCTION : null, delegate ? DELEGATE_INSTRUCTION : null].filter((part) => part !== null)
  return parts.length === 0 ? null : parts.join("\n\n")
}
