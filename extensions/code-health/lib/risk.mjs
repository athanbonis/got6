// Risk tier and merge-ready from the checks alone, each with short reasons.

export const RULES = {
  bigDrop: 1.5, // a file's health falling this much is high risk
  drop: 0.5, // this much is worth a look
  poorHealth: 5, // a changed file under this is worth a look
  hotspotPoor: 4, // a hotspot under this is high risk
  hotspotHealth: 7, // a busy file under this is a hotspot
  hotspotMinChurn: 5, // commits in the window before a file can be a hotspot
  bigChange: 1000, // changed lines
  lowCoverage: 40, // percent of changed lines run by tests: high risk under this
  someCoverage: 70, // worth a look under this
}

const delta = (file) => (file.base === null || file.head === null ? 0 : file.head - file.base)

// Files busy in the window (at least hotspotMinChurn commits and in the top tenth) with health under hotspotHealth at head.
export function findHotspots(files, churn, rules = RULES) {
  const counts = [...churn.values()].filter((count) => count > 0).sort((a, b) => a - b)
  const top = counts.length === 0 ? Infinity : counts[Math.floor(counts.length * 0.9)]
  const floor = Math.max(rules.hotspotMinChurn, top)
  return files
    .filter((file) => file.head !== null && file.head < rules.hotspotHealth && (churn.get(file.path) ?? 0) >= floor)
    .map((file) => ({ path: file.path, churn: churn.get(file.path), head: file.head }))
    .sort((a, b) => b.churn * (10 - b.head) - a.churn * (10 - a.head))
}

const short = (file) => file.split("/").pop()
const one = (score) => score.toFixed(1)

export function assessRisk(analysis, rules = RULES) {
  const high = []
  const elevated = []
  for (const cycle of analysis.cycles.found) high.push(`new cycle ${cycle.map(short).join(" → ")}`)
  for (const file of analysis.files) {
    const change = delta(file)
    if (change <= -rules.bigDrop) high.push(`${short(file.path)} health ${one(file.base)} → ${one(file.head)}`)
    else if (change <= -rules.drop) elevated.push(`${short(file.path)} health ${one(file.base)} → ${one(file.head)}`)
    else if (file.head !== null && file.head < rules.poorHealth) elevated.push(`${short(file.path)} at health ${one(file.head)}`)
  }
  for (const spot of analysis.hotspots) {
    const text = `${short(spot.path)} is a hotspot (${spot.churn} commits, health ${one(spot.head)})`
    if (spot.head < rules.hotspotPoor) high.push(text)
    else elevated.push(text)
  }
  if (analysis.changedLines > rules.bigChange) elevated.push(`large change (${analysis.changedLines} lines)`)
  const cover = analysis.coverage
  if (cover.state === "measured" && cover.percent < rules.lowCoverage) high.push(`${cover.percent}% of changed lines covered`)
  else if (cover.state === "measured" && cover.percent < rules.someCoverage) elevated.push(`${cover.percent}% of changed lines covered`)

  const tier = high.length > 0 ? "high" : elevated.length > 0 ? "elevated" : "low"
  const reasons = tier === "low" ? ["No warning signs in these checks."] : [...high, ...elevated]
  const mergeReady = tier === "high" ? "no" : tier === "elevated" || analysis.incomplete.length > 0 ? "not sure" : "yes"
  return { tier, reasons, mergeReady }
}
