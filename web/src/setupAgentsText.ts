// Every word of Setup's "Which agents do you use?" that is not the server's own, in one place.

export const AGENTS_TITLE = "Which agents do you use?"
export const AGENTS_HINT = "Pick one or more. One that works is enough."
export const AGENTS_LOADING = "Checking your agents…"
export const AGENTS_FAILED = "Got6 could not check your agents."
export const BETA_CHIP = "beta"

export const STATUS = {
  checking: "Checking…",
  ready: "Ready",
  // There, but whether it is signed in can't be told.
  installed: "Installed",
  missing: "Not installed",
  signIn: "Needs sign-in",
  noAnswer: "Couldn't check",
  failed: "Can't run",
  needsKey: "Needs a key",
  keyNotSet: "Key not set",
  needsAddress: "Needs an address",
  needsModel: "Needs a model, in Settings",
  needsProgram: (program: string): string => `Needs ${program}`,
} as const

export const NO_ANSWER = "Got6 did not answer. Check again."
export const LOGIN_UNKNOWN = "Got6 can't tell if you are signed in."
export const ON_THE_PC = "The terminal is on the PC."
export const signedInAs = (name: string): string => `Signed in as ${name}.`
export const signInText = (name: string): string => `Sign in to ${name}. A terminal window opens; come back here after.`
export const installText = (name: string): string => `Install ${name} here.`
export const INSTALL_PAGE_LEAD = "Or use its"
export const INSTALL_PAGE = "install page"

export const runsThrough = (program: string, keyEnv: string): string => `Runs through the ${program} program (no ${program} login needed). ${keyEnv} is set; Got6 does not try the key.`
export const providerNeeds = (program: string): string => `Runs through the ${program} program with your own key. No ${program} login needed.`
export const PROVIDER_BETA = "Beta: not tried on a real install."
export const ADDRESS_LABEL = "Address (Anthropic-compatible)"
export const ADDRESS_EXAMPLE = "https://llm.example.com"
export const KEY_LABEL = "Name of the environment variable that holds your key"
export const KEY_EXAMPLE = "MY_API_KEY"
export const KEY_HELP = "Got6 saves only the name, never the key."

export const FIELD_PROBLEM = {
  empty: "Fill in every box first.",
  key: "That is not a variable name, so it was not saved and the box was cleared. Never paste the key itself here.",
  address: "An address can't hold a login, ?, or #, so it was not saved and the box was cleared.",
  scheme: "Not saved. An address starts with https:// (http:// only for localhost).",
} as const

export const FOOT = {
  pick: "Pick at least one agent that works.",
  checking: "Checking the agents you picked…",
  noAnswer: "Got6 could not check the agents you picked. Check again above, or pick another.",
  noneWorks: "None of your picked agents works yet. Fix one above, or pick another.",
  noLead: "None of your agents can run the lead yet. You can still start agents and chat with them yourself.",
  leadUnknown: "Got6 can't tell yet if your agents can run the lead.",
  leadUnread: "Got6 could not read what runs the lead, so that stays as it is.",
  leadLabel: "The lead will run on",
  leadSaves: (name: string, button: string): string => `The lead will run on ${name}. Got6 saves this when you press ${button}.`,
  leadSaved: (name: string): string => `The lead runs on ${name}, as you chose before.`,
  leadRuns: (name: string): string => `The lead will run on ${name}.`,
  leadBroken: (name: string): string => `The lead is set to run on ${name}, which can't start now.`,
  leadOnPc: (name: string): string => `To run the lead on ${name}, open Setup on the PC. This device can't change it.`,
} as const

export const SAVE_FAILED = {
  picks: "Could not save your agents, so nothing was made. Try again.",
  provider: (name: string): string => `Could not save ${name}, so nothing was made. Look at it above, then try again.`,
  stopped: "The agent you picked stopped working, so nothing was made. Look at it above.",
  leadStopped: (name: string): string => `${name} stopped working, so it can't run the lead and nothing was made. Look at it above.`,
  lead: "Could not save what runs the lead, so nothing was made. Try again.",
  leadChanged: "What runs the lead was changed elsewhere, so nothing was made. Look at it here, then press again.",
} as const
