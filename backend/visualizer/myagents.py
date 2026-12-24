"""Agents a person adds to the team: their own specialists, with their own job, instructions and limits.

An agent is one Markdown file, in the format Claude Code uses for its subagents: a short header, then the instructions.

    <project>/.claude/agents/copywriter.md       shared with everyone who works on the project
    ~/.code-visualizer/agents/copywriter.md      yours, in every project

The header says what the agent may change. That is a limit Codeville enforces when the agent runs, never a wish: an
agent that may only read is started without any tool that writes, and what it changes anyway is put back. A file that
does not say (made by another tool, or by hand) may only read until the person decides.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path
from typing import Optional

from .config import config_dir
from .events import problem
from .exe import inside

FOLDER = ".claude/agents"
PREFIX = "own-"  # in a run, so an agent called "tester" never stands in for Codeville's own Tester
NAME = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
COLOR = re.compile(r"#[0-9a-fA-F]{6}")
COLORS = ["#4dd6c1", "#f78fb3", "#c5a3ff", "#ffb86b", "#8fd16f", "#6fb7ff", "#ff8f70", "#e0d06b"]
MAX_AGENTS = 30
MAX_BODY = 12_000
MAY = {
    "read": "Read the project. Never edits files.",
    "tests": "Read the project and edit test files only.",
    "build": "Read the project and edit build files, CI files and docs such as the README.",
    "code": "Read and edit project files. Not .env files, not .git.",
}
_FRONT = re.compile(r"\A---\r?\n(.*?)\r?\n---\r?\n?(.*)\Z", re.S)
# The header lines Codeville writes itself. Any other line (a model, a hook, a colour name) belongs to someone else's tool.
_OURS = {"name", "description", "codeville-label", "codeville-color", "codeville-may", "codeville-turn", "codeville-checks",
         "codeville-sends-back", "codeville-always"}

# Agents to start from. The person can change every word before saving.
STARTERS = [
    {"name": "copywriter", "label": "Copywriter", "may": "code", "turn": "after",
     "description": "Words people read change: buttons, messages, empty screens, emails.",
     "body": "Read every word a person sees in this change. Rewrite what is unclear, long or cold, in the voice the app already has.\n\n- Say what happened and what to do next. No jargon, no blame.\n- Buttons start with a verb and name the thing.\n- Change only text. Never change how the code behaves."},
    {"name": "accessibility", "label": "Accessibility checker", "may": "read", "turn": "after", "sendsBack": True,
     "description": "A screen, a form or a control is added or changed.",
     "body": "Check the changed screens for people who use a keyboard, a screen reader or large text.\n\n- Every control has a name and can be reached and used with the keyboard.\n- Focus is visible and goes somewhere sensible after a dialog closes.\n- Text has enough contrast, and colour is never the only signal.\n\nList each problem with its file, line and fix. Fail only for something that stops a person from using the screen."},
    {"name": "database", "label": "Database expert", "may": "read", "turn": "before",
     "description": "The change stores, moves or looks up data.",
     "body": "Before any code is written, decide how the data is kept.\n\n- Name the tables and fields to add or change, and why.\n- Say which lookups need an index.\n- Say how existing data moves over, and how to undo it.\n- Warn about anything that could lose data or lock a big table."},
    {"name": "performance", "label": "Speed checker", "may": "read", "turn": "after", "sendsBack": True,
     "description": "The change loads lists, images or data, or runs often.",
     "body": "Look for what will feel slow with real amounts of data.\n\n- Lookups inside loops, missing paging, loading everything to show a little.\n- Work repeated on every screen update.\n- Large images or packages for a small job.\n\nGive each finding a file, a line and a simple fix. Fail only for something people would notice."},
    {"name": "docs-writer", "label": "Docs writer", "may": "build", "turn": "after",
     "description": "People need to know about the change: a new feature, setting or command.",
     "body": "Update the README, or the docs the project already has, for this change.\n\n- Show how to use it with one short example that works.\n- Name every new setting and its default.\n- Remove what is no longer true. Do not describe code that is not there."},
]


class AgentFileProblem(Exception):
    def __init__(self, p: dict, status: int = 400):
        super().__init__(p["what"])
        self.problem = p
        self.status = status


# ---------------------------------------------------------------------------------------------- where they are

def _home(root: Optional[str], scope: str) -> Path:
    if scope == "mine":
        return Path(config_dir()) / "agents"
    base = Path(root or "").resolve()
    home = base / FOLDER
    if not inside(home, base):
        raise AgentFileProblem(problem("The agents folder points outside the project", [str(home)], "Replace the link with a real folder, then try again."))
    return home


def _file(root: Optional[str], scope: str, name: str) -> Path:
    if len(name) > 40 or not NAME.fullmatch(name):
        raise AgentFileProblem(problem("That name cannot be used", [name[:80] or "It is empty"], "Use small letters, numbers and dashes, for example copy-writer."))
    f = _home(root, scope) / f"{name}.md"
    if f.is_symlink():
        raise AgentFileProblem(problem("That agent is a link", [name], "Remove the link by hand if you no longer want it."))
    return f


def _header(text: str) -> tuple:
    """(header lines, instructions)"""
    m = _FRONT.match(text)
    return (m.group(1).splitlines(), m.group(2)) if m else ([], text)


def _fields(lines: list) -> dict:
    out: dict = {}
    for line in lines:
        k, sep, v = line.partition(":")
        if not sep or line[:1].isspace():
            continue
        v = v.strip()
        if v[:1] == '"':
            try:
                v = str(json.loads(v))
            except ValueError:
                pass
        out.setdefault(k.strip(), v.strip("'"))
    return out


def _read(file: Path, scope: str, at: int) -> Optional[dict]:
    name = file.stem
    if file.is_symlink() or not NAME.fullmatch(name) or len(name) > 40:
        return None
    try:
        if file.stat().st_size > 200_000:
            return None
        lines, body = _header(file.read_text(encoding="utf8", errors="replace"))
    except OSError:
        return None
    f = _fields(lines)
    may = f.get("codeville-may")
    color = f.get("codeville-color", "")
    return {
        "id": PREFIX + name, "name": name, "scope": scope, "label": (f.get("codeville-label") or name.replace("-", " ").capitalize())[:40],
        "color": color if COLOR.fullmatch(color) else COLORS[at % len(COLORS)], "description": f.get("description", "")[:500], "body": body.strip()[:MAX_BODY],
        "may": may if may in MAY else "read", "undecided": may not in MAY, "turn": "before" if f.get("codeville-turn") == "before" else "after",
        "checks": f.get("codeville-checks") == "true", "sendsBack": f.get("codeville-sends-back") == "true", "always": f.get("codeville-always") == "true",
        "file": f"{FOLDER}/{file.name}" if scope == "project" else str(file),
    }


def list_agents(root: Optional[str]) -> list:
    """The project's agents, then the person's own. When both have one with the same name, the project's is used."""
    out: list = []
    for scope in ("project", "mine"):
        if scope == "project" and not root:
            continue
        try:
            files = sorted(_home(root, scope).glob("*.md"))
        except (OSError, AgentFileProblem):
            continue
        for f in files:
            a = _read(f, scope, len(out))
            if a and len(out) < MAX_AGENTS and all(x["name"] != a["name"] for x in out):
                out.append(a)
    return out


