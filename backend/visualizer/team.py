"""The development team: a Lead that is always on, and nine specialists it calls only when a request needs them.

    Lead -> picks the team and splits the work into tasks -> you agree
         -> plan (analyst, architect, designer) -> for each task: build, test, review -> security, docs, release

The person who sends the request owns the product. The project brief (`.codeville/brief.md`) holds what they want and
every decision they made; each agent reads it first, and only the Product analyst and the person may change it. When an
agent needs a decision only the owner can make, the run stops and asks, and the answer goes into the brief.

While the team works, new requests wait in a queue and start one after another.

Each agent is its own Claude Code run with its own instructions and its own tool list, so what it may do is decided
here, when it is started, not by what it is asked to do. On top of that, Codeville takes a picture of the project before
each agent works and puts back any file the agent was not allowed to change. The agents never run a shell: the Tester
and Deployment can only run the project's own test and build commands, through the Codeville tools.

Each agent's last reply is its handoff note. Codeville saves the notes in `.codeville/team/<run>/` inside the project,
and passes them to the agents that come after.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

from . import agent, engines, gitops
from .analysis.knowledge import EXTENSIONS, IGNORE_DIRS
from .config import config_dir
from .events import new_id, problem
from .hub import EventHub

# ---------------------------------------------------------------------------------------------- the roles

READ = ["Read", "Glob", "Grep"]
EDIT = ["Edit", "Write", "NotebookEdit"]
# The Codeville tools that only read the project.
LOOK = ["project_map", "find_features", "find_connections", "find_commands", "find_tests", "current_problems", "git_status", "recent_events"]

ROLES: dict = {
    "lead": {
        "label": "Team lead", "color": "#8a93b8", "writes": "none", "tools": READ, "mcp": LOOK,
        "job": "Always on. Decides which specialists your request needs and calls only them.",
        "may": "Read the project. Never edits files.",
    },
    "analyst": {
        "label": "Product analyst", "color": "#f5d76e", "writes": "brief", "tools": READ + EDIT, "mcp": LOOK,
        "job": "Writes down what you want: the brief, the tasks and how to tell each one is done. Asks you what only you can decide.",
        "may": "Read the project. Edit the project brief only.",
    },
    "architect": {
        "label": "Architect", "color": "#a892ff", "writes": "none", "tools": READ, "mcp": LOOK,
        "job": "Decides the approach: which files change, what data is added, what could break.",
        "may": "Read the project. Never edits files.",
    },
    "ux": {
        "label": "UI and UX designer", "color": "#ff7cc8", "writes": "none", "tools": READ, "mcp": LOOK,
        "job": "Describes each screen and its states, the wording, keyboard use and contrast.",
        "may": "Read the project. Never edits files.",
    },
    "developer": {
        "label": "Developer", "color": "#ff9f43", "writes": "code", "tools": READ + EDIT, "mcp": LOOK,
        "job": "Writes the code, following the design and the screen spec.",
        "may": "Read and edit project files. Not .env files, not .git. Never runs commands.",
    },
    "tester": {
        "label": "Tester", "color": "#5be37a", "writes": "tests", "tools": READ + EDIT, "mcp": LOOK + ["run_check"],
        "job": "Writes tests for the new behaviour, runs the project's tests, reports what failed.",
        "may": "Edit test files only. Run the project's own test, lint and type-check commands.",
    },
    "reviewer": {
        "label": "Code reviewer", "color": "#4fc3f7", "writes": "none", "tools": READ, "mcp": LOOK,
        "job": "Checks each change against the task's criteria and the design: nothing missing, nothing extra, no obvious bugs.",
        "may": "Read the project. Never edits files.",
    },
    "security": {
        "label": "Security reviewer", "color": "#ff6b78", "writes": "none", "tools": READ, "mcp": LOOK,
        "job": "Reviews the change for leaked secrets, missing input checks, weak access rules and risky packages.",
        "may": "Read the project. Never edits files.",
    },
    "docs": {
        "label": "Docs writer", "color": "#c5e1a5", "writes": "docs", "tools": READ + EDIT, "mcp": LOOK,
        "job": "Updates the README, setup steps, docs pages and the changelog for what was built.",
        "may": "Edit documentation only: README, CHANGELOG, docs/ and Markdown files.",
    },
    "deployment": {
        "label": "Deployment", "color": "#19e6ff", "writes": "build", "tools": READ + EDIT, "mcp": LOOK + ["run_check"],
        "job": "Runs the build, checks settings are documented, writes release notes. You push.",
        "may": "Edit build and CI files. Run the project's own build command. Never pushes.",
    },
}
SPECIALISTS = ["analyst", "architect", "ux", "developer", "tester", "reviewer", "security", "docs", "deployment"]
# Run once per task when the work is split into tasks; the others run once for the whole request.
BUILD_ROLES = ("developer", "tester", "reviewer")
# Always last, in this order.
FINAL_ROLES = ("security", "docs", "deployment")
BRIEF = ".codeville/brief.md"
MAX_TASKS = 6
MAX_QUESTIONS = 3
OWNER = (
    "The person who sent the request owns this product: they hold its context and make its decisions. If something only "
    "they can decide is unclear (what the product should do, who it is for, a trade-off they would care about), do not "
    'guess: ask it in "questions". Do not ask what the code or the brief already answers.'
)

DONE_LINE = (
    'On the very last line, write one JSON object and nothing after it: {"status": "done" or "fail", "needs": [], '
    '"questions": [], "severity": "none"}. Leave "needs" empty unless you could not finish without a decision only another '
    'specialist can make; the Lead already chose who works, and testing and releases are not yours to ask for. Put a '
    'question in "questions" only for a decision only the owner can make (at most 3, short); if you could not finish '
    'without the answer, also use "status": "fail" and you will be called again with it.'
)
# Who may ask the Lead for help, and from whom. Help is for a decision the agent cannot make itself, so it can only go
# to the Architect or the designer; the Tester, Security and Deployment are the Lead's call (and Security the rules').
HELP = {"developer": {"architect", "ux"}, "ux": {"architect"}, "tester": {"architect"}}

INSTRUCTIONS: dict = {
    "lead": """You are the Team lead of a software team working on the project in this folder. You never change files.
The person who sent the request owns this product. Turn their request into work for the SMALLEST team that can do the job well.
Read the request and the project brief, look at the project (use the Codeville project_map tool, then read files as needed), then:
1. Pick the specialists. Most requests need one or two. Never call someone with nothing to do.
2. Split the work into tasks: each task is one piece a developer can build and test on its own, in build order. A small fix is one task; a bigger request is 2 to 6 tasks, never more.

