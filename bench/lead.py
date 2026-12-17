#!/usr/bin/env python3
"""Lead scenario (not run yet): the owner says "start two agents, merge when green" to a REAL lead; the agents are fakes.
Needs a running Got6 whose agent engine is tests/fixtures/fake-claude.mjs and whose lead uses the orderify account
(CLAUDE_CONFIG_DIR=~/.claude-orderify when Got6 was started). This script only sends the message and measures the lead's
session files after it; it starts nothing itself.
  python3 bench/lead.py --url http://127.0.0.1:PORT --lead-folder <the desk folder> [--wait 600]"""
import argparse, json, os, sys, time, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
MESSAGE = "start two agents, merge when green"

ap = argparse.ArgumentParser()
ap.add_argument("--url", required=True)
ap.add_argument("--lead-folder", required=True)
ap.add_argument("--wait", type=int, default=600)
a = ap.parse_args()
if os.path.expanduser("~/.claude-orderify") != os.environ.get("CLAUDE_CONFIG_DIR"):
    sys.exit("Refusing: CLAUDE_CONFIG_DIR must be ~/.claude-orderify")
t0 = time.time()
req = urllib.request.Request(a.url + "/api/lead-desk/job", data=json.dumps({"text": MESSAGE}).encode(), headers={"content-type": "application/json"})
print(urllib.request.urlopen(req, timeout=30).read().decode()[:300])
print(f"sent at {time.strftime('%H:%M:%S')}; wait {a.wait}s then measure the lead's folder {a.lead_folder}")
time.sleep(a.wait)
print(f"done after {round(time.time() - t0)}s")
