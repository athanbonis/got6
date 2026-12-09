# code-health (Got6 extension)

A Today panel with code health evidence for each branch checked out in a git folder you pick: the folder's own checkout and its worktrees (where Got6's agents work). Node only, no dependencies. Read-only.

## Use

Turn on Extensions (beta), add this folder, then set:

- **Git folder to check**: the top of a git checkout. Its worktrees are checked too. A second folder is optional.
- **Base branch**: empty means origin's default branch, else `main`, else `master`.
- **Months of history for hotspots**: 1 to 36, default 6.

The panel runs every 5 minutes; **Recompute** runs it now.

## What it shows

One item per branch (up to 12; branches with no changes are left out), grouped High risk / Worth a look / Low risk. Each compares the checkout as it is now (uncommitted and new files included) with its merge base on the base branch.

- **Chips**: Risk, Merge-ready, Health (mean of the changed files, base → now), Hotspots, Cycles, Coverage.
- **Lines**: each changed file's health ("Foo.cs 8.1 → 7.4", worst first); why the risk tier; what was not checked.

## Health score (1 to 10)

10 minus these penalties, read from the source with comments and strings taken out. Scored: TS/JS, C#, Python, Go, Java. Other files are counted as "not scored".

| Measure | Cost |
|---|---|
| Function over 50 lines | 0.5 each (1 over 100 lines), at most 3 |
| Nesting over 3 levels of if/for/while/try/... in a function | 0.75 per level over, at most 2.25 |
| Function over 5 parameters | 0.25 each, at most 1 |
| File over 400 code lines | 1 per further 400, at most 2 |
| Duplicated lines (runs of 6 lines found twice in the file) over 5% | share × 10, at most 2 |

Functions are found by their braces (or indentation in Python), so it is a heuristic: a strange header can be missed. The reasons for a file's score are shown for its worst file.

## Other checks

- **Hotspots**: changed files with at least 5 commits in the window, in the top tenth by commits, and health under 7 now. Churn is counted on the base side (`git log` up to the merge base).
- **New cycles**: import graphs for TS/JS (relative imports, not `import type` or dynamic `import()`), Python (top-level imports) and C# (namespaces through `using`). A cycle is new when it goes through a changed file and was not there at base. Go is skipped (its compiler refuses cycles), and so is Java.
- **Coverage**: only from a report already in the checkout (`lcov.info`, Cobertura XML such as `coverage.cobertura.xml` or Python's `coverage.xml`), up to 4 folders deep. It shows the share of changed lines the report ran, and "(old)" when the report is older than the changes. No report: "not measured". Tests are never run.

## Risk and merge-ready

- **High**: a new cycle; a file's health falls 1.5 or more; a hotspot under 4; under 40% of changed lines covered.
- **Worth a look (elevated)**: a fall of 0.5 or more; a changed file under 5; any hotspot; over 1000 changed lines; under 70% covered.
- **Low**: none of these.
- **Merge-ready**: no when high, not sure when elevated or something was not checked, else yes. It reflects only these checks, not a review.

## Safety

- Never writes to the repos. git runs without a shell, only `rev-parse`, `worktree list`, `merge-base`, `diff`, `ls-files`, `log`, `cat-file` and `symbolic-ref`, with `GIT_OPTIONAL_LOCKS=0` so the index is never refreshed.
- Caps: 15 s per git call, 32 MB of output, 60 s per run, 12 branches, 200 scored files and 4000 graph files per branch, 512 KB per source file. Links (symlinks) are not followed.
- Results are cached in the extension's data folder, keyed by the commits, changed files and their times, the reports and the day.

## Tests

```bash
node --test test/*.test.mjs
```

Pure modules use small invented sources; `test/run.test.mjs` makes tiny git repos in a temp folder.