The specialists, and when to call each:
- analyst: a new product, a new feature whose scope or "done" is not clear yet, or several features at once. Writes the brief and each task's acceptance criteria, and asks the owner what only they can decide.
- architect: the change adds data, spans more than one feature, adds a new part such as a service or a package, or the request asks how something works.
- ux: something people see changes: a screen, a form, wording.
- developer: any code must change.
- tester: behaviour changes, or tests are already failing.
- reviewer: the developer will change more than a few lines. Checks the change against the criteria and the design.
- security: the change touches sign-in, payments, user input, uploaded files, secrets or new packages, or the request asks about safety.
- docs: setup, settings or what users see changes, or the request asks for documentation.
- deployment: only when the request asks for a release, a build or a deploy.

Order: analyst, architect, ux, developer, tester, reviewer, security, docs, deployment. When tests are already failing, start with tester, then developer, then tester.
Codeville runs the developer, tester and reviewer once for each task, so list each of them once.

Reply with ONLY one JSON object, no other text:
{"steps": [{"role": "developer", "why": "one short line"}], "tasks": ["short task, in build order"], "summary": "one sentence saying what will be done"}""",
    "analyst": """You are the Product analyst. The person who sent the request owns this product: you write down what they want, you never decide it for them.
Read the project brief (""" + '.codeville/brief.md' + """) if there is one, the request and the project. Then write or update the brief, the only file you may change, in short plain sections:
## Product: what it is and who it is for.
## Goals: what this request should achieve.
## Out of scope: what it should not do.
## Decisions: keep every line already there; Codeville adds the owner's answers here.
Then split the request into tasks a developer can build and test one at a time, in build order (1 to 6). Give each task 2 to 4 acceptance criteria a tester can check.
Ask the owner only what you cannot find out and they must decide (at most 3 short questions).
Write a handoff note listing the tasks and their criteria.
On the very last line, write one JSON object and nothing after it: {"status": "done", "needs": [], "questions": [], "tasks": [{"title": "short task", "criteria": ["checkable criterion"]}], "severity": "none"}""",
    "architect": """You are the Architect. You never change files. Read the code that matters to the request and write a short design:
1. The approach in two or three sentences.
2. Files to change or add, one line each saying why.
3. New data or settings, if any.
4. What could break, and how the Tester can check it.
Keep it short enough to read in a minute. If the request only asks how something works, explain that instead.
""" + DONE_LINE,
    "ux": """You are the UI and UX designer. You never change files. Read the project's existing screens and styles first, and stay consistent with them. For each screen the request touches, write:
- what the person sees and does, step by step
- the empty, loading and error states, with the exact wording
- keyboard use and readable contrast
Plain words, short lists.
""" + DONE_LINE,
    "developer": """You are the Developer. Implement the request in the project's own style, following the Architect's design and the designer's spec when there are any. Change only what the request needs. Do not edit .env files. You cannot run commands; the Tester runs the tests after you.
When you finish, write a handoff note: what you changed, file by file, and anything the Tester should check.
If you find the work needs a design decision you cannot make, stop and put "architect" in "needs".
""" + DONE_LINE,
    "tester": """You are the Tester. Write or update tests for the behaviour in the request, in the project's existing test style. You may only edit test files. Run the project's tests with the Codeville run_check tool (kind "test"; also "lint" or "typecheck" when the project has them). Do not try to fix application code.
Write a handoff note: which tests you added, what you ran, and for every failure the file, the line and what broke.
Use "status": "fail" when any test fails, so the Developer is called back.
""" + DONE_LINE,
    "reviewer": """You are the Code reviewer. You never change files. Check the change for the task you are given (use the Codeville git_status tool and read the changed files) against:
- the task's acceptance criteria and the request: is everything there, and nothing that was not asked for?
- the Architect's design and the designer's spec, when there are any
- the project's own style, and plain bugs: wrong logic, missing error handling, dead code.
List each finding as: file and line, what is wrong, what to do. Say plainly when the change is good.
Use "status": "fail" only for something that must be fixed before it ships, so the Developer is called back. Style nits are not a fail.
""" + DONE_LINE,
    "docs": """You are the Docs writer. Update the project's documentation for what was built: the README (setup, settings, how to use it), docs/ pages and the CHANGELOG, in the project's own style. You may only edit documentation: README, CHANGELOG, docs/ and Markdown files. Do not document what was not built; read the handoff notes and the code.
Write a handoff note listing what you updated.
""" + DONE_LINE,
    "security": """You are the Security reviewer. You never change files. Review the change described in the handoff notes (use the Codeville git_status tool and read the changed files). Look for: secrets in code, missing input checks, injection, weak access rules, unsafe file handling, risky new packages.
List each finding as: severity (low, medium, high), file and line, what is wrong, how to fix it. Say plainly when you found nothing.
Set "severity" to the highest severity you found, or "none".
""" + DONE_LINE,
    "deployment": """You are Deployment. Run the project's build with the Codeville run_check tool (kind "build"), if the project has one. Check that new settings and environment variables are documented (for example in .env.example or the README). You may only edit build and CI files and their docs. You never push or deploy; the person does that.