# ---------------------------------------------------------------------------------------------- changing them

def check(d: dict) -> dict:
    """The fields of an agent, checked and tidied. Raises when something needed is missing."""
    s = lambda k, n: (d[k] if isinstance(d.get(k), str) else "").strip()[:n]  # noqa: E731
    label = " ".join(s("label", 40).split())
    name = s("name", 60) or re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")[:40].strip("-")
    out = {"name": name, "label": label or name.replace("-", " ").capitalize(), "description": " ".join(s("description", 500).split()), "body": s("body", MAX_BODY),
           "color": s("color", 7) if COLOR.fullmatch(s("color", 7)) else "", "may": d.get("may") if d.get("may") in MAY else "read",
           "turn": "before" if d.get("turn") == "before" else "after"}
    for k in ("checks", "sendsBack", "always"):
        out[k] = d.get(k) is True
    if out["may"] != "read":
        out["sendsBack"] = False  # it can fix things itself
    if not out["body"]:
        raise AgentFileProblem(problem("Tell the agent what to do", ["Its instructions are empty"], "Write its job in a few lines, or describe it and let AI write them."))
    if not out["description"]:
        raise AgentFileProblem(problem("Say when to call this agent", ["The Lead reads this line to decide"], "For example: words people read change."))
    return out


def save(root: str, scope: str, data: dict, replaces: Optional[str] = None) -> dict:
    """Writes one agent. `replaces` is the name of the agent that is being edited; without it, an existing one is kept."""
    scope = "mine" if scope == "mine" else "project"
    a = check(data)
    file = _file(root, scope, a["name"])
    if file.exists() and replaces != a["name"]:
        raise AgentFileProblem(problem("There is already an agent with that name", [a["name"]], "Pick another name, or edit that one."), 409)
    old = _file(root, scope, replaces) if replaces else None
    kept: list = []
    source = old if old and old.is_file() else None
    if source:
        # Lines of the header that are not Codeville's (a model, say) stay, with the lines that belong to them.
        keep = False
        for line in _header(source.read_text(encoding="utf8", errors="replace"))[0]:
            if not line[:1].isspace():
                keep = line.partition(":")[0].strip() not in _OURS
            if keep:
                kept.append(line)
    elif len(list_agents(root)) >= MAX_AGENTS:
        raise AgentFileProblem(problem("That is a lot of agents", [f"{MAX_AGENTS} is the most a team can have"], "Remove one you no longer use."))
    if not any(x.startswith("tools:") for x in kept) and not source:
        kept.append("tools: Read, Glob, Grep" + (", Edit, Write" if a["may"] != "read" else ""))
    flag = lambda v: "true" if v else "false"  # noqa: E731
    lines = [f"name: {a['name']}", f"description: {json.dumps(a['description'], ensure_ascii=False)}", *kept,
             f"codeville-label: {json.dumps(a['label'], ensure_ascii=False)}", f"codeville-may: {a['may']}", f"codeville-turn: {a['turn']}",
             f"codeville-checks: {flag(a['checks'])}", f"codeville-sends-back: {flag(a['sendsBack'])}", f"codeville-always: {flag(a['always'])}"]
    if a["color"]:
        lines.append(f"codeville-color: \"{a['color']}\"")
    file.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=file.parent, prefix=".agent", suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf8", newline="\n") as f:
        f.write("---\n" + "\n".join(lines) + f"\n---\n\n{a['body']}\n")
    os.chmod(tmp, 0o644)
    os.replace(tmp, file)
    if source and source != file:
        source.unlink(missing_ok=True)
    return _read(file, scope, 0) or {}


