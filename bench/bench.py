#!/usr/bin/env python3
"""Token-cost bench for Got6. Never part of `pnpm test`; it starts real `claude`, on the orderify account only.
  python3 bench/bench.py run --tasks e019bd7 --runs 1 [--arm baseline,lever2] [--budget 35] [--jobs 2]
  (--budget / --max-total is the TOTAL: what runs/ already cost counts against it.
   run skips task/run pairs that already have a JSON in runs/ made with the task's current text version)
  python3 bench/bench.py report          # rebuild the HTML page from the JSON files
See bench/README.md."""
import argparse, collections, concurrent.futures as cf, glob, html, json, os, posixpath, re, shutil, statistics, subprocess, sys, threading, time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORDERIFY = os.path.expanduser("~/.claude-orderify")
WORK = os.environ.get("BENCH_WORK") or os.path.expanduser("~/Got6/bench-work")  # BENCH_WORK: for dry checks
OUT = os.environ.get("BENCH_OUT") or os.path.expanduser("~/Got6/spaces/lead-desk/token-research/bench")  # BENCH_OUT: for dry checks
TASKS = {"e019bd7": "small", "e091142": "small", "884bb87": "small", "979bd62": "medium", "a26fa5d": "medium", "95fa6e4": "large"}
REVIEW_MODEL = "claude-sonnet-5-5"
AGENT_MODEL = "claude-opus-5-5"  # pinned; Got6 passes no effort flag unless the owner picks one, so none here
AGENT_TIMEOUT = 40 * 60
# $ per MTok of uncached input, and weights by kind: the same numbers as token-research/measure.py.
PRICE = {"opus": 4.0, "sonnet": 2.0, "haiku": 0.10, "fable": 8.0}
W = {"in": 1.0, "w5m": 1.25, "w1h": 2.0, "read": 0.05, "out": 5.0}
spent = 0.0
halt = None  # set when the agent hits a usage or rate limit: later runs are skipped, never retried
reserve = 1.5  # $ kept free for one more run: the costliest run seen so far, at least $1.50
lock = threading.Lock()


def sh(cmd, cwd=None, env=None, timeout=None, check=False, inp=None):
    p = subprocess.run(cmd, cwd=cwd, env=env, text=True, capture_output=True, timeout=timeout, input=inp)
    if check and p.returncode:
        raise RuntimeError(f"{cmd[:3]} failed: {p.stderr[-500:]}")
    return p


def claude_env():
    if os.environ.get("CLAUDE_CONFIG_DIR") != ORDERIFY:
        sys.exit(f"Refusing to run: CLAUDE_CONFIG_DIR must be {ORDERIFY} (the orderify account).")
    env = dict(os.environ)
    env.pop("ANTHROPIC_API_KEY", None)
    env.pop("ANTHROPIC_AUTH_TOKEN", None)
    return env


# ---- what "baseline" means: today's Got6 agent run (see README) ----
def baseline_args(guidance, cwd):
    return ["claude", "-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "auto", "--model", AGENT_MODEL,
            "--autocompact", "200000", "--append-system-prompt", guidance,
            "--settings", json.dumps({"idleCompaction": False})]


def baseline_env(env):
    e = dict(env)
    e.update({"CLAUDE_CODE_SUBAGENT_MODEL": "sonnet", "CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS": "3",
              "CLAUDE_CODE_PROMPT_CACHE_TTL": "1h", "CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL": "5m",
              "ENABLE_PROMPT_CACHING_1H": "1", "CLAUDE_CODE_WORKER_CHECKIN_SCHEDULE": ""})
    return e


