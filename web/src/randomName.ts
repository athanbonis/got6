// A friendly agent name, so nobody has to type one: "athena". Taken names in the space are skipped.
// Figures and creatures from old mythologies and legends; gods of faiths still practised today are left out.
export const MYTHICAL_NAMES: readonly string[] = [
  // Greek
  "achilles", "adonis", "aegis", "aeolus", "agamemnon", "ajax", "alcmene", "amalthea", "andromeda", "antigone",
  "aphrodite", "apollo", "arachne", "ares", "argus", "ariadne", "artemis", "asclepius", "atalanta", "athena",
  "aurora", "bellerophon", "boreas", "calliope", "calypso", "cassandra", "castor", "cepheus", "cerberus",
  "chiron", "circe", "clio", "cronus", "daedalus", "danae", "daphne", "demeter", "dione", "dionysus",
  "echo", "electra", "eos", "erato", "eris", "eros", "europa", "eurydice", "euterpe", "gaia",
  "galatea", "hades", "harmonia", "hebe", "hecate", "hector", "helen", "helios", "hephaestus", "hera",
  "heracles", "hermes", "hestia", "hyperion", "icarus", "ixion", "iris", "jason", "leda", "leto",
  "medea", "medusa", "melpomene", "menelaus", "metis", "minos", "mnemosyne", "morpheus", "nemesis", "nereus",
  "nike", "niobe", "nyx", "oceanus", "odysseus", "orthrus", "orion", "orpheus", "pallas", "pan",
  "pandora", "paris", "patroclus", "pegasus", "penelope", "perseus", "persephone", "phaedra", "phoebe", "pollux",
  "polyhymnia", "poseidon", "priam", "prometheus", "proteus", "psyche", "rhea", "selene", "sisyphus", "terpsichore",
  "thalia", "themis", "theseus", "tethys", "triton", "tyche", "urania", "uranus", "zephyrus", "zeus",
  // Roman
  "aeneas", "bacchus", "ceres", "cupid", "diana", "faunus", "flora", "fortuna", "janus", "juno",
  "jupiter", "juventas", "luna", "mars", "mercury", "minerva", "neptune", "pluto", "pomona", "remus",
  "romulus", "saturn", "sol", "terminus", "venus", "vesta", "victoria", "vulcan",
  // Norse
  "aegir", "baldur", "bragi", "brunhild", "forseti", "freya", "freyr", "frigg", "heimdall", "hel",
  "hermod", "hod", "idun", "loki", "magni", "mimir", "modi", "njord", "odin", "ran",
  "sif", "sigrid", "sigurd", "skadi", "sleipnir", "thor", "tyr", "ullr", "vali", "vidar",
  "ymir", "fenrir", "valkyrie", "huginn", "muninn",
  // Egyptian
  "amun", "anubis", "aten", "bastet", "bes", "geb", "hathor", "horus", "isis", "khepri",
  "khonsu", "maat", "nephthys", "neith", "osiris", "ptah", "atum", "sekhmet", "seshat", "wadjet",
  "shu", "sobek", "tefnut", "thoth",
  // Celtic and Arthurian
  "arthur", "brigid", "cernunnos", "cuchulainn", "dagda", "danu", "epona", "finn", "gawain", "guinevere",
  "lancelot", "lugh", "merlin", "morgan", "nimue", "oisin", "percival", "rhiannon", "taliesin", "tristan",
  // Mesopotamian
  "enki", "enlil", "gilgamesh", "inanna", "ishtar", "marduk", "nabu", "ninurta", "shamash", "tiamat",
  // Creatures
  "basilisk", "centaur", "chimera", "cyclops", "dragon", "griffin", "hydra", "kraken", "leviathan", "manticore",
  "minotaur", "nymph", "phoenix", "roc", "satyr", "siren", "sphinx", "titan", "unicorn", "wyvern",
]

const TRIES = 40

function pick<T>(list: readonly T[], rand: () => number): T {
  return list[Math.min(list.length - 1, Math.floor(rand() * list.length))]
}

export function randomAgentName(taken: readonly string[], rand: () => number = Math.random): string {
  const used = new Set(taken.map((name) => name.toLowerCase()))
  let name = ""
  for (let i = 0; i < TRIES; i++) {
    name = pick(MYTHICAL_NAMES, rand)
    if (!used.has(name)) return name
  }
  // Many agents: any free name before falling back to a number.
  const free = MYTHICAL_NAMES.find((candidate) => !used.has(candidate))
  if (free !== undefined) return free
  let suffix = 2
  while (used.has(`${name}-${suffix}`)) suffix++
  return `${name}-${suffix}`
}
