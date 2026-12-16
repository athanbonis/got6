// A stand-in for a vendor's install script, for tests only. Node built-ins only; it never touches the network.
//   node fake-installer.mjs <mode> <file>
//   ok      writes an executable program at <file> and exits 0
//   nonet   prints a "could not resolve host" line and exits 0 with nothing installed (as `curl | bash` can)
//   fail    prints a line and exits 1
//   denied  prints a permission error and exits 1
//   quiet   exits 0 with nothing installed and nothing printed
//   hang    writes its pid to <file>.pid and runs until it is stopped
import { chmodSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"

const [mode, file] = process.argv.slice(2)
if (mode === "ok") {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, "#!/bin/sh\nexit 0\n")
  chmodSync(file, 0o755)
  console.log("installed")
} else if (mode === "nonet") {
  console.log("curl: (6) Could not resolve host: example.invalid")
} else if (mode === "fail") {
  console.log("unsupported system")
  process.exit(1)
} else if (mode === "denied") {
  console.log("mkdir: cannot create directory: Permission denied")
  process.exit(1)
} else if (mode === "hang") {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(`${file}.pid`, String(process.pid))
  console.log("working")
  setInterval(() => undefined, 1000)
}