# Arms: "guidance" is appended to Got6's guidance, "env" added to the run, "delegate" adds Got6's sub-agent text
# (DELEGATE_INSTRUCTION) after the reply text, as Got6 sends it. "base" is the arm a lever is compared against.
ARMS = {
    "baseline": {"guidance": "", "env": {}},
    "lever2": {  # report.md lever 2: smaller tool output, shorter replies
        "guidance": "Keep tool output small: find code with grep -n first, then read ranges of 80 lines or fewer. "
                    "Run git diff --stat before a full diff. Run tests with --reporter=dot and look only at failures. "
                    "Keep your final reply to 5 short lines.",
        "env": {"BASH_MAX_OUTPUT_LENGTH": "10000"},
        "base": "baseline",
    },
    "delegate": {"guidance": "", "env": {}, "delegate": True, "base": "baseline"},
    "lever1": {  # report.md lever 1: fresh helpers with a short brief, no forks
        "guidance": "For a helper, use a fresh helper with a brief, not a fork.",
        "env": {}, "delegate": True, "base": "delegate",
    },
    "lever3": {"guidance": "", "env": {"CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS": "1"}, "delegate": True, "base": "delegate"},  # helper ceiling 1 (Got6 default 3)
}


def guidance_text():
    # bench/guidance.txt is generated from Got6's real code by `npx tsx bench/make-guidance.ts` (see README).
    return open(os.path.join(REPO, "bench", "guidance.txt")).read().strip()


def test_hints(sha, files):
    """Hidden test paths, and the names those tests import from the code (import lines only, never the test bodies)."""
    out = []
    for f in files:
        src = sh(["git", "show", f"{sha}:{f}"], cwd=REPO).stdout
        for m in re.finditer(r'import\s+(?:type\s+)?(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\})?\s*(?:\*\s+as\s+(\w+)\s*)?from\s+"(\.[^"]+)"', src):
            default, named, star, mod = m.groups()
            path = posixpath.normpath(posixpath.join(posixpath.dirname(f), mod))
            if not path.startswith("src/") and not path.startswith("web/"):
                continue
            names = [n.strip() for n in (named or "").split(",") if n.strip()]
            if default: names.insert(0, f"default as {default}")
            if star: names.insert(0, f"* as {star}")
            out.append(f"- {path.removesuffix('.js')}.ts: {', '.join(names)}")
    paths = "\n".join(f"- {f}" for f in files)
    return ("Hidden tests that must pass after your change (do not look for them; they are added later):\n" + paths +
            "\nThey import these names from the source, so they must exist with these names:\n" + "\n".join(out))


def fixes():
    """bench/task-fixes.json: {sha: {"version": 2, "text": ..., "pending": true?}}. A fix with "pending" is written but not applied yet."""
    path = os.path.join(REPO, "bench", "task-fixes.json")
    data = json.load(open(path)) if os.path.exists(path) else {}
    return {k: v for k, v in data.items() if not v.get("pending")}


def task_version(sha):
    """1 when the task has no fix; else the fix's version. Runs made with another version are void on the page."""
    return fixes().get(sha, {}).get("version", 1)


def task_text(sha):
    fix = fixes().get(sha)
    if fix:
        return fix["text"].strip()
    cache = os.path.join(REPO, "bench", "tasks.json")
    data = json.load(open(cache)) if os.path.exists(cache) else {}
    if sha not in data:
        p = sh(["gh", "pr", "list", "--search", sha, "--state", "merged", "--json", "title,body", "--limit", "1"], cwd=REPO)
        prs = json.loads(p.stdout or "[]") if p.returncode == 0 else []
        data[sha] = (prs[0]["title"] + "\n\n" + (prs[0]["body"] or "")) if prs else sh(["git", "show", "-s", "--format=%s%n%n%b", sha], cwd=REPO).stdout
        json.dump(data, open(cache, "w"), indent=1)
    return data[sha].strip()


