// Writes bench/guidance.txt and bench/reply-instruction.txt from Got6's own source: npx tsx bench/make-guidance.ts
import { writeFileSync } from "node:fs"
import { agentGuidance } from "../src/shared/agentGuidance.js"
import { REPLY_INSTRUCTION } from "../src/shared/types.js"

// No Got6 MCP server and no kit folder in the bench, so no report_steps / attach_repo / kit lines; the workflow pack is off.
writeFileSync(new URL("./guidance.txt", import.meta.url), `${agentGuidance({ lead: false, pack: false, tools: [] }).text}\n`)
writeFileSync(new URL("./reply-instruction.txt", import.meta.url), `${REPLY_INSTRUCTION}\n`)
