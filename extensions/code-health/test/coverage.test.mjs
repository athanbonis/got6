import assert from "node:assert/strict"
import { test } from "node:test"
import { changedLineCoverage, entryFor, parseCobertura, parseLcov, parseReport } from "../lib/coverage.mjs"

const LCOV = "TN:\nSF:C:\\work\\app\\src\\a.ts\nDA:1,1\nDA:2,0\nDA:3,4\nend_of_record\nSF:src/b.ts\nDA:5,0\nend_of_record\n"
const COBERTURA = `<?xml version="1.0"?>
<coverage><packages><package><classes>
<class name="A" filename="Core/A.cs"><lines><line number="10" hits="3"/><line number="11" hits="0"/></lines></class>
<class name="A2" filename="Core/A.cs"><lines><line number="12" hits="1"/></lines></class>
</classes></package></packages></coverage>`

test("parseLcov and parseCobertura: hits per line, paths with forward slashes", () => {
  const lcov = parseLcov(LCOV)
  assert.deepEqual([...lcov.get("C:/work/app/src/a.ts")], [[1, 1], [2, 0], [3, 4]])
  const cob = parseCobertura(COBERTURA)
  assert.deepEqual([...cob.get("Core/A.cs")], [[10, 3], [11, 0], [12, 1]])
  assert.equal(parseReport("coverage/lcov.info", LCOV).size, 2)
  assert.equal(parseReport("coverage.cobertura.xml", COBERTURA).size, 1)
})

test("entryFor: absolute report paths match the repo path at a folder boundary", () => {
  const lcov = parseLcov(LCOV)
  assert.ok(entryFor(lcov, "src/a.ts"))
  assert.equal(entryFor(lcov, "a.ts"), lcov.get("C:/work/app/src/a.ts"))
  assert.equal(entryFor(lcov, "rc/a.ts"), null)
})

test("changedLineCoverage: only changed lines the report knows count", () => {
  const reports = [parseLcov(LCOV), parseCobertura(COBERTURA)]
  const changed = new Map([["src/a.ts", [1, 2, 3, 99]], ["Core/A.cs", [11, 12]], ["other.py", [1]]])
  assert.deepEqual(changedLineCoverage(reports, changed), { known: 5, covered: 3, percent: 60 })
  assert.deepEqual(changedLineCoverage(reports, new Map([["other.py", [1]]])), { known: 0, covered: 0, percent: null })
})