# ---- cost: measure.py's per-call weights, over one run's session files ----
def measure(folders):
    c = collections.Counter()
    tool_chars = 0
    for folder in folders:
        for path in glob.glob(folder + "/**/*.jsonl", recursive=True):
            seen, names = set(), {}
            for line in open(path, errors="replace"):
                try:
                    d = json.loads(line)
                except ValueError:
                    continue
                m = d.get("message") or {}
                if d.get("type") == "assistant":
                    for b in m.get("content") or []:  # helper launches (Task/Agent tool), forks included
                        if isinstance(b, dict) and b.get("type") == "tool_use" and b.get("name") in ("Task", "Agent"):
                            c["helpers"] += 1
                    rid = d.get("requestId") or m.get("id")
                    u = m.get("usage")
                    if not u or rid in seen:
                        continue
                    seen.add(rid)
                    cc = u.get("cache_creation") or {}
                    w1h, w5m = cc.get("ephemeral_1h_input_tokens", 0) or 0, cc.get("ephemeral_5m_input_tokens", 0) or 0
                    tot = u.get("cache_creation_input_tokens", 0) or 0
                    if w1h + w5m < tot:
                        w5m += tot - w1h - w5m
                    k = {"in": u.get("input_tokens", 0) or 0, "w5m": w5m, "w1h": w1h, "read": u.get("cache_read_input_tokens", 0) or 0, "out": u.get("output_tokens", 0) or 0}
                    for n, v in k.items():
                        c[n] += v
                    c["calls"] += 1
                    model = m.get("model", "")
                    if "opus" not in model:
                        c["non_opus_calls"] += 1
                    base = next((v for kk, v in PRICE.items() if kk in model), None)
                    if base is None:
                        c["unpriced_calls"] += 1
                        base = 0.0
                    c["usd"] += base / 1e6 * sum(W[n] * v for n, v in k.items())
                elif d.get("type") == "user" and isinstance(m.get("content"), list):
                    for b in m["content"]:
                        if isinstance(b, dict) and b.get("type") == "tool_result":
                            x = b.get("content")
                            tool_chars += len(x) if isinstance(x, str) else sum(len(json.dumps(y)) for y in (x or []))
    out = dict(c)
    out["write"] = c["w5m"] + c["w1h"]
    out["helpers"] = c["helpers"]
    out["tool_result_tokens"] = tool_chars // 4
    out["usd"] = round(c["usd"], 4)
    return out


def project_dirs(cwd):
    # Claude names a project folder after the cwd with / and . turned into -.
    real = os.path.realpath(cwd)
    name = real.replace("/", "-").replace(".", "-")
    return glob.glob(os.path.join(ORDERIFY, "projects", name + "*"))


# ---- one run ----
def review(task, diff, env, rid):
    cwd = os.path.join(WORK, "reviews", rid)
    os.makedirs(cwd, exist_ok=True)
    prompt = open(os.path.join(REPO, "bench", "review-prompt.md")).read() + "\n\nTASK:\n" + task + "\n\nDIFF:\n" + diff[:150_000]
    p = sh(["claude", "-p", "--model", REVIEW_MODEL, "--tools", "", "--disable-slash-commands", "--setting-sources", "user", "--output-format", "json"], cwd=cwd, env=env, inp=prompt, timeout=600)
    cost = measure(project_dirs(cwd))
    score = None
    try:
        text = json.loads(p.stdout)["result"]
        score = json.loads(text[text.index("{"):text.rindex("}") + 1])
    except Exception as e:
        score = {"error": f"unparsed: {e}", "raw": (p.stdout or p.stderr)[-300:]}
    shutil.rmtree(cwd, ignore_errors=True)
    return score, cost


def limit_seen(stdout):
    """A usage or rate limit in the agent's stream-json: a rate_limit_event that is not plain "allowed", or an error result
    about a limit. Returns a short note, or None."""
    for line in stdout.splitlines():
        try:
            d = json.loads(line)
        except ValueError:
            continue
        if not isinstance(d, dict):
            continue
        if "rate_limit" in str(d.get("type", "")):
            st = str((d.get("rate_limit_info") or {}).get("status", ""))
            if st and st != "allowed":
                return f"rate_limit_event {st}"
        if d.get("type") == "result" and d.get("is_error"):
            txt = f'{d.get("api_error_status", "")} {d.get("result", "")}'
            if re.search(r"limit|429", txt, re.I):
                return "error result: " + txt[:160]
    return None


