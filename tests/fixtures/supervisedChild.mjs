// A stand-in server for the supervisor test: asks for the hello, notes it, restarts once, then ends.
import { appendFileSync, readFileSync } from "node:fs"

const file = process.argv[2]
process.once("message", (message) => {
  appendFileSync(file, `${JSON.stringify({ message, supervised: process.env.GOT6_SUPERVISED, args: process.argv.slice(3) })}\n`)
  const runs = readFileSync(file, "utf8").trim().split("\n").length
  if (runs === 1) process.send({ kind: "listening", port: 4999 })
  setTimeout(() => process.exit(runs === 1 ? 75 : 3), 20)
})
process.send({ kind: "ready" })
