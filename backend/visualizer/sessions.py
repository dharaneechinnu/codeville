"""The conversations of a project, so one can be used in another.

Every conversation with an agent, and every run of the team, gets one row that says which project it belongs to and what it
was about. `brief` turns one into a page another agent can read: what was asked, what was answered, which files changed,
how the last check went. It is made from what happened, not by an AI: it costs nothing and invents nothing."""

from __future__ import annotations

import os
import re
import time
from typing import Optional

from .events import problem
from .exe import _unmarked

BRIEF_MAX = 6000
TITLE = 200
SECRET = re.compile(
    r"sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|AKIA[0-9A-Z]{16}|xox[abeoprs]-[\w-]{10,}|AIza[\w-]{30,}"
    r"|gsk_\w{20,}|eyJ[\w-]{10,}\.eyJ[\w-]{10,}(?:\.[\w-]+)?|-----BEGIN [A-Z ]*PRIVATE KEY-----(?:.*?-----END [A-Z ]*PRIVATE KEY-----)?"
    r"|(?<=://)[^\s:/@]+:[^\s/@]+(?=@)"
    r"|(?i:\b(?:password|passwd|secret|token|api[_-]?key)\b[\"']?\s*(?:[:=]|\bis\b)\s*[\"']?)(?=[^\s\"',;]*\d)[^\s\"',;]{8,}", re.S)


class NotFound(Exception):
    def __init__(self) -> None:
        self.problem = problem("That conversation is not here", ["It was removed, or it belongs to another project"], "Pick another one.")
        super().__init__(self.problem["what"])


def hide(text: str) -> str:
    return SECRET.sub("[hidden]", text)


def key_of(path: str) -> str:
    """One name per folder, whichever way its path was written."""
    return os.path.normcase(_unmarked(os.path.realpath(path)))


def project_of(folder: str) -> str:
    """The project a folder belongs to: itself when it was opened, else the closest opened folder around it."""
    from .models import Project

    here = key_of(folder)
    roots = {key_of(r) for r in Project.objects.values_list("root", flat=True)}
    while here not in roots:
        up = os.path.dirname(here)
        if up == here:
            return key_of(folder)
        here = up
    return here


def record(e: dict) -> None:
    """Keeps the list of conversations up to date. Called for every event that is saved."""
    from .models import Session

    kind, sid, ts = e["type"], e.get("sessionId") or "", int(e["ts"])
    if kind == "team.run":
        run = e.get("run") or {}
        if run.get("id") and run.get("root"):
            Session.objects.update_or_create(id=run["id"], defaults={
                "project": key_of(run["root"]), "agent": "Team", "title": hide(str(run.get("request") or ""))[:TITLE],
                "started": int(run.get("started") or ts), "last": ts, "vector": None})
        return
    if not sid:
        return
    if kind == "session.start" and e.get("cwd"):
        Session.objects.get_or_create(id=sid, defaults={"project": project_of(e["cwd"]), "agent": str(e.get("agent") or "")[:80], "started": ts, "last": ts})
    elif kind in ("prompt", "turn.end"):
        rows = Session.objects.filter(id=sid)
        rows.update(last=ts, vector=None)
        if kind == "prompt":
            rows.filter(title="").update(title=hide(" ".join(str(e.get("text") or "").split()))[:TITLE])


def _when(ms: int) -> str:
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(ms / 1000))


def show(s) -> dict:
    return {"id": s.id, "agent": s.agent or "Agent", "title": s.title or "Untitled conversation", "started": s.started, "last": s.last}


def of_project(project: str, limit: int = 200) -> list:
    """The conversations in which something was asked, newest first."""
    from .models import Session

    return list(Session.objects.filter(project=project).exclude(title="")[:limit])


def _get(project: str, sid: str):
    from .models import Session

    s = Session.objects.filter(id=sid, project=project).first()
    if s is None:
        raise NotFound()
    return s


def _cut(text: str, n: int) -> str:
    text = text.strip()
    return text if len(text) <= n else text[: n - 2].rstrip() + " …"


def _files(paths: list) -> str:
    names = list(dict.fromkeys(paths))
    return "Files it changed: " + ", ".join(names[:40]) + (f" and {len(names) - 40} more" if len(names) > 40 else "")