def run_one(sha, n, budget, env, arm="baseline"):
    global spent, reserve, halt
    with lock:
        if halt:
            return {"task": sha, "run": n, "arm": arm, "skipped": "limit", "limit": halt}
        if budget is not None and spent + reserve > budget:  # stop before a run could take the total past the budget
            return {"task": sha, "run": n, "arm": arm, "skipped": "budget", "spent": round(spent, 2)}
    rid = f"{sha}-{arm}-{n}-{int(time.time())}"
    wt = os.path.join(WORK, rid)
    res = {"task": sha, "run": n, "arm": arm, "size": TASKS[sha], "id": rid, "task_version": task_version(sha)}
    t0 = time.time()
    try:
        task = task_text(sha)
        files = [f for f in sh(["git", "diff", "--name-only", sha + "^", sha, "--", "tests/"], cwd=REPO).stdout.split() if f.endswith(".test.ts")]
        hints = test_hints(sha, files)
        os.makedirs(WORK, exist_ok=True)
        sh(["git", "worktree", "add", "--detach", wt, sha + "^"], cwd=REPO, check=True)
        os.symlink(os.path.join(REPO, "node_modules"), os.path.join(wt, "node_modules"))
        excl = sh(["git", "rev-parse", "--git-path", "info/exclude"], cwd=wt).stdout.strip()
        excl = excl if os.path.isabs(excl) else os.path.join(wt, excl)
        os.makedirs(os.path.dirname(excl), exist_ok=True)
        open(excl, "a").write("\nnode_modules\n")
        prompt = task + "\n\n" + hints + "\n\n" + open(os.path.join(REPO, "bench", "reply-instruction.txt")).read().strip()
        if ARMS[arm].get("delegate"):
            prompt += "\n\n" + open(os.path.join(REPO, "bench", "delegate-instruction.txt")).read().strip()
        guidance = (guidance_text() + "\n\n" + ARMS[arm]["guidance"]).strip()
        p = sh(baseline_args(guidance, wt) + [prompt], cwd=wt, env={**baseline_env(env), **ARMS[arm]["env"]}, timeout=AGENT_TIMEOUT)
        res["agent_exit"] = p.returncode
        res["agent_tail"] = (p.stdout[-400:] if p.returncode else "")
        res["agent_seconds"] = round(time.time() - t0)
        lim = limit_seen(p.stdout)
        if lim:
            res["limit"] = lim
            with lock:
                halt = lim
        res["cost"] = measure(project_dirs(wt))
        sh(["git", "add", "-A", "-N", "."], cwd=wt)
        diff = sh(["git", "diff", sha + "^"], cwd=wt).stdout
        res["diff_lines"] = diff.count("\n")
        # hidden tests: the commit's own test files, then the two typechecks
        sh(["git", "checkout", sha, "--", *files], cwd=wt, check=True)
        t = sh(["npx", "vitest", "run", *files], cwd=wt, timeout=900)
        t1 = sh(["npx", "tsc", "--noEmit"], cwd=wt, timeout=900)
        t2 = sh(["npx", "tsc", "--noEmit", "-p", "web/tsconfig.json"], cwd=wt, timeout=900)
        logs = os.path.join(OUT, "runs")
        os.makedirs(logs, exist_ok=True)
        for name, pr in (("tests", t), ("tsc", t1), ("tsc-web", t2)):
            open(os.path.join(logs, f"{rid}.{name}.log"), "w").write(f"exit {pr.returncode}\n{pr.stdout}\n{pr.stderr}")
        res["logs"] = {n: os.path.join(logs, f"{rid}.{n}.log") for n in ("tests", "tsc", "tsc-web")}
        res["task_text_hints"] = hints
        res["checks"] = {"tests": t.returncode == 0, "tsc": t1.returncode == 0, "tsc_web": t2.returncode == 0}
        res["checks_tail"] = (t.stdout + t.stderr)[-300:] if t.returncode else ""
        res["pass"] = all(res["checks"].values())
        res["review"], res["review_cost"] = review(task, diff, env, rid)
    except Exception as e:  # keep the run's record whatever failed
        res["error"] = str(e)[:500]
    finally:
        sh(["git", "worktree", "remove", "--force", wt], cwd=REPO)
        shutil.rmtree(wt, ignore_errors=True)
    res["wall_seconds"] = round(time.time() - t0)
    with lock:
        c = res.get("cost", {}).get("usd", 0) + res.get("review_cost", {}).get("usd", 0)
        spent += c
        reserve = max(reserve, c)
    os.makedirs(os.path.join(OUT, "runs"), exist_ok=True)
    json.dump(res, open(os.path.join(OUT, "runs", rid + ".json"), "w"), indent=1)
    return res


