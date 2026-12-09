// One group, one item with an action, and the root setting it was sent as a line.
import { readInput } from "./read.mjs"

const { settings } = await readInput()
const item = { title: "one", group: "all", lines: [`root: ${settings.root ?? "none"}`], actions: [{ action: "open", input: { name: "one" } }] }
process.stdout.write(JSON.stringify({ api: 1, groups: [{ id: "all", title: "All", empty: "None." }], items: [item] }))
