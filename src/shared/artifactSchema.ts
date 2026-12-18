// Structured artifacts: an agent sends JSON for a report, a comparison, a decision or a plan; Got6 checks it here and
// draws it with its own components. Text only: the web never renders an agent's string as HTML. Pure, no dependencies.

export const ARTIFACT_TYPES = ["report", "compare", "decision", "plan"] as const
export type ArtifactType = (typeof ARTIFACT_TYPES)[number]

export const TONES = ["ok", "warn", "needs", "idle"] as const
export type Tone = (typeof TONES)[number]
export const STEP_STATUSES = ["done", "doing", "blocked", "todo"] as const
export type StepStatus = (typeof STEP_STATUSES)[number]

// The kit's limits.
export const LIMITS = {
  title: { words: 12, chars: 90 },
  lede: { words: 25, chars: 200 },
  bullet: { words: 15, chars: 120 },
  label: { words: 8, chars: 60 },
  text: { words: 40, chars: 280 },
  cell: { words: 8, chars: 60 },
  sections: 6,
  bullets: 6,
  stats: 4,
  tags: 6,
  callouts: 3,
  columns: 5,
  rows: 7,
  options: { min: 2, max: 4 },
  pros: 4,
  stepsPerGroup: 5,
  groups: 4,
} as const

export type Pill = { pill: string; tone?: Tone }
export type Cell = string | Pill
export interface ReportArtifact {
  type: "report"
  title: string
  summary?: string
  tags?: { t: string; tone?: Tone }[]
  callouts?: { tone: Tone; title: string; text: string }[]
  stats?: { label: string; value: string; delta?: string; good?: boolean }[]
  sections?: { title: string; text?: string; bullets?: string[] }[]
  table?: { caption?: string; columns: string[]; numeric?: number[]; rows: Cell[][] }
}
export interface CompareArtifact {
  type: "compare"
  title: string
  summary?: string
  options: { name: string; tag?: string; tone?: Tone; pick?: boolean; preview?: string; pros?: string[]; cons?: string[] }[]
}
export interface DecisionArtifact {
  type: "decision"
  question: string
  context?: string
  recommend?: string
  options: { id: string; label: string; why?: string }[]
}
export interface PlanStep {
  title: string
  detail?: string
  status: StepStatus
}
export interface PlanArtifact {
  type: "plan"
  title: string
  summary?: string
  waiting?: string
  steps?: PlanStep[]
  groups?: { title?: string; steps: PlanStep[] }[]
}
export type Artifact = ReportArtifact | CompareArtifact | DecisionArtifact | PlanArtifact

export type ArtifactCheck = { ok: true; artifact: Artifact } | { ok: false; errors: string[] }

const MAX_ERRORS = 12

class Errors {
  readonly list: string[] = []
  add(path: string, problem: string): void {
    if (this.list.length < MAX_ERRORS) this.list.push(`${path}: ${problem}`)
  }
}

type Limit = { words: number; chars: number }
type Obj = Record<string, unknown>

const isObj = (value: unknown): value is Obj => typeof value === "object" && value !== null && !Array.isArray(value)
const join = (path: string, key: string): string => (path === "" ? key : `${path}.${key}`)
const wordCount = (text: string): number => text.trim().split(/\s+/).filter((word) => word !== "").length

function text(value: unknown, path: string, errors: Errors, limit: Limit): void {
  if (typeof value !== "string") return errors.add(path, `must be text, got ${describe(value)}`)
  if (value.trim() === "") return errors.add(path, "must not be empty")
  const words = wordCount(value)
  if (words > limit.words) return errors.add(path, `at most ${limit.words} words (has ${words})`)
  if (value.length > limit.chars) errors.add(path, `at most ${limit.chars} characters (has ${value.length})`)
}

function describe(value: unknown): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return "a list"
  return typeof value === "object" ? "an object" : `a ${typeof value}`
}

function oneOf(value: unknown, path: string, errors: Errors, allowed: readonly string[]): void {
  if (typeof value !== "string" || !allowed.includes(value)) errors.add(path, `must be one of ${allowed.join(", ")}${typeof value === "string" ? ` (got "${value.slice(0, 30)}")` : ""}`)
}