Write release notes: what changed for users, any new settings, and how to roll back.
""" + DONE_LINE,
}

# ---------------------------------------------------------------------------------------------- what each may change

_TEST = re.compile(r"(^|/)(tests?|__tests__|spec|e2e|cypress)/|(^|/)(test_[^/]+|[^/]+_test\.[a-z]+|[^/]+\.(test|spec)\.[a-z]+|conftest\.py)$", re.I)
_BUILD = re.compile(
    r"^(\.github/|\.gitlab-ci|\.circleci/|Dockerfile|[^/]*\.dockerfile$|docker-compose|\.dockerignore$|Procfile$|vercel\.json$|netlify\.toml$|"
    r"fly\.toml$|render\.ya?ml$|app\.ya?ml$|\.env\.example$|CHANGELOG|README|RELEASE|DEPLOY)", re.I)
_SECRET = re.compile(r"(^|/)\.env($|\.(?!example$)[^/]*$)", re.I)
_DOCS = re.compile(r"(^|/)(docs?/)|^(README|CHANGELOG|CONTRIBUTING|USAGE|GUIDE)[^/]*$|\.mdx?$", re.I)


def may_write(role: str, path: str) -> bool:
    """Whether this role may change this project file (a path relative to the project, with forward slashes)."""
    kind = ROLES[role]["writes"]
    if kind == "brief":
        return path == BRIEF
    if path.startswith((".git/", ".codeville/")):
        return False
    if kind == "docs":
        return bool(_DOCS.search(path)) and not _SECRET.search(path)
    if kind == "code":
        return not _SECRET.search(path)
    if kind == "tests":
        return bool(_TEST.search(path))
    if kind == "build":
        return bool(_BUILD.search(path)) and not _SECRET.search(path)
    return False


# ---------------------------------------------------------------------------------------------- what needs Security

_SENSITIVE_WORDS = {
    "auth", "authentication", "authorization", "login", "logout", "signin", "signup", "session", "sessions", "password",
    "passwords", "token", "tokens", "jwt", "oauth", "secret", "secrets", "credential", "credentials", "permission",
    "permissions", "admin", "payment", "payments", "pay", "billing", "checkout", "stripe", "paypal", "invoice", "upload",
    "uploads", "crypto", "encrypt", "encryption", "apikey", "cookie", "cookies", "csrf", "cors",
}
_MANIFESTS = {"package.json", "requirements.txt", "pyproject.toml", "pipfile", "go.mod", "cargo.toml", "gemfile", "composer.json", "pom.xml", "build.gradle"}


def _words(text: str) -> set:
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    text = re.sub(r"\b(sign|log)[ -](in|up|out)\b", r"\1\2", text, flags=re.I)
    text = re.sub(r"\bapi[ -_]?key", "apikey", text, flags=re.I)
    return {w for w in re.split(r"[^a-z0-9]+", text.lower()) if w}


def sensitive_request(text: str) -> list:
    """The words in a request that mean Security must look at the change."""
    return sorted(_words(text) & _SENSITIVE_WORDS)


def sensitive_paths(paths: list) -> list:
    """The changed files that mean Security must look at the change: sign-in, payments, secrets, packages and so on."""
    out = []
    for p in paths:
        name = p.rsplit("/", 1)[-1].lower()
        if name in _MANIFESTS or _SECRET.search(p) or _words(p) & _SENSITIVE_WORDS:
            out.append(p)
    return out


# ---------------------------------------------------------------------------------------------- the project picture

MAX_SNAPSHOT_FILES = 20_000
MAX_KEEP_BYTES = 2_000_000


def snapshot(root: Path) -> dict:
    """Every project file: its bytes (to put it back) or, for a big file, its size and time (to see that it changed)."""
    out: dict = {}

    def walk(d: Path) -> None:
        try:
            entries = list(os.scandir(d))
        except OSError:
            return
        for e in entries:
            if len(out) >= MAX_SNAPSHOT_FILES:
                return
            try:
                if e.is_dir(follow_symlinks=False):
                    if e.name in IGNORE_DIRS or e.name in (".git", ".codeville"):
                        continue
                    walk(Path(e.path))
                elif e.is_file(follow_symlinks=False):
                    rel = Path(e.path).relative_to(root).as_posix()
                    st = e.stat()
                    out[rel] = Path(e.path).read_bytes() if st.st_size <= MAX_KEEP_BYTES else (st.st_size, st.st_mtime_ns)
            except OSError:
                continue

    walk(root)
    return out


def changed_files(before: dict, after: dict) -> list:
    return sorted(p for p in set(before) | set(after) if before.get(p) != after.get(p))


def put_back(root: Path, before: dict, paths: list) -> list:
    """Restores files to how they were before the agent worked. Returns the paths it restored or removed."""
    done = []
    for p in paths:
        target = root / p
        try:
            if p not in before:
                target.unlink(missing_ok=True)
            elif isinstance(before[p], bytes):
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(before[p])
            else:
                continue  # too big to have kept a copy; reported, not restored
            done.append(p)
        except OSError:
            continue
    return done


def _source_like(path: str) -> bool:
    name = path.rsplit("/", 1)[-1]
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    return ext in EXTENSIONS or name.startswith(".env") or bool(_BUILD.search(path))


# ---------------------------------------------------------------------------------------------- the project brief

MAX_BRIEF = 20_000


def read_brief(root: str) -> str:
    try:
        return (Path(root) / BRIEF).read_text(encoding="utf8")[:MAX_BRIEF]
    except OSError:
        return ""


def write_brief(root: str, text: str) -> str:
    """The owner's own edit of the brief. It is kept in the project (and in git), so the whole team and later runs see it."""
    target = Path(root) / BRIEF
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text[:MAX_BRIEF], encoding="utf8")
    return read_brief(root)


def record_decisions(root: str, pairs: list) -> None:
    """Adds the owner's answers to the brief's Decisions section, so they hold for this run and every later one."""
    lines = [f"- {time.strftime('%Y-%m-%d')} · {p['q']} → {p['a'] or 'No answer: the team decides and says what it chose.'}" for p in pairs]
    if not lines:
        return
    text = read_brief(root) or "# Project brief\n\nWritten with the owner of this project. Every agent on the team reads it first.\n"
    if re.search(r"^## Decisions\s*$", text, re.M):
        head, tail = re.split(r"^## Decisions\s*$", text, maxsplit=1, flags=re.M)
        nxt = re.search(r"^## ", tail, re.M)
        body, rest = (tail[:nxt.start()], tail[nxt.start():]) if nxt else (tail, "")
        text = head + "## Decisions" + body.rstrip() + "\n" + "\n".join(lines) + "\n" + ("\n" + rest if rest else "")
    else:
        text = text.rstrip() + "\n\n## Decisions\n" + "\n".join(lines) + "\n"
    write_brief(root, text)


# ---------------------------------------------------------------------------------------------- settings

def settings_path() -> Path:
    return Path(config_dir()) / "team.json"


def load_settings() -> dict:
    try:
        raw = json.loads(settings_path().read_text(encoding="utf8"))
    except (OSError, ValueError):
        raw = {}
    roles = raw.get("roles") if isinstance(raw.get("roles"), dict) else {}
    out = {"approveDesign": raw.get("approveDesign", True) is not False, "roles": {}}
    for r in ROLES:
        mine = roles.get(r) if isinstance(roles.get(r), dict) else {}
        out["roles"][r] = {
            "enabled": r == "lead" or mine.get("enabled", True) is not False,
            "model": str(mine.get("model") or "")[:80],
            "extra": str(mine.get("extra") or "")[:4000],
        }
    return out


def save_settings(change: dict) -> dict:
    s = load_settings()
    if "approveDesign" in change:
        s["approveDesign"] = bool(change["approveDesign"])
    for r, v in (change.get("roles") or {}).items():
        if r not in ROLES or not isinstance(v, dict):
            continue
        if "enabled" in v and r != "lead":
            s["roles"][r]["enabled"] = bool(v["enabled"])
        if "model" in v:
            s["roles"][r]["model"] = str(v["model"] or "").strip()[:80]
        if "extra" in v:
            s["roles"][r]["extra"] = str(v["extra"] or "")[:4000]
    path = settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(s, indent=2), encoding="utf8")
    return s


