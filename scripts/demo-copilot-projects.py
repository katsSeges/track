"""Write fabricated Copilot Project logs for --render-island (never reads real logs)."""

import argparse
import json
import sqlite3
from pathlib import Path
from datetime import datetime

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("home", type=Path, help="Empty demo home, not your real home")
args = parser.parse_args()
root = args.home / ".copilot"
root.mkdir(parents=True, exist_ok=False)

with sqlite3.connect(root / "data.db") as db:
    db.executescript("""
        CREATE TABLE workspaces (id TEXT, session_id TEXT, name TEXT, creator_session_id TEXT,
            coordinating_creator_session_id TEXT, archived_at TEXT);
        CREATE TABLE workspace_session_aliases (session_id TEXT, workspace_id TEXT);
        CREATE TABLE sessions (id TEXT, title TEXT, archived_at TEXT);
        CREATE TABLE chat_parent_links (session_id TEXT, parent_session_id TEXT, coordinating_creator_session_id TEXT);
        INSERT INTO sessions VALUES ('project', 'Demo project', NULL);
        INSERT INTO workspaces VALUES
            ('implementation-workspace', 'implementation', 'Implementation', 'project', 'project', NULL),
            ('review-workspace', 'review', 'Review', 'project', 'project', NULL);
    """)


def write(session, events):
    folder = root / "session-state" / session
    folder.mkdir(parents=True)
    with (folder / "events.jsonl").open("w", encoding="utf-8") as file:
        for index, (kind, at, data, *agent) in enumerate(events):
            event = dict(type=kind, id=f"{session}-{index}", timestamp=at, data=data)
            if agent:
                event["agentId"] = agent[0]
            file.write(json.dumps(event, separators=(",", ":")) + "\n")
    import os
    stamp = datetime.fromisoformat(events[-1][1].replace("Z", "+00:00")).timestamp()
    os.utime(folder / "events.jsonl", (stamp, stamp))


usage = lambda model: {"usage": {"model": model, "inputTokens": 12000, "outputTokens": 800}}
write("project", [
    ("session.start", "2026-12-01T10:00:00Z", {}),
    ("user.message", "2026-12-04T09:50:00Z", {}),
    ("session.task_complete", "2026-12-04T09:51:00Z", {}),
    ("session.usage_record", "2026-12-04T09:59:55Z", usage("gpt-6.1-sol")),
])
write("implementation", [
    ("session.start", "2026-12-04T09:52:00Z", {"selectedModel": "gpt-6.1-sol"}),
    ("user.message", "2026-12-04T09:52:00Z", {}),
    ("subagent.started", "2026-12-04T09:54:00Z", {"agentDisplayName": "Implementer"}, "runtime-agent"),
    ("assistant.turn_start", "2026-12-04T09:59:50Z", {}, "runtime-agent"),
    ("session.usage_record", "2026-12-04T09:59:55Z", usage("gpt-6.1-sol")),
])
write("review", [
    ("session.start", "2026-12-04T09:55:00Z", {"selectedModel": "gpt-6.1-sol"}),
    ("user.message", "2026-12-04T09:55:00Z", {}),
    ("assistant.turn_start", "2026-12-04T09:59:50Z", {}),
    ("session.usage_record", "2026-12-04T09:59:55Z", usage("gpt-6.1-sol")),
])
write("independent", [
    ("session.start", "2026-12-04T09:59:00Z", {"selectedModel": "gpt-6.1-sol"}),
    ("user.message", "2026-12-04T09:59:00Z", {}),
    ("session.usage_record", "2026-12-04T09:59:55Z", usage("gpt-6.1-sol")),
])
print("Fabricated fixture ready. Set TRACK_RENDER_TIME=2026-12-04T10:00:00Z.")