function flag(value: unknown, path: string, errors: Errors): void {
  if (typeof value !== "boolean") errors.add(path, `must be true or false, got ${describe(value)}`)
}

function list(value: unknown, path: string, errors: Errors, max: number, min = 0): unknown[] | null {
  if (!Array.isArray(value)) {
    errors.add(path, `must be a list, got ${describe(value)}`)
    return null
  }
  if (value.length < min) errors.add(path, `needs at least ${min} items (has ${value.length})`)
  if (value.length > max) errors.add(path, `at most ${max} items (has ${value.length})`)
  return value.slice(0, max)
}

type Field = (value: unknown, path: string, errors: Errors) => void
interface Shape {
  required?: Record<string, Field>
  optional?: Record<string, Field>
}

// An object with exactly these keys: a missing required key, a wrong value and an unknown key each give one error.
function shape(value: unknown, path: string, errors: Errors, spec: Shape, always: readonly string[] = []): void {
  if (!isObj(value)) return errors.add(path === "" ? "(artifact)" : path, `must be an object, got ${describe(value)}`)
  const known = new Set([...always, ...Object.keys(spec.required ?? {}), ...Object.keys(spec.optional ?? {})])
  for (const key of Object.keys(value)) if (!known.has(key)) errors.add(join(path, key), `unknown key (allowed: ${[...known].filter((name) => !always.includes(name)).join(", ")})`)
  for (const [key, field] of Object.entries(spec.required ?? {})) {
    if (value[key] === undefined || value[key] === null) errors.add(join(path, key), "required")
    else field(value[key], join(path, key), errors)
  }
  for (const [key, field] of Object.entries(spec.optional ?? {})) if (value[key] !== undefined && value[key] !== null) field(value[key], join(path, key), errors)
}

const t = (limit: Limit): Field => (value, path, errors) => text(value, path, errors, limit)
const tone: Field = (value, path, errors) => oneOf(value, path, errors, TONES)
const bool: Field = flag
const items =
  (max: number, each: Field, min = 0): Field =>
  (value, path, errors) => {
    const entries = list(value, path, errors, max, min)
    entries?.forEach((entry, index) => each(entry, `${path}[${index}]`, errors))
  }
const object =
  (spec: Shape): Field =>
  (value, path, errors) =>
    shape(value, path, errors, spec)
const bullets: Field = items(LIMITS.bullets, t(LIMITS.bullet))

const pill: Field = object({ required: { pill: t(LIMITS.cell) }, optional: { tone } })
const cell: Field = (value, path, errors) => (typeof value === "string" ? text(value, path, errors, LIMITS.cell) : pill(value, path, errors))
const column: Field = (value, path, errors) => {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return
  errors.add(path, "must be a column number counted from 0")
}