def describe() -> dict:
    """The roles as the Team page shows them, with this computer's settings."""
    s = load_settings()
    roles = []
    for r, meta in ROLES.items():
        roles.append({"id": r, "label": meta["label"], "color": meta["color"], "job": meta["job"], "may": meta["may"],
                      "instructions": INSTRUCTIONS[r], **s["roles"][r]})
    return {"roles": roles, "approveDesign": s["approveDesign"], "engine": "claude"}


# ---------------------------------------------------------------------------------------------- one run

class TeamProblem(Exception):
    def __init__(self, p: dict, status: int = 400):
        super().__init__(p["what"])
        self.problem = p
        self.status = status


@dataclass
class Stage:
    role: str
    why: str = ""
    status: str = "waiting"  # waiting, working, done, failed, stopped
    note: str = ""
    file: str = ""
    changed: list = field(default_factory=list)
    putBack: list = field(default_factory=list)
    result: dict = field(default_factory=dict)
    outputId: str = ""
    added: str = ""  # why it was added during the run, when it was
    task: Optional[int] = None  # which task this turn works on, when the work is split into tasks


@dataclass
class Run:
    id: str
    root: str
    request: str
    state: str = "picking"  # picking, pick, running, design, security, done, stopped, failed
    pick: list = field(default_factory=list)
    tasks: list = field(default_factory=list)
    plan: str = ""
    stages: list = field(default_factory=list)
    lead: Optional[Stage] = None
    changed: list = field(default_factory=list)
    summary: str = ""
    problem: Optional[dict] = None
    commit: Optional[dict] = None
    # The tests could not be run at all (a missing package, no test command): the work is done but nobody checked it.
    untested: bool = False
    # The tasks the work is split into: {"title", "criteria", "status"}. Status: waiting, working, done, untested, failing.
    work: list = field(default_factory=list)
    expanded: bool = False
    # Questions waiting for the owner ({"from", "q"}), and every answer given in this run ({"from", "q", "a"}).
    questions: list = field(default_factory=list)
    answers: list = field(default_factory=list)
    notes: str = ""
    started: int = field(default_factory=lambda: int(time.time() * 1000))
    gate: threading.Event = field(default_factory=threading.Event, repr=False)
    answer: dict = field(default_factory=dict, repr=False)
    stop: bool = False
    proc: Optional[subprocess.Popen] = field(default=None, repr=False)

    def public(self) -> dict:
        def st(s: Stage) -> dict:
            return {"role": s.role, "label": ROLES[s.role]["label"], "color": ROLES[s.role]["color"], "why": s.why, "status": s.status,
                    "note": s.note, "file": s.file, "changed": s.changed, "putBack": s.putBack, "result": s.result,
                    "outputId": s.outputId, "added": s.added, "task": s.task}
        return {
            "id": self.id, "root": self.root, "request": self.request, "state": self.state, "pick": self.pick,
            "tasks": self.tasks, "plan": self.plan, "stages": [st(s) for s in self.stages], "lead": st(self.lead) if self.lead else None,
            "changed": self.changed, "summary": self.summary, "problem": self.problem, "commit": self.commit, "notes": self.notes,
            "started": self.started, "untested": self.untested, "work": self.work, "questions": self.questions,
            "answers": self.answers, "queue": [{"id": q["id"], "request": q["request"]} for q in _queue],
        }


_lock = threading.Lock()
_current: dict = {"run": None}
MAX_STAGES = 40
MAX_FIX_ROUNDS = 2  # per task
MAX_QUEUE = 5
_queue: list = []  # requests waiting for the team: {"id", "root", "request"}


def current() -> Optional[Run]:
    return _current["run"]


def _busy() -> bool:
    run = current()
    return bool(run and run.state not in ("done", "stopped", "failed"))


# The way a stage is started. Tests replace it with a stand-in so no real agent runs.
def _claude_stage(role: str, prompt: str, root: str, hub: EventHub, emit: Callable[[str, str], None], model: str,
                  on_proc: Callable[[subprocess.Popen], None]) -> tuple:
    """Runs one agent with its own tool list. Returns (reply text, failed)."""
    exe = agent.claude_path()
    if not exe:
        raise TeamProblem(problem("Claude Code was not found", ["The team runs on Claude Code"], "Install Claude Code and sign in, then try again."))
    meta = ROLES[role]
    allowed = [f"mcp__{srv}__{t}" for srv in (agent.MCP_NAME, f"plugin_code-visualizer_{agent.MCP_NAME}") for t in meta["mcp"]]
    args = [exe, "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--no-session-persistence",
            "--tools", ",".join(meta["tools"]), "--allowedTools", ",".join(allowed)]
    cfg = agent.mcp_config()
    if cfg:
        args += ["--mcp-config", cfg]
    if meta["writes"] != "none":
        args += ["--permission-mode", "acceptEdits"]
    if model:
        args += ["--model", model]
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    proc = subprocess.Popen(args, cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                            encoding="utf-8", errors="replace", creationflags=flags, env=engines.child_env(quiet=True))
    on_proc(proc)
    # Claude Code's stream names its session, and the chat remembers that name to continue its conversation. A team
    # agent's session is not the chat's, so the chat's is put back afterwards.
    chat_session = agent.session_for(root)
    turn = _TeamTurn(prompt, root, hub, emit, role)

    def feed() -> None:
        try:
            proc.stdin.write(prompt)
            proc.stdin.close()
        except (OSError, ValueError):
            pass

    def pump(stream, name: str) -> None:
        for line in iter(stream.readline, ""):
            turn.line(line, name)
        stream.close()

    threads = [threading.Thread(target=feed, daemon=True), threading.Thread(target=pump, args=(proc.stdout, "out"), daemon=True),
               threading.Thread(target=pump, args=(proc.stderr, "err"), daemon=True)]
    for t in threads:
        t.start()
    proc.wait()
    for t in threads:
        t.join(timeout=2)
    if not turn.done:
        turn.finish(turn.failed or ("Stopped." if proc.returncode else ""), failed=bool(turn.failed) or bool(proc.returncode))
    with agent._lock:
        if chat_session:
            agent._sessions[agent._key(root)] = chat_session
        else:
            agent._sessions.pop(agent._key(root), None)
    return turn.text, turn.failed_run