def take_lock():
    """One bench at a time. After a kill (a restart), clean what the killed run left: agent processes still working in
    WORK and its worktree folders. Finished runs keep their JSON, so a re-run skips them; at most the run in flight is lost."""
    os.makedirs(WORK, exist_ok=True)
    lock_file = os.path.join(WORK, "bench.pid")
    try:
        old = int(open(lock_file).read().strip())
        os.kill(old, 0)
        sys.exit(f"Another bench run is going (pid {old}); stop it first.")
    except (OSError, ValueError):
        pass
    open(lock_file, "w").write(str(os.getpid()))
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            if os.readlink(f"/proc/{pid}/cwd").startswith(WORK + "/"):
                os.kill(int(pid), 15)
                print("stopped leftover agent", pid, flush=True)
        except OSError:
            pass
    for d in glob.glob(os.path.join(WORK, "*")):
        if os.path.isdir(d) and os.path.basename(d) != "reviews":
            sh(["git", "worktree", "remove", "--force", d], cwd=REPO)
            shutil.rmtree(d, ignore_errors=True)
            print("removed leftover worktree", d, flush=True)
    sh(["git", "worktree", "prune"], cwd=REPO)


def run_files():
    return sorted(glob.glob(os.path.join(OUT, "runs", "*.json")))


def load_runs():
    out = []
    for f in run_files():
        try:
            out.append(json.load(open(f)))
        except ValueError:
            pass
    return out


def is_current(r):
    return r.get("task_version", 1) == task_version(r["task"])


def already_spent(runs):
    """Money already spent: task + review cost over every run JSON, void ones too."""
    return sum(r.get("cost", {}).get("usd", 0) + r.get("review_cost", {}).get("usd", 0) for r in runs)


def finished(runs, task, n, arm="baseline"):
    return any(r["task"] == task and r["run"] == n and r.get("arm", "baseline") == arm and is_current(r) for r in runs)


# ---- the page ----
def tok(n):
    return f"{n/1e6:.2f}M" if n >= 1e6 else f"{n/1e3:.0f}k" if n >= 1e3 else str(int(n))


def score(r):
    v = r.get("review") or {}
    ks = [v[k] for k in ("correctness", "scope", "claude_md") if isinstance(v.get(k), (int, float))]
    return round(sum(ks) / len(ks), 1) if len(ks) == 3 else None


def arm_of(r):
    return r.get("arm", "baseline")


def med_usd(rs):
    ok = [r["cost"]["usd"] for r in rs if r.get("pass")]
    return statistics.median(ok) if ok else None


def helpers(r):
    """Helpers started in a run; None for runs made before the count was recorded (the first baseline)."""
    c = r.get("cost", {})
    if "helpers" in c or arm_of(r) != "baseline":
        return c.get("helpers", 0)
    return None


def med(rs, f):
    ok = [f(r) for r in rs if r.get("pass")]
    return statistics.median(ok) if ok else None


# Tokens per passed task: new input (uncached + cache writes), cached input (cache reads), output.
TOKEN_COLS = (("Input", lambda r: r["cost"].get("in", 0) + r["cost"].get("write", 0)),
              ("Cached", lambda r: r["cost"].get("read", 0)),
              ("Output", lambda r: r["cost"].get("out", 0)))


