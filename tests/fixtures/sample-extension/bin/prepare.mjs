// Answers the folder named in the input, inside the root setting (else the extension folder), with start options for the kind asked about.
// With input.skill: a plain folder in its own data folder, and that skill instead of a prompt.
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { readInput } from "./read.mjs"

const { settings, action, agent, input } = await readInput()
let answer
if (input.name === "fail") answer = { error: "sign_in", message: "Sign in first." }
else if (typeof input.skill === "string") {
  const folder = path.join(process.env.GOT6_EXTENSION_DATA, "work")
  await mkdir(folder, { recursive: true })
  answer = { api: 1, folder, space: "sample work", skill: input.skill, skillMissing: "Install the skill first." }
} else answer = { api: 1, folder: path.join(settings.root ?? process.cwd(), input.name), space: `sample ${input.name}`, prompt: `${action} ${input.name} with ${agent}`, notes: ["Prepared."], agents: { [agent]: { args: input.args ?? [] } } }
process.stdout.write(JSON.stringify(answer))
