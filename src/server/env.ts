// An env value; a blank one counts as unset.
export function readEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]
  return value === undefined || value.trim() === "" ? undefined : value
}
