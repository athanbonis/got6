import type { Runnable, ToolAnswer } from "../../../shared/toolAnswer.js"

// https://docs.grok.com/build/cli/reference
export const GROK_LINK = "https://docs.grok.com/build/cli/reference"

// Setup's line for Grok. Sign-in is only known from XAI_API_KEY being set (its name, never its value, and not tried):
// Got6 reads no Grok login file, so a login made with `grok login` can't be seen.
export function describeGrok(found: Runnable, env: NodeJS.ProcessEnv): ToolAnswer {
  if (found === "missing") return { state: "missing", text: "grok not found on PATH.", fix: "Install the Grok CLI from its docs, then open a new terminal.", command: null, link: GROK_LINK }
  if (found === "refused") return { state: "failed", text: "grok is only a .cmd file here, which Got6 cannot start.", fix: "Install the Grok CLI with its own installer, then check again.", command: null, link: GROK_LINK }
  if ((env.XAI_API_KEY ?? "").trim() !== "") return { state: "ready", text: "grok found. XAI_API_KEY is set; Got6 has not tried it.", fix: null, command: null, link: null }
  return { state: "ready", text: "grok found. Its sign-in can't be checked.", fix: "If it asks, run grok login in a terminal.", command: "grok login", link: null }
}