def arms_table(done):
    """Per arm, against its own base on the same tasks: median tokens per passed task, then helpers and API-equivalent $."""
    e = html.escape

    def vs(arm, spec, rs, f, m):
        if not spec.get("base") or m is None:
            return ""
        tasks = {r["task"] for r in rs}
        bm = med([r for r in done if arm_of(r) == spec["base"] and r["task"] in tasks], f)
        return f"<br>{(m / bm - 1) * 100:+.0f}%" if bm else ""

    t1 = '<section class="section"><h2>Tokens per passed task</h2><p class="lede">Medians over passed runs. Input is new input (uncached plus cache writes), Cached is cache reads. The % under a value is against the arm\'s own base on the same tasks.</p><div class="table-wrap"><table><thead><tr><th>Arm, passes</th>' + "".join(f'<th class="num">{n}</th>' for n, _ in TOKEN_COLS) + '</tr></thead><tbody>'
    t2 = '<section class="section"><h2>Helpers and API-equivalent $</h2><p class="lede">Helpers is the median started per run. $ is what the tokens would cost on the API; on the plan it is usage, not spend.</p><div class="table-wrap"><table><thead><tr><th>Arm</th><th>Base</th><th class="num">Helpers</th><th class="num">API $ / pass</th></tr></thead><tbody>'
    usd = lambda r: r["cost"]["usd"]
    for arm, spec in ARMS.items():
        rs = [r for r in done if arm_of(r) == arm]
        if not rs:
            continue
        cells = ""
        for _, f in TOKEN_COLS:
            m = med(rs, f)
            cells += f'<td class="num">{tok(m) if m is not None else "n/a"}{vs(arm, spec, rs, f, m)}</td>'
        t1 += f'<tr><td>{e(arm)}<br>{sum(1 for r in rs if r.get("pass"))}/{len(rs)}</td>{cells}</tr>'
        hs = [h for h in (helpers(r) for r in rs) if h is not None]
        m = med(rs, usd)
        t2 += f'<tr><td>{e(arm)}</td><td>{e(spec.get("base", ""))}</td><td class="num">{f"{statistics.median(hs):g}" if hs else "n/a"}</td><td class="num">{f"${m:.2f}" if m is not None else "n/a"}{vs(arm, spec, rs, usd, m)}</td></tr>'
    return t1 + '</tbody></table></div></section>' + t2 + '</tbody></table></div></section>'


def summary(done, arm="baseline"):
    """Per-task table for one arm over current runs; medians over passed runs only."""
    e = html.escape
    done = [r for r in done if arm_of(r) == arm]
    out = f'<section class="section"><h2>Per task · {e(arm)}</h2><p class="lede">Medians over passed runs. Out is output tokens, Tools is tool-result tokens.</p><div class="table-wrap"><table><thead><tr><th>Task, size</th><th class="num">Pass</th><th class="num">$</th><th class="num">Out</th><th class="num">Tools</th></tr></thead><tbody>'
    for t, size in TASKS.items():
        rs = [r for r in done if r["task"] == t]
        ok = [r for r in rs if r.get("pass")]
        def m(f):
            return statistics.median([f(r) for r in ok]) if ok else None
        usd, out_t, tool = m(lambda r: r["cost"]["usd"]), m(lambda r: r["cost"].get("out", 0)), m(lambda r: r["cost"].get("tool_result_tokens", 0))
        out += f'<tr><td>{e(t)}<br>{e(size)}</td><td class="num">{len(ok)}/{len(rs)}</td><td class="num">{f"${usd:.2f}" if usd is not None else "n/a"}</td><td class="num">{tok(out_t) if out_t is not None else "n/a"}</td><td class="num">{tok(tool) if tool is not None else "n/a"}</td></tr>'
    return out + '</tbody></table></div></section>'


