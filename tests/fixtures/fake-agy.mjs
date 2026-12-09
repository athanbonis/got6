// A stand-in for `agy --input-format stream-json --output-format stream-json`, for tests only.
// Node built-ins only; it never calls a model. Events follow https://antigravity.google/docs/cli/headless.
// Each user line picks a canned turn:
//   "deny <command>"  a run_command step that is soft-denied: a notice on stderr, the run goes on
//   "fail"            a result with status ERROR, then exit 1
//   "whoami"          replies with the conversation id and the --mode it got
//   anything else     replies "echo: <text>", streamed as text deltas, with cumulative usage
// Started with FAKE_AGY_SIGNED_OUT=1 it fails as a run without saved sign-in does: stderr, exit 1.
// A control_request line ends the session with exit 2, as documented.
import { createInterface } from "node:readline"

const args = process.argv.slice(2)
const flag = (name) => {
  const at = args.indexOf(name)
  return at === -1 ? null : args[at + 1]
}
if (process.env.FAKE_AGY_SIGNED_OUT === "1") {
  process.stderr.write("Error: authentication required. Run agy in a terminal to sign in.\n")
  process.exit(1)
}
// Started with FAKE_AGY_REFUSE_DEFAULT=1 it refuses --mode default, as a CLI that only knows the listed modes might.
if (process.env.FAKE_AGY_REFUSE_DEFAULT === "1" && flag("--mode") === "default") {
  process.stderr.write(`Error: invalid value "default" for flag --mode: must be one of accept-edits, auto, plan\n`)
  process.exit(1)
}
const conversation =flag("--conversation") ?? `00000000-0000-4000-8000-${String(process.pid).padStart(12, "0")}`
const mode = flag("--mode") ?? "none"
let step = 0
let turns = 0
const usage = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 }

const emit = (event, payload, extra = {}) => process.stdout.write(`${JSON.stringify({ event, ...extra, [event]: payload })}\n`)
const update = (fields) => emit("step_update", { conversation_id: conversation, step_index: step, ...fields })
const result = (status, response, error) => {
  turns += 1
  usage.input_tokens += 100
  usage.output_tokens += 20
  usage.total_tokens = usage.input_tokens + usage.output_tokens
  emit("result", { conversation_id: conversation, status, response, ...(error ? { error } : {}), duration_seconds: turns * 1.5, num_turns: turns, usage: { ...usage } })
}
const say = (text) => {
  step += 1
  const half = Math.ceil(text.length / 2)
  update({ state: "ACTIVE", step_type: "agent_response", text_delta: text.slice(0, half) })
  update({ state: "ACTIVE", step_type: "agent_response", text_delta: text.slice(half) })
  update({ state: "DONE", step_type: "agent_response", usage: { input_tokens: 100, output_tokens: 20, cache_read_tokens: 900 } })
}

async function handle(text) {
  step += 1
  update({ state: "DONE", step_type: "user_input" })
  if (text === "fail") {
    result("ERROR", "", { type: "MODEL_ERROR", message: "The model could not answer." })
    process.exit(1)
  }
  if (text === "whoami") {
    say(`conversation ${conversation}, mode ${mode}`)
    result("SUCCESS", `conversation ${conversation}, mode ${mode}`)
    return
  }
  if (text.startsWith("deny ")) {
    step += 1
    const parameters = { CommandLine: text.slice(5) }
    update({ state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters } })
    process.stderr.write(`Permission required: tool "run_command" was soft-denied in headless mode. Allow it with /permissions.\n`)
    // stderr and stdout are separate pipes: the notice comes well before the turn ends, as the model goes on after it.
    await new Promise((resolve) => setTimeout(resolve, 200))
    update({ state: "DONE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters, error: { type: "PERMISSION_DENIED", message: "Needs approval." } } })
    say("I could not run it.")
    result("SUCCESS", "I could not run it.")
    return
  }
  say(`echo: ${text}`)
  result("SUCCESS", `echo: ${text}`)
}

emit("init", { cwd: process.cwd(), tools: ["run_command", "view_file"], permission_mode: "request-review" }, { conversation_id: conversation })
let queue = Promise.resolve()
const lines = createInterface({ input: process.stdin })
lines.on("line", (line) => {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    result("ERROR", "", "Invalid JSON input.")
    process.exit(1)
  }
  if (message?.event === "control_request" || message?.event === "control_response") {
    result("ERROR", "", "Control requests are not supported in headless mode.")
    process.exit(2)
  }
  if (message?.event !== "user") return
  const content = message.message?.content
  queue = queue.then(() => handle(typeof content === "string" ? content : (content?.[0]?.text ?? "")))
})
lines.on("close", () => queue.then(() => process.exit(0)))
