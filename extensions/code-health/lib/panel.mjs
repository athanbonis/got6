// The Today panel answer: one item per branch, grouped by risk. Got6 draws it; we only give plain text and fixed tones.

const TONE = { high: "bad", elevated: "warn", low: "ok" }
const READY_TONE = { no: "bad", "not sure": "warn", yes: "ok" }
const MAX_LINE = 200

const short = (file) => file.split("/").pop()
const fmt = (score) => (score === null ? "–" : score.toFixed(1))

function clip(text, max = MAX_LINE) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

// "Foo.cs 8.1 → 7.4 · bar.ts new 9.0 · +3 more", worst change first, within one line.
export function fileChangesLine(files) {
  const change = (file) => (file.base === null || file.head === null ? 0 : file.head - file.base)
  const order = [...files].sort((a, b) => change(a) - change(b))
  const parts = order.map((file) => (file.status === "D" ? `${short(file.path)} removed` : file.base === null ? `${short(file.path)} new ${fmt(file.head)}` : `${short(file.path)} ${fmt(file.base)} → ${fmt(file.head)}`))
  let line = ""
  for (let k = 0; k < parts.length; k++) {
    const rest = parts.length - k - 1
    const next = line === "" ? parts[k] : `${line} · ${parts[k]}`
    if (next.length + (rest > 0 ? ` · +${rest} more`.length : 0) > MAX_LINE) return `${line} · +${parts.length - k} more`
    line = next
  }
  return line
}

// Mean health of the changed files at base and head (files that exist on both sides).
export function healthChip(files) {
  const both = files.filter((file) => file.base !== null && file.head !== null)
  if (both.length === 0) {
    const fresh = files.filter((file) => file.head !== null)
    if (fresh.length === 0) return { label: "Health", text: "not scored", tone: "muted" }
    const mean = fresh.reduce((sum, file) => sum + file.head, 0) / fresh.length
    return { label: "Health", text: `new files ${mean.toFixed(1)}`, tone: mean >= 7 ? "ok" : "warn" }
  }
  const base = both.reduce((sum, file) => sum + file.base, 0) / both.length
  const head = both.reduce((sum, file) => sum + file.head, 0) / both.length
  const change = head - base
  return { label: "Health", text: `${base.toFixed(1)} → ${head.toFixed(1)}`, tone: change <= -0.5 ? "bad" : change < -0.05 ? "warn" : "ok" }
}

function coverageChip(coverage) {
  if (coverage.state === "none") return { label: "Coverage", text: "not measured", tone: "muted" }
  if (coverage.state === "no-lines") return { label: "Coverage", text: "no changed lines in report", tone: "muted" }
  const text = `${coverage.percent}% of changed lines${coverage.stale ? " (old)" : ""}`
  return { label: "Coverage", text, tone: coverage.percent >= 70 ? "ok" : coverage.percent >= 40 ? "warn" : "bad" }
}

function notesLine(analysis) {
  const notes = []
  if (analysis.cycles.skipped.length > 0) notes.push(`Cycles not checked for ${analysis.cycles.skipped.join(", ")}`)
  if (analysis.unscored > 0) notes.push(`${analysis.unscored} file${analysis.unscored === 1 ? "" : "s"} not scored (other languages)`)
  notes.push(...analysis.incomplete)
  const worst = analysis.files.filter((file) => file.headReasons?.length > 0).sort((a, b) => (a.head ?? 10) - (b.head ?? 10))[0]
  if (worst) notes.unshift(`${short(worst.path)}: ${worst.headReasons.slice(0, 2).join(", ")}`)
  return notes.length === 0 ? null : clip(notes.join(". "))
}

export function branchItem(result) {
  const title = result.branch ?? "(detached)"
  const kind = clip(result.repo, 20)
  if (result.error !== undefined) return { title, kind, group: "problems", tone: "muted", chips: [], lines: [clip(result.error)] }
  const { analysis, risk } = result
  const cycles = analysis.cycles
  const cycleChip = cycles.found.length > 0 ? { label: "Cycles", text: `${cycles.found.length} new`, tone: "bad" } : cycles.checked.length > 0 ? { label: "Cycles", text: "none new", tone: "ok" } : { label: "Cycles", text: "not checked", tone: "muted" }
  const lines = [fileChangesLine(analysis.files), clip(`Why ${risk.tier}: ${risk.reasons.join("; ")}`)]
  const notes = notesLine(analysis)
  if (notes !== null) lines.push(notes)
  return {
    title,
    kind,
    ref: clip(`vs ${result.base}`, 40),
    group: risk.tier,
    tone: TONE[risk.tier],
    chips: [
      { label: "Risk", text: risk.tier, tone: TONE[risk.tier] },
      { label: "Merge-ready", text: risk.mergeReady, tone: READY_TONE[risk.mergeReady] },
      healthChip(analysis.files),
      { label: "Hotspots", text: String(analysis.hotspots.length), tone: analysis.hotspots.length > 0 ? "warn" : "muted" },
      cycleChip,
      coverageChip(analysis.coverage),
    ],
    lines,
  }
}

export function panelAnswer(results, { left = 0, quiet = 0 } = {}) {
  const items = results.map(branchItem)
  const notes = []
  if (quiet > 0) notes.push(`${quiet} branch${quiet === 1 ? "" : "es"} with no changes left out`)
  if (left > 0) notes.push(`${left} more not checked (cap)`)
  return {
    api: 1,
    subtitle: "Changed files vs base, per branch. Read-only checks; scores are our own heuristics.",
    ...(notes.length > 0 ? { note: notes.join("; ") } : {}),
    groups: [
      { id: "high", title: "High risk", emphasis: "high", count: "high risk", empty: "None." },
      { id: "elevated", title: "Worth a look", emphasis: "normal", count: "worth a look", empty: "None." },
      { id: "low", title: "Low risk", emphasis: "low", count: "low risk", empty: "None." },
      { id: "problems", title: "Could not check", emphasis: "low", count: "not checked", empty: "None." },
    ],
    items,
  }
}
