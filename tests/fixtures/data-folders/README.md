Saved data folders, one per release (0.12 to 0.15), made by that release's own tag code with `generate.mts`
(run from a checkout of the tag: `tsx generate.mts <checkout> <out>`). Each has a repo space, a plain folder
space with no repo, agents, a worktree record, decisions, settings, a lead card, a phone device token and
(0.13 on) a saved key. Paths are placeholders: `/__fixture__` is the folder the repos live in and `/__data__`
is the data folder itself; the upgrade test fills both in. The key is a made-up value.

After `generate.mts`, the absolute paths in `decision-hashes.json` are replaced with `/__data__`:
`sed -i -E 's#<out dir>#/__data__#g' */decision-hashes.json`.