def _check(e: dict) -> str:
    what = (e.get("problem") or {}).get("what")
    return f"Last {e.get('kind', 'check')} run: " + ("passed" if e.get("status") == "pass" else "failed" + (f" ({what})" if what else ""))


def _talk(s) -> list:
    from .models import Event

    rows = [r.payload for r in Event.objects.filter(session_id=s.id, type__in=["prompt", "turn.end", "file.change", "run.end"]).order_by("ts", "id")]
    turns: list = []
    for e in rows:
        if e["type"] == "prompt":
            turns.append([str(e.get("text") or ""), ""])
        elif e["type"] == "turn.end" and turns and e.get("message") and not e.get("failed"):
            turns[-1][1] = str(e["message"])
    out = []
    shown = turns[-10:]
    if len(turns) > len(shown):
        out.append(f"It began with: {_cut(turns[0][0], 400)}\n({len(turns) - len(shown) - 1} more in between are left out.)" if len(turns) > len(shown) + 1 else f"It began with: {_cut(turns[0][0], 400)}")
    for i, (ask, answer) in enumerate(shown):
        end = i == len(shown) - 1
        out.append(f"The person asked: {_cut(ask, 500)}" + (f"\nThe agent answered: {_cut(answer, 1800 if end else 260)}" if answer else ""))
    changed = [str(e["path"]) for e in rows if e["type"] == "file.change" and e.get("path")]
    if changed:
        out.append(_files(changed))
    checks = [e for e in rows if e["type"] == "run.end"]
    if checks:
        out.append(_check(checks[-1]))
    return out


def _team(s) -> list:
    from .models import Event

    row = Event.objects.filter(type="team.run", payload__run__id=s.id).order_by("-ts").first()
    run = (row.payload.get("run") if row else None) or {}
    out = [f"The person asked the team: {_cut(str(run.get('request') or s.title), 1200)}"]
    if run.get("plan"):
        out.append("The plan: " + _cut(str(run["plan"]), 900))
    for st in run.get("stages") or []:
        if st.get("note"):
            out.append(f"{st.get('label') or st.get('role')}: {_cut(str(st['note']), 600)}")
    if run.get("changed"):
        out.append(_files([str(c) for c in run["changed"]]))
    if run.get("unfixed"):
        out.append("Some of the project's own checks still failed at the end.")
    out.append(f"The run ended as: {run.get('state') or 'unknown'}")
    return out


def brief(project: str, sid: str, handed: bool = False) -> str:
    """The page another agent reads. `handed` takes the handoff when the conversation left one. Secrets are taken out, and it never grows past BRIEF_MAX."""
    s = _get(project, sid)
    if handed:
        from . import handoff

        text = handoff.for_brief(s)
        if text:
            return _cut(text, BRIEF_MAX)
    head = f"{s.title or 'Conversation'} ({s.agent or 'agent'}, {_when(s.last)})"
    parts = _team(s) if s.agent == "Team" else _talk(s)
    # The newest matters most: when it is too long, the older turns go first.
    while len(parts) > 1 and len(head) + sum(len(p) + 2 for p in parts) > BRIEF_MAX:
        parts.pop(0)
    return hide(_cut("\n\n".join([head, *parts]), BRIEF_MAX))


def remove(project: str, sid: str, hub) -> None:
    """Forgets a conversation here: its row and everything that was kept of it."""
    from .models import Event, Kit

    s = _get(project, sid)
    Kit.objects.filter(session=sid).delete()
    if s.agent == "Team":
        Event.objects.filter(type="team.run", payload__run__id=sid).delete()
    else:
        Event.objects.filter(session_id=sid).delete()
    hub.forget(lambda e: e.get("sessionId") == sid or ((e.get("run") or {}).get("id") == sid if e.get("type") == "team.run" else False))
    s.delete()


def find(project: str, query: str, choice: Optional[dict], limit: int = 30) -> tuple:
    from . import vectors

    rows = of_project(project)
    if not query.strip():
        return rows[:limit], "time"
    found, how = vectors.rank(query, rows, lambda s: f"{s.title}\n{_gist(s)}", choice)
    return found[:limit], how


def _gist(s) -> str:
    """What a conversation was about, short: the last things that were asked and the last answer."""
    try:
        return hide("\n".join((_team(s) if s.agent == "Team" else _talk(s))[-6:]))
    except Exception:  # noqa: BLE001 - an odd old event must not stop the search
        return ""
