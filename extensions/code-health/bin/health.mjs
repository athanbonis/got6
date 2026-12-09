// Panel "health": reads Got6's JSON on stdin, prints the panel answer as JSON.
import { runPanel } from "../lib/run.mjs"

const chunks = []
for await (const chunk of process.stdin) chunks.push(chunk)
let request = {}
try {
  request = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")
} catch {
  request = {}
}
let answer
try {
  answer = await runPanel({ settings: request?.settings ?? {} })
} catch {
  answer = { error: "failed", message: "The code health check failed." }
}
process.stdout.write(JSON.stringify(answer))
