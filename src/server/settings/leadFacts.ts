import type { ProviderId } from "../engine/claude/claudeProviders.js"
import { SUPPORTED_AGENT_TYPES } from "../../shared/types.js"
import { adapterFor, canLead, effortOption, leadIsHeld, modelOption } from "../engine/adapters.js"
import type { LeadFacts } from "./leadEngine.js"

// What this computer can do for the lead, read from the agent adapters. The two checks that need the machine (a login, a
// provider's key) come from the caller; the rest is what each adapter declares.
export function leadFacts(machine: { loginWorks: (kind: string) => Promise<boolean | null>; providerReady: (id: ProviderId) => boolean }): LeadFacts {
  return {
    kinds: SUPPORTED_AGENT_TYPES.filter((kind) => canLead(kind)),
    allKinds: SUPPORTED_AGENT_TYPES,
    installed: (kind) => adapterFor(kind)?.available?.() ?? true,
    loginWorks: machine.loginWorks,
    providerKind: (kind) => adapterFor(kind)?.headless?.apiProviders === true,
    providerReady: machine.providerReady,
    held: (kind) => leadIsHeld(kind),
    loginModel: (kind, model) => modelOption(kind, model)?.id ?? null,
    effortOf: (kind, effort) => effortOption(kind, effort)?.id ?? null,
  }
}
