// Kept so old settings keep working until `got6 setup` removes them.
// An older version ran this as a Claude Code hook; it now reads its input and does nothing. Node built-ins only.
process.on("uncaughtException", () => process.exit(0))
process.stdin.on("error", () => process.exit(0))
process.stdin.on("end", () => process.exit(0))
process.stdin.resume()