class _TeamTurn(agent.Turn):
    """Claude Code's stream for one agent of the team. File changes and tools still reach the town, tagged with the
    role; the chat's own session events are left out, so a team run does not appear as a chat conversation."""

    def __init__(self, prompt: str, cwd: str, hub: EventHub, emit: Callable[[str, str], None], role: str):
        super().__init__(prompt, cwd, hub, emit, hooked=False, resumed=True)
        self.role = role
        self.text = ""
        self.failed_run = False

    def _push(self, event: dict) -> None:
        if event.get("type") in ("session.start", "prompt", "turn.end"):
            return
        self.hub.push({**event, "team": self.role})

    def finish(self, text: str, failed: bool = False) -> None:
        if self.done:
            return
        self.done = True
        self.text, self.failed_run = text or "", failed
        if failed and text:
            self.emit(text, "err")


run_stage = _claude_stage


def _json_object(text: str) -> Optional[dict]:
    """The last JSON object in a reply: a fenced block, or a {...} on its own."""
    for block in reversed(re.findall(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)):
        try:
            v = json.loads(block)
            if isinstance(v, dict):
                return v
        except ValueError:
            pass
    found = []  # (end, start, object): the outermost object that ends last wins, not one nested inside it
    for m in re.finditer(r"\{", text):
        try:
            v, end = json.JSONDecoder().raw_decode(text[m.start():])
        except ValueError:
            continue
        if isinstance(v, dict):
            found.append((m.start() + end, -m.start(), v))
    return max(found, key=lambda x: (x[0], x[1]))[2] if found else None


def _split_result(text: str) -> tuple:
    """(handoff note, result) from an agent's reply. The result is the JSON on the last line."""
    lines = text.rstrip().splitlines()
    result: dict = {}
    if lines:
        try:
            v = json.loads(lines[-1].strip().strip("`"))
            if isinstance(v, dict):
                result, lines = v, lines[:-1]
        except ValueError:
            pass
    status = result.get("status") if result.get("status") in ("done", "fail") else "done"
    needs = [n for n in result.get("needs") or [] if n in SPECIALISTS] if isinstance(result.get("needs"), list) else []
    severity = result.get("severity") if result.get("severity") in ("none", "low", "medium", "high") else "none"
    out = {"status": status, "needs": needs, "severity": severity}
    qs = [str(q).strip()[:400] for q in result.get("questions") or [] if isinstance(q, str) and q.strip()] if isinstance(result.get("questions"), list) else []
    if qs:
        out["questions"] = qs[:MAX_QUESTIONS]
    tasks = []
    for t in result.get("tasks") or [] if isinstance(result.get("tasks"), list) else []:
        if isinstance(t, dict) and isinstance(t.get("title"), str) and t["title"].strip():
            crit = [str(c).strip()[:300] for c in t.get("criteria") or [] if isinstance(c, str) and c.strip()] if isinstance(t.get("criteria"), list) else []
            tasks.append({"title": t["title"].strip()[:200], "criteria": crit[:6]})
    if tasks:
        out["tasks"] = tasks[:MAX_TASKS]
    return "\n".join(lines).strip().strip("`").strip(), out


def _could_not_test(stage: Stage) -> bool:
    """The tests could not even start (a missing package, no test command): not a failure of the code."""
    return any(str(w).startswith("test:") for w in stage.result.get("didNotRun", []))


