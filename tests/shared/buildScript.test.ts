import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

// tsc writes main.js without +x, so a linked `got6` stops running after each build.
test("build:server makes the bin file executable", () => {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"))
  const bin: string = pkg.bin.got6
  expect(pkg.scripts["build:server"]).toMatch(new RegExp(`chmodSync\\('${bin.replace(/[./]/g, "\\$&")}',0o755\\)"?$`))
})
