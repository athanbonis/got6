import { expect, test } from "vitest"
import { parseLsof, parseNetstat, parseUnixProcesses, parseWindowsProcesses } from "../../src/server/processes/processList.js"

test("Windows lines give pid, parent, start (whole seconds), name and command", () => {
  const text = ["10\t4\t1700000000123\tnode.exe\tnode C:\\app\\vite.js --port 5173", "bad line", "11\t10\t1700000005000\tcmd.exe\t", ""].join("\r\n")
  expect(parseWindowsProcesses(text)).toEqual([
    { pid: 10, ppid: 4, startMs: 1700000000000, name: "node.exe", command: "node C:\\app\\vite.js --port 5173" },
    { pid: 11, ppid: 10, startMs: 1700000005000, name: "cmd.exe", command: "cmd.exe" },
  ])
})

test("ps lines give pid, parent, start and the command", () => {
  const text = "  101     1 Thu Dec  3 10:00:00 2026 /usr/bin/node /srv/app.js --x\n  102   101 Thu Dec  3 10:00:09 2026 sleep 5\nnot a line"
  const [first, second] = parseUnixProcesses(text)
  expect(first).toMatchObject({ pid: 101, ppid: 1, name: "node", command: "/usr/bin/node /srv/app.js --x" })
  expect(second.startMs - first.startMs).toBe(9000)
  expect(parseUnixProcesses(text)).toHaveLength(2)
})

test("netstat keeps only listening TCP rows, v4 and v6", () => {
  const text = ["  Proto  Local Address  Foreign Address  State  PID", "  TCP    0.0.0.0:5173   0.0.0.0:0   LISTENING   1234", "  TCP    [::]:3000      [::]:0      LISTENING   55", "  TCP    10.0.0.2:5000  1.2.3.4:443  ESTABLISHED 9"].join("\r\n")
  expect(parseNetstat(text)).toEqual([
    { pid: 1234, port: 5173 },
    { pid: 55, port: 3000 },
  ])
})

test("lsof -F output gives each listening port with its process", () => {
  expect(parseLsof("p12\nf5\nn*:5173\nn[::1]:5173\np13\nn127.0.0.1:8080")).toEqual([
    { pid: 12, port: 5173 },
    { pid: 12, port: 5173 },
    { pid: 13, port: 8080 },
  ])
})
