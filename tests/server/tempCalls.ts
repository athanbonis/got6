// Finds direct temp-folder calls in test source: mkdtemp, mkdtempSync and tmpdir(). Tests make temp folders only
// through tests/server/tempDir.ts, which removes them; tests/tempGuard.ts points TMPDIR at the run's folder.
export function directTempCalls(text: string): number[] {
  const lines: number[] = []
  text.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
    if (/\bmkdtemp(Sync)?\s*\(|\btmpdir\s*\(/.test(line)) lines.push(i + 1)
  })
  return lines
}
