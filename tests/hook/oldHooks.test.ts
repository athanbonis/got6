import { spawn } from "node:child_process"
import path from "node:path"
import { expect, test } from "vitest"

// Old settings still point at these four scripts until `got6 setup` removes them; they must stay harmless.
const INPUT = JSON.stringify({ session_id: "s-1", transcript_path: "C:/tmp/invented.jsonl", cwd: "C:/work/invented", hook_event_name: "Stop", stop_hook_active: false, prompt: "Fix the invented bug" })

type Run = { code: number | null; stdout: string; stderr: string }

function run(file: string, args: string[] = []): Promise<Run> {
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.GOT6_STATUSLINE
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.resolve("src/hook", file), ...args], { env })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()))
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stdout, stderr }))
    child.stdin.end(INPUT)
  })
}

function wrapped(original: unknown): string {
  return Buffer.from(JSON.stringify(original), "utf8").toString("base64url")
}

for (const file of ["stop-hook.mjs", "prompt-hook.mjs", "subagent-hook.mjs"]) {
  test(`${file} reads its input and exits 0 with no output`, async () => {
    expect(await run(file, ["--got6-hook"])).toEqual({ code: 0, stdout: "", stderr: "" })
  })
}

test("the old status line wrapper prints nothing when there is no own status line", async () => {
  expect(await run("statusline.mjs", ["--got6-statusline-prev", wrapped(null)])).toEqual({ code: 0, stdout: "", stderr: "" })
  expect(await run("statusline.mjs")).toEqual({ code: 0, stdout: "", stderr: "" })
})

test("the old status line wrapper still runs the user's own status line and prints its output", async () => {
  const node = process.execPath.replaceAll("\\", "/")
  const command = `"${node}" -e "process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('my status'))"`
  const result = await run("statusline.mjs", ["--got6-statusline-prev", wrapped({ type: "command", command })])
  expect(result).toEqual({ code: 0, stdout: "my status", stderr: "" })
}, 20_000)
