"""What every agent is doing right now, in one place: the chat, the team and the jobs in between.

Each run is one small record. The window, the VS Code extension and the notifications all read the same records, so they
never disagree about whether something is working, waiting for the person, or done. A change is announced as an
`agent.run` event; what happens inside a run (each file read, each edit) is only counted, and read with /api/activity.

    working -> waiting (it needs the person) -> working -> done | failed | stopped
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import threading
import time
from collections import deque
from contextlib import contextmanager
from pathlib import Path
from typing import Optional

from .config import config_dir
from .events import new_id

ENDED = ("done", "failed", "stopped")
_live: dict = {}
_past: deque = deque(maxlen=30)
_lock = threading.Lock()
_EDITS = re.compile(r"→ (?:edit|write|multiedit|notebookedit|patch|apply_patch) (.+)", re.I)


def _now() -> int:
    return int(time.time() * 1000)


def public(r: dict) -> dict:
    return {**r, "files": r["files"][:50]}


def _tell(hub, r: dict) -> None:
    hub.push({"type": "agent.run", "source": "app", "run": public(r)})


def begin(hub, run_id: str, kind: str, title: str, engine: str, root: str) -> dict:
    """kind: chat, team, skills or agents (writing one, or trying one)."""
    r = {"id": run_id, "kind": kind, "title": " ".join(title.split())[:160], "engine": engine, "root": str(root), "state": "working", "who": "", "now": "",
         "need": "", "detail": "", "asks": False, "actions": 0, "files": [], "started": _now(), "ended": None, "outputId": run_id}
    with _lock:
        _live[run_id] = r
    _tell(hub, r)
    return r


def note(run_id: str, line: str) -> None:
    """One line an agent printed. Tool lines start with an arrow; they say what it is doing now."""
    line = line.strip()
    if not line.startswith("→ "):
        return
    with _lock:
        r = _live.get(run_id)
        if not r:
            return
        r["now"], r["actions"] = line[2:202], r["actions"] + 1
        m = _EDITS.match(line)
        if m and m.group(1) not in r["files"]:
            r["files"] = [*r["files"], m.group(1)]


def update(hub, run_id: str, state: str = "working", **more) -> None:
    """A change worth telling. Says nothing when nothing changed."""
    with _lock:
        r = _live.get(run_id)
        if not r:
            return
        before = dict(r)
        r.update(state=state, **more)
        if state in ENDED:
            r.update(ended=_now(), now="", need="")
            _live.pop(run_id)
            _past.appendleft(r)
        elif state == "working":
            r["need"] = more.get("need", "")
        changed = before != r
    if changed:
        _tell(hub, r)


@contextmanager
def track(hub, kind: str, title: str, engine: str, root: str):
    """A job that runs from start to end in one piece. Put a line in ["problem"] to say that it failed."""
    run_id, box = new_id(kind), {"problem": ""}
    begin(hub, run_id, kind, title, engine, root)
    try:
        yield box
    except Exception as err:
        box["problem"] = box["problem"] or str(err)
        raise
    finally:
        update(hub, run_id, "failed" if box["problem"] else "done", detail=box["problem"][:300])


# What the team is waiting for, in the words the person needs.
_NEEDS = {"pick": "Agree on who works on it", "design": "Approve the design", "security": "Read a serious security finding"}


def from_team(hub, run) -> None:
    """The team's run, as one record: who works now, and what it waits for."""
    if run.id not in _live and run.state not in ENDED:
        begin(hub, run.id, "team", run.request, "", run.root)
    stage = run.lead if run.state == "picking" else next((s for s in run.stages if s.status == "working"), None)
    who = "Codeville" if run.checking else run.meta(stage.role)["label"] if stage else ""
    state = "waiting" if run.state in _NEEDS else run.state if run.state in ENDED else "working"
    detail = ""
    if run.state == "done":
        detail = "The change broke checks the team could not fix" if run.unfixed else "The change is not tested" if run.untested else ""
    elif run.problem:
        detail = run.problem["what"]
    from .team import engine_label

    update(hub, run.id, state, who=who, need=_NEEDS.get(run.state, ""), detail=detail, engine=engine_label(run.engine), files=list(run.changed),
           **({"now": "Running the project's checks"} if run.checking else {}), **({"outputId": stage.outputId} if stage and stage.outputId else {}))


def show() -> dict:
    with _lock:
        return {"running": [public(r) for r in sorted(_live.values(), key=lambda r: r["started"])], "recent": [public(r) for r in _past]}


def busy() -> bool:
    with _lock:
        return bool(_live)


# ---------------------------------------------------------------------------------------------- notifications

# How each moment is told. off: not at all. app: in the window only. desktop: also as a notification of the system, when
# the window is not in front. priority: the same, marked as urgent, and it stays until the person closes it.
# update: a team hands the work to its next agent. always: on the desktop also when the window is in front.
LEVELS = ("off", "app", "desktop", "priority")
DEFAULTS = {"needs": "priority", "failed": "desktop", "done": "desktop", "update": "app", "always": False, "sound": True}


def _level(key: str, value):
    """The saved or asked value when it is one this setting knows. Before there were levels, a moment was on or off."""
    if isinstance(DEFAULTS[key], bool):
        return value if isinstance(value, bool) else None
    if isinstance(value, bool):
        return DEFAULTS[key] if value else "off"
    return value if value in LEVELS else None


def _file() -> Path:
    return Path(config_dir()) / "notify.json"


def notify_settings() -> dict:
    try:
        saved = json.loads(_file().read_text(encoding="utf8"))
    except (OSError, ValueError):
        saved = {}
    saved = saved if isinstance(saved, dict) else {}
    return {k: v if (mine := _level(k, saved.get(k))) is None else mine for k, v in DEFAULTS.items()}


def save_notify(change: Optional[dict]) -> dict:
    now = notify_settings()
    now.update({k: _level(k, v) for k, v in (change or {}).items() if k in DEFAULTS and _level(k, v) is not None})
    path = _file()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix="notify", suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf8") as f:
        json.dump(now, f, indent=2)
    os.replace(tmp, path)
    return now