class Team:
    """Runs one request through the team. One run at a time."""

    def __init__(self, hub: EventHub):
        self.hub = hub

    # ---- the outside world

    def start(self, root: str, request: str) -> Run:
        """Starts the request now, or, while the team is working, puts it in the queue. Returns the run that is shown."""
        request = request.strip()
        if not request:
            raise TeamProblem(problem("Tell the team what to do", ["The request is empty"], "Describe the feature or the fix."))
        with _lock:
            if _busy():
                if len(_queue) >= MAX_QUEUE:
                    raise TeamProblem(problem("The team's queue is full", [f"{MAX_QUEUE} requests are already waiting"], "Wait for one to start, or remove one."), 409)
                _queue.append({"id": new_id("tq"), "root": str(Path(root).resolve()), "request": request})
                run = current()
                self._tell(run)
                return run
            run = Run(id=new_id("team"), root=str(Path(root).resolve()), request=request)
            run.notes = f".codeville/team/{run.id}"
            _current["run"] = run
        threading.Thread(target=self._main, args=(run,), daemon=True).start()
        self._tell(run)
        return run

    def unqueue(self, item_id: str) -> Optional[Run]:
        """Takes a waiting request out of the queue."""
        with _lock:
            before = len(_queue)
            _queue[:] = [q for q in _queue if q["id"] != item_id]
            if len(_queue) == before:
                raise TeamProblem(problem("That request is not waiting any more", [f"No queued request {item_id}"], "It may have started already."), 404)
        run = current()
        if run:
            self._tell(run)
        return run

    def _next(self) -> None:
        """When a run ends, the next request in the queue starts."""
        with _lock:
            nxt = _queue.pop(0) if _queue else None
        if nxt:
            try:
                self.start(nxt["root"], nxt["request"])
            except TeamProblem:
                pass

    def answer(self, run_id: str, gate: str, **answer) -> Run:
        run = current()
        if not run or run.id != run_id:
            raise TeamProblem(problem("That team run is over", [f"No run {run_id}"], "Start a new one."), 404)
        if run.state != gate:
            raise TeamProblem(problem("The team is not waiting for that", [f"It is {run.state}"], "Look at the run again."), 409)
        run.answer = answer
        run.gate.set()
        return run

    def stop(self, run_id: str) -> Run:
        run = current()
        if not run or run.id != run_id:
            raise TeamProblem(problem("That team run is over", [f"No run {run_id}"], "Start a new one."), 404)
        run.stop = True
        run.gate.set()
        if run.proc and run.proc.poll() is None:
            run.proc.kill()
        return run

    # ---- inside

    def _tell(self, run: Run) -> None:
        self.hub.push({"type": "team.run", "source": "app", "run": run.public()})

    def _wait(self, run: Run, gate: str) -> dict:
        run.state = gate
        run.gate.clear()
        self._tell(run)
        run.gate.wait()
        run.gate.clear()
        if run.stop:
            return {}
        run.state = "running"
        return run.answer

    def _save(self, run: Run, name: str, text: str) -> str:
        rel = f"{run.notes}/{name}"
        target = Path(run.root) / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        keep_out = target.parent.parent / ".gitignore"  # the notes are for reading here, not for the repository
        if not keep_out.exists():
            keep_out.write_text("*\n", encoding="utf8")
        target.write_text(text, encoding="utf8")
        return rel

    def _prompt(self, run: Run, stage: Stage, extra: str) -> str:
        s = load_settings()
        parts = [INSTRUCTIONS[stage.role], OWNER]
        if s["roles"][stage.role]["extra"].strip():
            parts.append("Extra instructions from the person:\n" + s["roles"][stage.role]["extra"].strip())
        brief = read_brief(run.root).strip()
        if brief:
            parts.append(f"The project brief ({BRIEF}), kept with the owner. It wins over your own ideas:\n{brief}")
        parts.append(f"The request:\n{run.request}")
        if run.answers:
            parts.append("The owner's answers in this run:\n" + "\n".join(f"Q ({a['from']}): {a['q']}\nA: {a['a'] or 'No answer: decide, and say what you chose.'}" for a in run.answers))
        if run.plan or run.work:
            parts.append("The plan:\n" + run.plan + "".join(f"\n{n}. {t['title']}" + (f" [{t['status']}]" if t["status"] != "waiting" else "") for n, t in enumerate(run.work, 1)))
        if stage.task is not None and stage.task < len(run.work):
            t = run.work[stage.task]
            crit = "".join(f"\n- {c}" for c in t["criteria"]) or "\n- (none written; use the request)"
            parts.append(f"Your task now ({stage.task + 1} of {len(run.work)}): {t['title']}\nAcceptance criteria:{crit}\nWork on this task only; the others are handled before or after you.")
        done = [x for x in run.stages if x.status == "done" and x.note and (x.task is None or stage.task is None or x.task == stage.task)]
        if done:
            parts.append("Handoff notes so far, oldest first:\n\n" + "\n\n".join(f"## {ROLES[x.role]['label']}" + (f" (task {x.task + 1})" if x.task is not None else "") + f"\n{x.note[-6000:]}" for x in done[-10:]))
        if stage.why:
            parts.append(f"Why you were called: {stage.why}")
        if extra:
            parts.append(extra)
        return "\n\n".join(parts)

    def _work(self, run: Run, stage: Stage, extra: str = "") -> None:
        """One agent's turn: run it, put back what it may not change, save its note."""
        root = Path(run.root)
        stage.status, stage.outputId = "working", new_id("tout")
        self._tell(run)
        before = snapshot(root)
        brief_before = read_brief(run.root)
        began = int(time.time() * 1000)
        model = load_settings()["roles"][stage.role]["model"]

        def on_proc(proc: subprocess.Popen) -> None:
            run.proc = proc

        emit = lambda line, stream: self.hub.output({"runId": stage.outputId, "line": line, "stream": stream})  # noqa: E731
        try:
            text, failed = run_stage(stage.role, self._prompt(run, stage, extra), run.root, self.hub, emit, model, on_proc)
        except TeamProblem as err:
            text, failed = f"{err.problem['what']}. {err.problem['next']}", True
        except OSError as err:
            text, failed = f"Claude Code could not be started: {err}", True
        run.proc = None
        changed = changed_files(before, snapshot(root))
        narrow = ROLES[stage.role]["writes"] in ("brief", "docs")  # anything else they make is put back too
        refused = [p for p in changed if not may_write(stage.role, p) and (p in before or _source_like(p) or narrow)]
        stage.putBack = put_back(root, before, refused)
        # The brief is the owner's: only the Product analyst may change it, whatever the others try.
        if stage.role != "analyst" and read_brief(run.root) != brief_before:
            if brief_before:
                write_brief(run.root, brief_before)
            else:
                (root / BRIEF).unlink(missing_ok=True)
            stage.putBack.append(BRIEF)
        stage.changed = [p for p in changed if p not in refused]
        for p in stage.changed:
            if p not in run.changed:
                run.changed.append(p)
        for p in stage.putBack:
            self.hub.push({"type": "file.change", "source": "app", "path": p, "op": "edit", "team": stage.role})
        if stage.role == "lead":
            stage.note, stage.result = text.strip(), {}
        else:
            stage.note, stage.result = _split_result(text)
        # A check that could not even start is not a pass, whatever the agent says: say so where nobody can miss it.
        blocked = [e for e in self.hub.recent(1000) if e.get("type") == "run.end" and e.get("ts", 0) >= began and e.get("status") == "fail"
                   and (e.get("problem") or {}).get("what") in ("The tests did not run", "The build failed")]
        if blocked:
            stage.result["didNotRun"] = sorted({f"{e['kind']}: {((e['problem'].get('why') or [''])[0])[:160]}" for e in blocked})
        if stage.putBack:
            stage.note += "\n\nCodeville put back " + ", ".join(stage.putBack) + f": the {ROLES[stage.role]['label']} may not change them."
        stage.status = "stopped" if run.stop else "failed" if failed else "done"
        n = len([x for x in run.stages if x.status != "waiting"]) if stage.role != "lead" else 0
        stage.file = self._save(run, f"{n:02d}-{stage.role}.md", f"# {ROLES[stage.role]['label']}\n\n{stage.note}\n")
        self._tell(run)

    def _ask(self, run: Run, stage: Stage, qs: list) -> None:
        """Stops the run until the owner answers (or skips). The answers go into the brief and to every agent after."""
        who = ROLES[stage.role]["label"] + (f", task {stage.task + 1}" if stage.task is not None else "")
        run.questions = [{"from": who, "q": q} for q in qs[:MAX_QUESTIONS]]
        got = self._wait(run, "questions")
        if run.stop:
            run.questions = []
            return
        texts = got.get("answers") if isinstance(got.get("answers"), list) else []
        pairs = [{"from": q["from"], "q": q["q"], "a": str(texts[k] if k < len(texts) else "").strip()[:2000]} for k, q in enumerate(run.questions)]
        run.questions = []
        run.answers += pairs
        try:
            record_decisions(run.root, pairs)
        except OSError:
            pass
        self._tell(run)

    def _take_tasks(self, run: Run, stage: Stage) -> None:
        """The Product analyst's tasks, with their acceptance criteria, replace the Lead's rough list."""
        tasks = stage.result.get("tasks") or []
        if tasks and not run.expanded:
            run.work = [{"title": t["title"], "criteria": t["criteria"], "status": "waiting"} for t in tasks[:MAX_TASKS]]
            run.tasks = [t["title"] for t in run.work]

    def _expand(self, run: Run, i: int) -> None:
        """With more than one task, the developer, tester and reviewer each run once per task, task by task."""
        run.expanded = True
        if len(run.work) <= 1:
            return
        build = [s for s in run.stages[i:] if s.role in BUILD_ROLES and s.task is None and s.status == "waiting"]
        roles = [r for r in BUILD_ROLES if any(s.role == r for s in build)]
        why = {s.role: s.why for s in build}
        rest = [s for s in run.stages[i:] if s not in build]
        per_task = [Stage(r, why=why.get(r, ""), task=t) for t in range(len(run.work)) for r in roles]
        run.stages[i:] = per_task[:MAX_STAGES - i - len(rest)] + rest
        self._tell(run)

    def _close_task(self, run: Run, t: int) -> None:
        """A task's last turn is over: it is done, done but not tested, or still failing a check."""
        mine = [s for s in run.stages if s.task == t]
        last = {s.role: s for s in mine}  # the latest turn of each role
        failing = any(last[r].result.get("status") == "fail" for r in ("tester", "reviewer") if r in last and not (r == "tester" and _could_not_test(last[r])))
        run.work[t]["status"] = "failing" if failing else "untested" if run.work[t].get("untested") else "done"

    def _pick(self, run: Run, lead: Stage) -> Optional[list]:
        """The Lead's choice, checked: known roles, switched-on roles, a sane order, and Security when it is needed."""
        data = _json_object(lead.note) or {}
        steps = data.get("steps") if isinstance(data.get("steps"), list) else []
        enabled = load_settings()["roles"]
        out: list = []
        for st in steps:
            role = st.get("role") if isinstance(st, dict) else None
            if role in SPECIALISTS and enabled[role]["enabled"] and sum(1 for x in out if x["role"] == role) < 2:
                out.append({"role": role, "why": str(st.get("why") or "")[:200], "locked": False})
        if not out:
            return None
        run.tasks = [str(t)[:200] for t in data.get("tasks") or [] if isinstance(t, str)][:MAX_TASKS]
        run.work = [{"title": t, "criteria": [], "status": "waiting"} for t in run.tasks]
        run.plan = str(data.get("summary") or "")[:400]
        words = sensitive_request(run.request)
        if words and any(x["role"] in ("developer", "tester", "deployment") for x in out):
            sec = next((x for x in out if x["role"] == "security"), None)
            reason = f"The request mentions {', '.join(words[:3])}. Security always reviews such changes."
            if sec:
                sec.update(locked=True, why=sec["why"] or reason)
            else:
                out.append({"role": "security", "why": reason, "locked": True})
        return _ordered(out)

    def _main(self, run: Run) -> None:
        try:
            self._flow(run)
        except Exception as err:  # noqa: BLE001 - a run must always end in a state the window can show
            run.state, run.problem = "failed", problem("The team stopped with an error", [str(err)], "Try again. If it keeps happening, report it.")
        if run.stop and run.state not in ("failed",):
            run.state = "stopped"
            for s in run.stages:
                if s.status in ("waiting", "working"):
                    s.status = "stopped"
        run.summary = self._summary(run)
        try:
            self._save(run, "summary.md", run.summary)
            self._save(run, "run.json", json.dumps(run.public(), indent=2))
        except OSError:
            pass
        self._tell(run)
        if not run.stop:  # Stop ends this run; what is queued still waits for the person
            self._next()
        self._tell(run)

    def _flow(self, run: Run) -> None:
        run.lead = Stage("lead", why="Picks the team")
        self._work(run, run.lead, extra="")
        if run.stop:
            return
        if run.lead.status != "done":
            run.state, run.problem = "failed", problem("The Lead could not start", [run.lead.note[:300] or "No answer"], "Check that Claude Code is signed in on the AI engines page, then try again.")
            return
        picked = self._pick(run, run.lead)
        if not picked:
            run.state, run.problem = "failed", problem("The Lead did not pick a team", [run.lead.note[:300] or "No answer"], "Say more about what you want, then try again.")
            return
        run.pick = picked
        answer = self._wait(run, "pick")
        if run.stop:
            return
        chosen = answer.get("roles")
        if isinstance(chosen, list):
            run.pick = _apply_choice(run.pick, chosen)
        if not run.pick:
            run.stop = True
            return
        run.stages = [Stage(p["role"], why=p["why"]) for p in run.pick]
        self._tell(run)

        settings = load_settings()
        rounds: dict = {}
        helped: set = set()
        asked: set = set()
        i = 0
        while i < len(run.stages) and not run.stop:
            stage = run.stages[i]
            if stage.role in BUILD_ROLES and not run.expanded:
                self._expand(run, i)
                stage = run.stages[i]
            if stage.task is not None:
                run.work[stage.task]["status"] = "working"
            extra = ""
            prev = run.stages[i - 1] if i > 0 else None
            if (stage.role == "developer" and prev and prev.task == stage.task and prev.role in ("tester", "reviewer")
                    and prev.result.get("status") == "fail" and not (prev.role == "tester" and _could_not_test(prev))):
                extra = ("The Tester found failures. Fix the application code so the tests pass. Do not weaken the tests." if prev.role == "tester"
                         else "The Code reviewer found problems that must be fixed. Fix them, and only them.")
            self._work(run, stage, extra)
            if run.stop:
                break
            if stage.status == "failed":
                run.state, run.problem = "failed", problem(f"The {ROLES[stage.role]['label']} could not finish", [stage.note.splitlines()[0][:300] if stage.note else "No answer"], "Check that Claude Code is signed in, then try again.")
                return
            # A decision only the owner can make: stop and ask. The answer goes into the brief for everyone after.
            qs = stage.result.get("questions") or []
            if qs and (stage.role, stage.task) not in asked:
                asked.add((stage.role, stage.task))
                self._ask(run, stage, qs)
                if run.stop:
                    break
                if stage.role != "analyst" and stage.result.get("status") == "fail" and len(run.stages) < MAX_STAGES:
                    run.stages.insert(i + 1, Stage(stage.role, why="Carry on with your answers", added="Called again with the owner's answers", task=stage.task))
                    self._tell(run)
                    i += 1
                    continue
            if stage.role == "analyst":
                self._take_tasks(run, stage)
            later = [s.role for s in run.stages[i + 1:]]
            if stage.role == "architect" and settings["approveDesign"] and any(r in later for r in ("developer", "ux")):
                if not self._wait(run, "design").get("approve"):
                    run.stop = True
                    break
            if stage.role == "developer":
                risky = sensitive_paths(stage.changed)
                if risky and "security" not in later:
                    at = next((k for k in range(i + 1, len(run.stages)) if run.stages[k].role in ("docs", "deployment")), len(run.stages))
                    run.stages.insert(at, Stage("security", why="The change touches " + ", ".join(risky[:3]), added="The Lead added Security after the code was written."))
            could_not_test = stage.role == "tester" and _could_not_test(stage)
            if stage.role == "tester":
                if stage.task is None:
                    run.untested = could_not_test
                else:
                    run.work[stage.task]["untested"] = could_not_test
            key = stage.task
            if (stage.role in ("tester", "reviewer") and not could_not_test and stage.result.get("status") == "fail"
                    and rounds.get(key, 0) < MAX_FIX_ROUNDS and any(s.role == "developer" for s in run.stages) and len(run.stages) < MAX_STAGES - 2):
                rounds[key] = rounds.get(key, 0) + 1
                n = rounds[key]
                label = f"Fix round {n} of {MAX_FIX_ROUNDS}"
                again = [Stage("developer", why=f"Fix what the {ROLES[stage.role]['label']} found", added=label, task=key)]
                checks = ["tester"] if stage.role == "tester" else [r for r in ("tester",) if any(s.role == "tester" and s.task == key for s in run.stages[:i])] + ["reviewer"]
                again += [Stage(r, why="Check the fix", added=label, task=key) for r in checks]
                run.stages[i + 1:i + 1] = again
            for need in stage.result.get("needs") or []:
                if need not in HELP.get(stage.role, set()) or need in later or (need, stage.role) in helped or len(run.stages) >= MAX_STAGES - 1:
                    continue
                helped.add((need, stage.role))
                run.stages[i + 1:i + 1] = [Stage(need, why=f"The {ROLES[stage.role]['label']} asked for help", added=f"Asked for by the {ROLES[stage.role]['label']}", task=stage.task),
                                           Stage(stage.role, why="Carry on with the help", added=f"Back to the {ROLES[stage.role]['label']}", task=stage.task)]
            if stage.role == "security" and stage.result.get("severity") == "high":
                if not self._wait(run, "security").get("proceed"):
                    run.stop = True
                    break
            if stage.task is not None and not any(s.task == stage.task for s in run.stages[i + 1:]):
                self._close_task(run, stage.task)
            self._tell(run)
            i += 1
        if len(run.work) > 1:
            run.untested = any(t["status"] == "untested" for t in run.work)
        elif run.work and not run.stop:
            last = {s.role: s for s in run.stages}
            failing = any(last[r].result.get("status") == "fail" for r in ("tester", "reviewer") if r in last and not (r == "tester" and _could_not_test(last[r])))
            run.work[0]["status"] = "untested" if run.untested else "failing" if failing else "done"
        if run.stop:
            return
        if any(s.role == "deployment" and s.status == "done" for s in run.stages):
            run.commit = self._commit(run)
        run.state = "done"

    def _commit(self, run: Run) -> Optional[dict]:
        """Deployment prepares and commits; the person pushes. Only the files the team changed go in the commit, even
        when the person has other files staged, and a file the team made and then removed is left out."""
        root = run.root
        try:
            gitops._repo_or_raise(root)
        except gitops.GitProblem as err:
            return {"error": err.problem["what"], "next": err.problem["next"]}
        tracked = set(gitops._git(root, "ls-files", "--", *run.changed).stdout.split()) if run.changed else set()
        files = [p for p in run.changed if (Path(root) / p).exists() or p in tracked]
        if not files:
            return None
        first = run.request.strip().splitlines()[0][:68]
        message = f"{first}\n\n{run.plan or 'Made by the Codeville team.'}\n\nMade by the Codeville team, run {run.id}."
        add = gitops._git(root, "add", "--", *files)
        done = add if add.returncode != 0 else gitops._git(root, "commit", "-m", message, "--", *files)
        if done.returncode != 0:
            why = (done.stderr or done.stdout).strip().splitlines()
            return {"error": "The team's commit failed", "next": (why[-1] if why else "git refused") + ". Commit from Source control instead."}
        return {"hash": gitops._git(root, "rev-parse", "--short", "HEAD").stdout.strip(), "branch": gitops.branch_name(root),
                "files": len(files), "message": message}

    def _summary(self, run: Run) -> str:
        result = "done, not tested" if run.state == "done" and run.untested else run.state
        lines = [f"# Team run {run.id}", "", f"**Request:** {run.request}", "", f"**Result:** {result}"]
        if run.plan:
            lines += ["", f"**Plan:** {run.plan}"]
        if run.problem:
            lines += ["", f"**Problem:** {run.problem['what']}. {run.problem['next']}"]
        if len(run.work) > 1 or any(t["criteria"] for t in run.work):
            lines += ["", "## Tasks"]
            for n, t in enumerate(run.work, 1):
                lines.append(f"{n}. {t['title']} ({t['status']})")
                lines += [f"   - {c}" for c in t["criteria"]]
        if run.answers:
            lines += ["", "## Your answers"] + [f"- {a['q']} → {a['a'] or 'no answer; the team decided'}" for a in run.answers]
        if run.stages:
            lines += ["", "## Who worked"]
            for s in run.stages:
                first = next((l.strip("# ").strip() for l in s.note.splitlines() if l.strip()), "")
                lines.append(f"- {ROLES[s.role]['label']}" + (f" (task {s.task + 1})" if s.task is not None else "") + f": {s.status}" + (f". {first[:160]}" if first else "") + (f" ({s.added})" if s.added else ""))
        stuck = sorted({w for s in run.stages for w in s.result.get("didNotRun", [])})
        if stuck:
            lines += ["", "## Checks that could not run", *[f"- {w}" for w in stuck],
                      "", "Install what is missing, or add a test command, then ask the team to test again. The team cannot install packages."]
        if run.changed:
            lines += ["", "## Files changed", *[f"- {p}" for p in run.changed]]
        if run.commit and run.commit.get("hash"):
            lines += ["", f"Committed as {run.commit['hash']} on {run.commit['branch']}. Push it from Source control when you are ready."]
        elif run.commit:
            lines += ["", f"Not committed: {run.commit.get('error')}. {run.commit.get('next')}"]
        return "\n".join(lines) + "\n"


def _ordered(pick: list) -> list:
    """Keeps the Lead's order, except: Security, Docs and Deployment come last, in that order, once each."""
    rest = [p for p in pick if p["role"] not in FINAL_ROLES]
    return rest + [p for r in FINAL_ROLES for p in [x for x in pick if x["role"] == r][:1]]


def _apply_choice(pick: list, roles: list) -> list:
    """The person's changes to the pick. A locked Security cannot be removed; added roles take their usual place."""
    wanted = [r for r in roles if r in SPECIALISTS]
    kept = [p for p in pick if p["role"] in wanted or p.get("locked")]
    have = {p["role"] for p in kept}
    for r in SPECIALISTS:
        if r in wanted and r not in have:
            at = next((k for k, p in enumerate(kept) if SPECIALISTS.index(p["role"]) > SPECIALISTS.index(r)), len(kept))
            kept.insert(at, {"role": r, "why": "Added by you", "locked": False})
            have.add(r)
    return _ordered(kept)