function tableField(value: unknown, path: string, errors: Errors): void {
  shape(value, path, errors, {
    required: { columns: items(LIMITS.columns, t(LIMITS.cell), 1), rows: items(LIMITS.rows, items(LIMITS.columns, cell, 1), 1) },
    optional: { caption: t(LIMITS.label), numeric: items(LIMITS.columns, column) },
  })
  if (!isObj(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return
  const width = value.columns.length
  value.rows.forEach((row, index) => {
    if (Array.isArray(row) && row.length !== width) errors.add(`${path}.rows[${index}]`, `needs ${width} cells to match columns (has ${row.length})`)
  })
}

const stepField: Field = object({ required: { title: t(LIMITS.label), status: (value, path, errors) => oneOf(value, path, errors, STEP_STATUSES) }, optional: { detail: t(LIMITS.bullet) } })

const REPORT: Shape = {
  required: { title: t(LIMITS.title) },
  optional: {
    summary: t(LIMITS.lede),
    tags: items(LIMITS.tags, object({ required: { t: t(LIMITS.cell) }, optional: { tone } })),
    callouts: items(LIMITS.callouts, object({ required: { tone, title: t(LIMITS.label), text: t(LIMITS.bullet) } })),
    stats: items(LIMITS.stats, object({ required: { label: t(LIMITS.cell), value: t(LIMITS.cell) }, optional: { delta: t(LIMITS.cell), good: bool } })),
    sections: items(LIMITS.sections, object({ required: { title: t(LIMITS.label) }, optional: { text: t(LIMITS.text), bullets } })),
    table: tableField,
  },
}

const COMPARE: Shape = {
  required: {
    title: t(LIMITS.title),
    options: items(LIMITS.options.max, object({ required: { name: t(LIMITS.label) }, optional: { tag: t(LIMITS.cell), tone, pick: bool, preview: t(LIMITS.text), pros: items(LIMITS.pros, t(LIMITS.bullet)), cons: items(LIMITS.pros, t(LIMITS.bullet)) } }), LIMITS.options.min),
  },
  optional: { summary: t(LIMITS.lede) },
}

const DECISION: Shape = {
  required: { question: t(LIMITS.title), options: items(LIMITS.options.max, object({ required: { id: t({ words: 1, chars: 30 }), label: t(LIMITS.label) }, optional: { why: t(LIMITS.bullet) } }), LIMITS.options.min) },
  optional: { context: t(LIMITS.lede), recommend: t({ words: 1, chars: 30 }) },
}

const PLAN: Shape = {
  required: { title: t(LIMITS.title) },
  optional: {
    summary: t(LIMITS.lede),
    waiting: t(LIMITS.bullet),
    steps: items(LIMITS.stepsPerGroup, stepField, 1),
    groups: items(LIMITS.groups, object({ required: { steps: items(LIMITS.stepsPerGroup, stepField, 1) }, optional: { title: t(LIMITS.label) } }), 1),
  },
}

const SPECS: Record<ArtifactType, Shape> = { report: REPORT, compare: COMPARE, decision: DECISION, plan: PLAN }

// Rules that need more than one field.
function across(value: Obj, type: ArtifactType, errors: Errors): void {
  if (type === "report" && ["stats", "sections", "table", "callouts"].every((key) => value[key] === undefined)) errors.add("(report)", "add at least one of stats, sections, table, callouts")
  if (type === "plan" && (value.steps === undefined) === (value.groups === undefined)) errors.add("steps", "send either steps or groups, one of them")
  if (type === "compare" && Array.isArray(value.options) && value.options.filter((option) => isObj(option) && option.pick === true).length > 1) errors.add("options", "only one option may have pick: true")
  if (type === "decision" && Array.isArray(value.options)) {
    const ids = value.options.flatMap((option) => (isObj(option) && typeof option.id === "string" ? [option.id] : []))
    ids.forEach((id, index) => {
      if (ids.indexOf(id) !== index) errors.add(`options[${index}].id`, `duplicate id "${id}"`)
    })
    if (typeof value.recommend === "string" && !ids.includes(value.recommend)) errors.add("recommend", `must match an option id (${ids.join(", ")})`)
  }
}

// The artifact when it fits, else every problem found (at most MAX_ERRORS), each as "path: what is wrong".
export function checkArtifact(input: unknown): ArtifactCheck {
  const errors = new Errors()
  if (!isObj(input)) return { ok: false, errors: [`(artifact): must be an object, got ${describe(input)}`] }
  const type = input.type
  if (typeof type !== "string" || !(ARTIFACT_TYPES as readonly string[]).includes(type)) return { ok: false, errors: [`type: must be one of ${ARTIFACT_TYPES.join(", ")}`] }
  const kind = type as ArtifactType
  shape(input, "", errors, SPECS[kind], ["type"])
  across(input, kind, errors)
  return errors.list.length === 0 ? { ok: true, artifact: input as unknown as Artifact } : { ok: false, errors: errors.list }
}

// What the web may trust after a stored file is read back: the same check, no throw.
export function artifactFrom(value: unknown): Artifact | null {
  const checked = checkArtifact(value)
  return checked.ok ? checked.artifact : null
}

// Plan steps, flat, with the group's title on its first step; the plan's own order.
export function planSteps(plan: PlanArtifact): { group?: string; step: PlanStep }[] {
  if (plan.steps !== undefined) return plan.steps.map((step) => ({ step }))
  return (plan.groups ?? []).flatMap((group) => group.steps.map((step, index) => ({ ...(index === 0 && group.title !== undefined ? { group: group.title } : {}), step })))
}

// The one-line name of an artifact, for a chip.
export function artifactTitle(artifact: Artifact): string {
  return artifact.type === "decision" ? artifact.question : artifact.title
}
