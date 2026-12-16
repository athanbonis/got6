// A small, strict reader of one command's arguments, for deciding whether it surely only reads. Pure.
// Deny by default: a name, form or value it is not told about makes the whole parse fail (null).
// No abbreviations, no combined short flags, no guessing: git and gh would take some of those, so each is a card instead.

export type ValueCheck = (value: string) => boolean

export interface OptionSpec {
  // Options without a value, written exactly as typed: "-s", "--short". "-<digits>" is also taken when `count` is set.
  flags: readonly string[]
  // Options with a value. A long one is "--name=value"; a short one has its value in the next word ("-n 5").
  values?: Readonly<Record<string, ValueCheck>>
  // Long options that may also have the value in the next word ("--name value"). "all": every long option (gh).
  separate?: readonly string[] | "all"
  count?: boolean
}

export interface Parsed {
  flags: ReadonlySet<string>
  values: ReadonlyMap<string, readonly string[]>
  // Words that are not options, before and after `--`.
  positionals: readonly string[]
  afterDashes: readonly string[]
  dashes: boolean
}

const COUNT = /^-\d{1,6}$/

export function parseOptions(spec: OptionSpec, args: readonly string[]): Parsed | null {
  const flags = new Set<string>()
  const values = new Map<string, string[]>()
  const positionals: string[] = []
  const afterDashes: string[] = []
  let dashes = false
  const add = (name: string, value: string): boolean => {
    const check = spec.values?.[name]
    if (check === undefined || !check(value)) return false
    values.set(name, [...(values.get(name) ?? []), value])
    return true
  }
  const nextValue = (name: string, at: number): boolean => {
    // A value is never a flag: a word that starts with a dash is refused, not taken as the value.
    const next = args[at + 1]
    return next !== undefined && next !== "" && !next.startsWith("-") && add(name, next)
  }
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at] as string
    if (word === "") return null
    if (dashes) {
      afterDashes.push(word)
      continue
    }
    if (word === "--") {
      dashes = true
      continue
    }
    if (word === "-") return null
    if (word.startsWith("--")) {
      const eq = word.indexOf("=")
      if (eq >= 0) {
        if (!add(word.slice(0, eq), word.slice(eq + 1))) return null
      } else if (spec.flags.includes(word)) flags.add(word)
      else if (spec.values?.[word] !== undefined && (spec.separate === "all" || spec.separate?.includes(word) === true)) {
        if (!nextValue(word, at)) return null
        at += 1
      } else return null
    } else if (word.startsWith("-")) {
      if (spec.flags.includes(word)) flags.add(word)
      else if (spec.count === true && COUNT.test(word)) flags.add("-<n>")
      else if (spec.values?.[word] !== undefined) {
        if (!nextValue(word, at)) return null
        at += 1
      } else return null
    } else positionals.push(word)
  }
  return { flags, values, positionals, afterDashes, dashes }
}

export const isNumber: ValueCheck = (value) => /^\d{1,9}$/.test(value)
export const anyText: ValueCheck = () => true
export const oneOf = (...allowed: string[]): ValueCheck => (value) => allowed.includes(value)
export const matches = (pattern: RegExp): ValueCheck => (value) => pattern.test(value)