def page(runs):
    e = html.escape
    all_done = [r for r in runs if "cost" in r]
    done = [r for r in all_done if is_current(r)]
    void = [r for r in all_done if not is_current(r)]
    base = [r for r in done if arm_of(r) == "baseline"]
    passed = [r for r in base if r.get("pass")]
    total = already_spent(all_done)  # void runs count too
    head = f'<header class="head"><span class="eyebrow">Token bench · {time.strftime("%d %b %Y")}</span><h1>Tokens per passed task, by arm</h1>'
    head += f'<p class="lede">Baseline: {len(passed)} of {len(base)} runs passed. API-equivalent ${total:.2f} so far, including reviews{f" and {len(void)} void runs" if void else ""}.</p></header>'
    arms = [a for a in ARMS if any(arm_of(r) == a for r in done)]
    rows = (arms_table(done) if len(arms) > 1 else "") + "".join(summary(done, a) for a in arms)
    for r in sorted(all_done, key=lambda r: (not is_current(r), list(ARMS).index(arm_of(r)) if arm_of(r) in ARMS else 99, r["task"], r["run"], r.get("id", ""))):
        c, s = r["cost"], score(r)
        pill = '<span class="pill ok">Pass</span>' if r.get("pass") else '<span class="pill needs">Fail</span>'
        if not is_current(r):
            pill = '<span class="pill idle">void (old task text)</span>'
        rows += f'<section class="section"><h2>{e(r["task"])} · {e(arm_of(r))} · run {r["run"]} · {e(r["size"])}</h2><div class="row">{pill}<span class="pill idle">Review {s if s is not None else "n/a"}</span><span class="pill idle">${c["usd"]:.2f}</span></div>'
        rows += '<div class="table-wrap"><table><thead><tr><th>Tokens</th><th class="num">Count</th></tr></thead><tbody>'
        for label, k in (("Input", "in"), ("Cache write", "write"), ("Cache read", "read"), ("Output", "out"), ("Tool results", "tool_result_tokens")):
            rows += f'<tr><td>{label}</td><td class="num">{tok(c.get(k, 0))}</td></tr>'
        rows += f'<tr><td>Calls</td><td class="num">{c.get("calls", 0)}</td></tr>{f'<tr><td>Helpers started</td><td class="num">{helpers(r)}</td></tr>' if helpers(r) is not None else ""}<tr><td>Review cost</td><td class="num">${r.get("review_cost", {}).get("usd", 0):.2f}</td></tr><tr><td>Time</td><td class="num">{r.get("wall_seconds", 0)//60} min</td></tr></tbody></table></div></section>'
    return f'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Token bench</title><link rel="stylesheet" href="/kit/kit.css"></head><body><main class="page">{head}<p class="lede">Bench note: agents run with Got6\'s real guidance and Opus 5.5 at default effort, but Got6\'s tools server is not running, so report_steps and attach_repo (named in the guidance) are absent here.</p>{rows}</main></body></html>'


def report():
    runs = load_runs()
    open(os.path.join(OUT, "index.html"), "w").write(page(runs))
    print("wrote", os.path.join(OUT, "index.html"))


def main():
    global spent, reserve
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["run", "report"])
    ap.add_argument("--tasks", default=",".join(TASKS))
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--budget", "--max-total", type=float, default=None, dest="budget", help="optional total cap in API-equivalent $, counting what runs/ already cost")
    ap.add_argument("--jobs", type=int, default=2)
    ap.add_argument("--arm", default="baseline", help="arm, or several separated by commas: " + ",".join(ARMS))
    a = ap.parse_args()
    if a.cmd == "report":
        return report()
    env = claude_env()
    take_lock()
    arms = a.arm.split(",")
    for x in arms:
        if x not in ARMS:
            sys.exit(f"unknown arm {x}; known: {', '.join(ARMS)}")
    # run 1 of every arm and task first, so a budget stop leaves every arm with the same number of runs
    jobs = [(t, n, x) for n in range(1, a.runs + 1) for x in arms for t in a.tasks.split(",")]
    # resume: skip runs that already have a result
    # (only runs made with the task's current text version count; older ones are void)
    runs = load_runs()
    done = [j for j in jobs if finished(runs, *j)]
    jobs = [j for j in jobs if j not in done]
    spent = already_spent(runs)
    reserve = max([1.5] + [r.get("cost", {}).get("usd", 0) + r.get("review_cost", {}).get("usd", 0) for r in runs])
    print(f"skipping {len(done)} finished runs, {len(jobs)} to go; ${spent:.2f} API-equivalent so far, cap {a.budget}", flush=True)
    with cf.ThreadPoolExecutor(min(a.jobs, 2)) as ex:
        for r in ex.map(lambda j: run_one(j[0], j[1], a.budget, env, j[2]), jobs):
            print(json.dumps({k: v for k, v in r.items() if k not in ("agent_tail",)}, default=str)[:900], flush=True)
    print(f"spent ${spent:.2f} in total" + (f"; STOPPED on a usage limit: {halt}" if halt else ""), flush=True)
    report()
    if halt:
        sys.exit(3)  # so a chained next arm does not start


if __name__ == "__main__":
    main()
