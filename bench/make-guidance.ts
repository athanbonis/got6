// Writes bench/guidance.txt, reply-instruction.txt and delegate-instruction.txt from Got6's own source: npx tsx bench/make-guidance.ts
// Same call as src/server/engine/processEngine.ts for a worker agent in a space: Got6's tools present, kit folder set,
// workflow pack off (it is opt-in per space). Workers get no other role text (only the lead has one).
import { writeFileSync } from "node:fs"
import { agentGuidance, ATTACH_TOOL, STEPS_TOOL } from "../src/shared/agentGuidance.js"
import { DELEGATE_INSTRUCTION, REPLY_INSTRUCTION } from "../src/shared/types.js"
import { kitTemplatesDir } from "../src/server/kit/kitAssets.js"

writeFileSync(new URL("./guidance.txt", import.meta.url), `${agentGuidance({ lead: false, pack: false, tools: [STEPS_TOOL, ATTACH_TOOL], kitDir: kitTemplatesDir() }).text}\n`)
writeFileSync(new URL("./reply-instruction.txt", import.meta.url), `${REPLY_INSTRUCTION}\n`)
writeFileSync(new URL("./delegate-instruction.txt", import.meta.url), `${DELEGATE_INSTRUCTION}\n`)
