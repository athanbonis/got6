// The slash commands each engine says it supports, as last reported at a run's start, per engine and model. Kept in memory.
export interface EngineCommandList {
  // Replaces the list for this engine and model.
  set(engine: string, model: string | null, names: readonly string[]): void
  // This model's list; else the engine's latest one (a model switched since has not started yet); null before any.
  get(engine: string, model: string | null): readonly string[] | null
}

export function createEngineCommandList(): EngineCommandList {
  const byKey = new Map<string, readonly string[]>()
  const latest = new Map<string, readonly string[]>()
  const key = (engine: string, model: string | null): string => `${engine}\n${model ?? ""}`
  return {
    set(engine, model, names) {
      byKey.set(key(engine, model), names)
      latest.set(engine, names)
    },
    get(engine, model) {
      return byKey.get(key(engine, model)) ?? latest.get(engine) ?? null
    },
  }
}