def remove(root: str, scope: str, name: str) -> None:
    f = _file(root, scope, name)
    if not f.is_file():
        raise AgentFileProblem(problem("That agent is not here any more", [name], "Refresh the list."), 404)
    f.unlink()


# ---------------------------------------------------------------------------------------------- written by AI

DRAFT_PROMPT = """Write one new agent for a small software team that works on the project in this folder. Look at the project first (its README, its layout, a few files), so the agent fits it. You change no files.

The person describes the agent they want:
<<IDEA>>

Fields:
- label: its name on the team, one to three words
- description: one line that says WHEN to call it, about the change. For example: "Words people read change: buttons, messages, emails."
- body: its instructions, 5 to 15 short lines, in the second person. Concrete things to do and to check in THIS project, naming real folders or files where that helps. What a good result looks like. What it must leave alone.
- may: "read" (gives advice only), "tests" (edits test files), "build" (edits docs, build and CI files) or "code" (edits any project file). Choose the smallest that lets it do the job.
- turn: "before" the code is written (it plans or advises) or "after" (it checks or polishes)
- sendsBack: true only for a "read" agent whose findings the Developer must fix

Reply with ONLY one JSON object, no other text:
{"label": "...", "description": "...", "body": "...", "may": "read", "turn": "after", "sendsBack": false}"""


def draft(root: str, idea: str, hub) -> dict:
    """An agent that may only read writes a new agent from a sentence. Nothing is saved: the person looks at it first."""
    from . import activity, team  # team uses this module too, so it is loaded when it is needed

    with activity.track(hub, "agents", f"Write an agent: {idea}", team.engine_label(team.pick_engine()), root) as run:
        text, failed = team.read_only(DRAFT_PROMPT.replace("<<IDEA>>", idea.strip()[:2000]), root, hub)
        data = None if failed else team._json_object(text)
        try:
            if not isinstance(data, dict):
                raise AgentFileProblem(problem("AI could not write the agent", [text.strip()[:300] or "No answer"], "Check your account or key in the AI Hub, or write it yourself."))
            return check(data)
        except AgentFileProblem as err:
            run["problem"] = err.problem["what"]
            raise


# ---------------------------------------------------------------------------------------------- on the team

def as_role(a: dict, read: list, edit: list, look: list, done_line: str) -> dict:
    """The agent as the team runs it: its tools come from what it may do, never from its file."""
    job = a["body"]
    limits = f"What you may do: {MAY[a['may']]} You cannot run commands" + (", except the project's own checks with the Codeville run_check tool." if a["checks"] else ".")
    fails = ' Use "status": "fail" only when something must be fixed, so the Developer is called back.' if a["sendsBack"] else ""
    return {
        "label": a["label"], "color": a["color"], "job": a["description"] or "Added by you.", "writes": {"read": "none"}.get(a["may"], a["may"]),
        "tools": read + (edit if a["may"] != "read" else []), "mcp": look + (["run_check"] if a["checks"] else []),
        "may": MAY[a["may"]] + (" Can run the project's own checks." if a["checks"] else ""), "own": a["scope"], "turn": a["turn"],
        "sendsBack": a["sendsBack"], "always": a["always"],
        "instructions": f"You are {a['label']}, an agent the person added to this software team. Your job:\n\n{job}\n\n{limits}\nFinish with a short handoff note: what you found or changed, file by file.{fails}\n{done_line}",
    }
