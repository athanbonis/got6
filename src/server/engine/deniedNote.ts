import { withoutHidden } from "../../shared/hiddenText.js"
import { redactKeyShapes } from "../core/keyShapes.js"

// The one line the chat shows for calls that were denied in a turn. It says only what is known: who denied (else nobody
// is named), what the call would have done (else the tool's name) and "Nothing ran" only when the agent reported that.

// agent: the agent's own program or its rules. owner: the owner's Deny or cancel. got6: Got6's rules. timeout: nobody
// answered. hook: a hook that is not known to be Got6's. Absent: not known.
export type DeniedBy = "agent" | "owner" | "got6" | "timeout" | "hook"

export interface DeniedCall {
  toolName: string
  by?: DeniedBy | undefined
  // From deniedAction: safe to show.
  action?: string | undefined
  nothingRan?: boolean | undefined
  // The agent's own Auto check blocked it first, and by is the owner's answer on the card (owner or timeout).
  auto?: boolean | undefined
}

export interface DeniedWho {
  lead: boolean
  // The agent product's name.
  product?: string | undefined
}

const MAX_NAME = 40
const MAX_NAMES = 3

function cleanName(name: string): string {
  const text = redactKeyShapes(withoutHidden(name).replace(/\s+/g, " ").trim())
  return text === "" ? "a tool" : text.length > MAX_NAME ? `${text.slice(0, MAX_NAME - 1)}…` : text
}

export function deniedToolNames(calls: readonly DeniedCall[]): string {
  const names = [...new Set(calls.map((call) => cleanName(call.toolName)))]
  const more = names.length - MAX_NAMES
  return more > 0 ? `${names.slice(0, MAX_NAMES).join(", ")} and ${more} more` : names.join(", ")
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function deniedNote(calls: readonly DeniedCall[], who: DeniedWho): string {
  const proof = calls.length > 0 && calls.every((call) => call.nothingRan === true) ? (calls.length === 1 ? " Nothing ran." : " None of them ran.") : ""
  return `${deniedSentence(calls, who)}${proof}`
}

function deniedSentence(calls: readonly DeniedCall[], who: DeniedWho): string {
  const agent = who.lead ? "the lead" : "this agent"
  const product = who.product ?? "the agent's own program"
  const one = calls.length === 1
  const action = one ? calls[0]?.action : undefined
  const names = deniedToolNames(calls)
  const which = `${one ? "one" : calls.length} of ${agent}'s tool calls`
  const denied = `${which} (${names}) ${one ? "was" : "were"} denied.`
  const blockers = new Set(calls.map((call) => call.by))
  if (blockers.size > 1) return `${capital(which)} were denied (${names}): ${shares(calls, product)}.`
  const by = calls[0]?.by
  if (calls.every((call) => call.auto === true) && (by === "owner" || by === "timeout")) {
    const blocked = `${capital(product)}'s Auto check blocked ${action === undefined ? which : `${agent} from ${action}`}`
    return by === "owner" ? `${blocked}, and you said no.` : `${blocked}, and nobody answered in time.`
  }
  switch (by) {
    case "owner":
      return action === undefined ? `You denied ${which} (${names}).` : `You stopped ${agent} from ${action}.`
    case "timeout":
      return `Nobody answered in time, so ${action === undefined ? denied : `${agent} was stopped from ${action}.`}`
    case "agent":
    case "got6":
    case "hook": {
      const blocker = by === "agent" ? capital(product) : by === "got6" ? "Got6" : "A hook"
      return `${blocker} blocked ${action === undefined ? `${which} (${names})` : `${agent} from ${action}`}.`
    }
    case undefined:
      return capital(action === undefined ? denied : `${agent} was stopped from ${action}.`)
  }
}

function shares(calls: readonly DeniedCall[], product: string): string {
  const words: [DeniedBy | undefined, string][] = [["agent", `by ${product}`], ["owner", "by you"], ["timeout", "with no answer in time"], ["got6", "by Got6"], ["hook", "by a hook"], [undefined, "unclear"]]
  return words
    .flatMap(([by, text]) => {
      const count = calls.filter((call) => call.by === by).length
      return count === 0 ? [] : [`${count} ${text}`]
    })
    .join(", ")
}
