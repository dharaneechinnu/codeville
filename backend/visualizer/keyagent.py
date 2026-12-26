"""The coding agent for people who bring only an API key (or a local model).

A key by itself can answer questions, but it cannot read a project, edit files or use tools. OpenCode (open source,
MIT) can, with any provider's key, so Codeville ships it and runs it with the key saved in the AI Hub. Nothing has to be
installed or signed in. In the Chat and for the team, such an engine is named `key:<provider>`, for example `key:groq`.

What this file makes sure of:

- The key is handed over in a private file that is deleted as soon as the agent is running, so a command the agent runs
  finds it neither in its environment nor on the command line.
- The agent uses Codeville's own OpenCode folder, never the person's own OpenCode settings or sign-ins.
- Commands are refused unless the person allowed that exact command, the same rule as for Claude Code.
- A project may bring OpenCode plugins, and OpenCode runs those the moment it starts, before any permission is asked.
  A project that has them is refused, with a message that says why.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import threading
from pathlib import Path
from typing import Callable, Optional

from . import activity, agent, ai, engines, memory
from .config import config_dir
from .events import new_id, problem
from .exe import find_exe
from .hub import EventHub
from .parsers import normalize_path

PREFIX = "key:"
PROVIDER = "codeville"  # what the provider is called inside OpenCode's settings
_HERE = Path(__file__).resolve().parents[1]

# How much each kind of model can hold: (what it reads, what it writes). OpenCode shortens a conversation when it nears
# the first number. Providers do not say it in one common way, so these are safe guesses, not measurements.
_LIMITS = {"anthropic": (200_000, 32_000), "local": (32_768, 8_192), "other": (128_000, 16_000)}

# File tools of OpenCode, and what they mean for the town.
_FILE_TOOLS = {"write": "create", "edit": "edit", "patch": "edit", "apply_patch": "edit"}
_ANSI = re.compile(r"\x1b\[[0-9;]*m")
_REJECTED = "rejected permission"
# A command that can be allowed word for word. OpenCode splits a line with operators into several commands and reads
# * and ? as "anything", so a rule for such a line would allow more than what the person saw.
_PLAIN_COMMAND = re.compile(r"[^\n\r*?;&|<>`$(){}\\]+")

# Files the agent may never write: they decide what runs the next time an agent starts, or hold secrets.
_NEVER_EDIT = ["*.git/*", "*.opencode/*", "*opencode.json", "*opencode.jsonc", "*.claude/settings*", "*.mcp.json", "*.env", "*.env.*"]
_MAY_EDIT_ANYWAY = ["*.env.example"]


def is_key_engine(engine: str) -> bool:
    return engine.startswith(PREFIX)


def opencode_path() -> Optional[str]:
    """The copy that ships with Codeville, then one made by `npm run prepare:opencode`, then one the person installed."""
    name = "opencode.exe" if os.name == "nt" else "opencode"
    for folder in (_HERE / "opencode", _HERE.parent / "build" / "opencode"):
        if (folder / name).is_file():
            return str(folder / name)
    return find_exe("opencode")


def label_of(engine: str) -> str:
    p = ai.PROVIDERS.get(engine[len(PREFIX):])
    return p["label"] if p else engine


def ready_engines() -> list:
    """The engines a person can pick because they saved a key, or chose a local model: the one in use comes first."""
    s = ai.public_settings()
    out = [{"id": PREFIX + p["id"], "label": p["label"], "model": p["model"], "active": s["active"] == p["id"]}
           for p in s["providers"] if not p["cli"] and (p["hasKey"] or (p["ready"] and s["active"] == p["id"]))]
    return sorted(out, key=lambda e: not e["active"])


# ---------------------------------------------------------------------------------------------- before it starts

def unsafe_files(root: str) -> list:
    """Files in the project that OpenCode would run as soon as it starts, whatever it is told. OpenCode looks in the
    project's folder and every folder above it, so all of them are checked."""
    found = []
    here = Path(root).resolve()
    for folder in (here, *here.parents):
        dot = folder / ".opencode"
        for sub in ("plugin", "plugins", "tool", "tools"):
            try:
                found += [str(f) for f in (dot / sub).iterdir() if f.suffix.lower() in (".js", ".ts", ".mjs", ".cjs", ".mts", ".cts")]
            except OSError:
                pass
        for cfg in (folder / "opencode.json", folder / "opencode.jsonc", dot / "opencode.json", dot / "opencode.jsonc"):
            if not cfg.exists():
                continue
            try:
                text = cfg.read_text(encoding="utf8")
                data = json.loads(text)
                # {file:...} and {env:...} are filled in by OpenCode before it reads the file, so they can hide anything.
                risky = not isinstance(data, dict) or "plugin" in data or "{file:" in text or "{env:" in text
            except (OSError, ValueError):
                risky = True  # it cannot be read here (comments, for example), so nobody can say what is in it
            if risky:
                found.append(str(cfg))
    return found


def _check_project(root: str) -> None:
    bad = unsafe_files(root)
    if bad:
        names = [os.path.relpath(p, root).replace("\\", "/") for p in bad[:3]]
        raise agent.AgentProblem(problem(
            "This project brings its own OpenCode plugins", [f"{', '.join(names)} would run code as soon as the agent starts"],
            "If you trust the project, use the OpenCode engine from the AI Hub's Accounts tab. Otherwise remove these files first.",
        ))


# ---------------------------------------------------------------------------------------------- its settings

def _edit_rules() -> dict:
    return {"*": "allow", **{p: "deny" for p in _NEVER_EDIT}, **{p: "allow" for p in _MAY_EDIT_ANYWAY}}


def chat_permission(accept_edits: bool, also_allow: Optional[list] = None) -> dict:
    """What the agent may do in the Chat. "ask" is a refusal: nobody is there to answer, so the agent stops and the
    person sees what it wanted to do. The last rule that matches counts."""
    rules: dict = {
        "*": "ask", "read": "allow", "glob": "allow", "grep": "allow", "list": "allow", "skill": "allow", "todowrite": "allow", "todoread": "allow",
        "edit": _edit_rules() if accept_edits else "ask", "task": "deny", "question": "deny", "external_directory": "deny",
        **{f"codeville_{t}": "allow" for t in agent.SAFE_TOOLS},
    }
    bash = {"*": "ask"}
    for kind, value in also_allow or []:
        if kind == "bash":
            bash[value] = "allow"
        else:
            rules[value] = "allow"
    rules["bash"] = bash
    return rules


def plan_permission() -> dict:
    """Reading only: no edits, no commands, and nobody is asked."""
    return role_permission([], [t for t in agent.SAFE_TOOLS if t != "save_project_map"])


def role_permission(tools: list, mcp: list) -> dict:
    """What one agent of the team may do: only its own tools, and never a command."""
    rules: dict = {"*": "deny", "read": "allow", "glob": "allow", "grep": "allow", "list": "allow", "skill": "allow",
                   **{f"codeville_{t}": "allow" for t in mcp}}
    if "Edit" in tools:
        rules["edit"] = _edit_rules()
    return rules


def allow_rules(denials: list) -> list:
    """[(kind, value)] for exactly what was refused last time, and nothing wider."""
    out = []
    for d in denials:
        tool = str(d.get("tool") or "")
        command = (d.get("input") or {}).get("command")
        if tool == "bash":
            if isinstance(command, str) and _PLAIN_COMMAND.fullmatch(command.strip()):
                out.append(("bash", command.strip()))
        elif tool == "webfetch" or tool.startswith("codeville_"):
            out.append(("tool", tool))
    return out[:agent.MAX_ALLOWED]


def _adapter(pid: str, base: str) -> tuple:
    """(the OpenCode adapter, the address it expects)"""
    if pid == "anthropic":
        return "@ai-sdk/anthropic", base.rstrip("/") + ("" if base.rstrip("/").endswith("/v1") else "/v1")
    if pid == "openai":
        return "@ai-sdk/openai", base
    return "@ai-sdk/openai-compatible", base


def settings_for(pid: str, model: str, base: str, key_file: Optional[str], root: str, permission: dict, exe: str) -> dict:
    npm, url = _adapter(pid, base)
    context, output = _LIMITS["anthropic" if pid == "anthropic" else "local" if pid in ai.LOCAL else "other"]
    options = {"baseURL": url, "apiKey": f"{{file:{Path(key_file).as_posix()}}}" if key_file else "none"}
    cfg: dict = {
        "share": "disabled", "autoupdate": False, "snapshot": False,
        "enabled_providers": [PROVIDER], "model": f"{PROVIDER}/{model}", "small_model": f"{PROVIDER}/{model}",
        "provider": {PROVIDER: {"npm": npm, "name": ai.PROVIDERS[pid]["label"], "options": options,
                                "models": {model: {"name": model, "limit": {"context": context, "output": output}}}}},
        "permission": permission,
        # The project's own OpenCode settings are not read, so its written rules for agents are named here.
        "instructions": [(Path(root) / n).as_posix() for n in ("AGENTS.md", "CLAUDE.md") if (Path(root) / n).is_file()][:1],
    }
    script = _HERE.parent / "plugin" / "code-visualizer" / "scripts" / "mcp.mjs"
    if script.is_file():
        # The Codeville tools are a small script. The agent's own program can run it, so Node.js is not needed.
        cfg["mcp"] = {agent.MCP_NAME: {"type": "local", "command": [exe, str(script)], "environment": {"BUN_BE_BUN": "1", "CV_HOME": str(config_dir())}}}
    return cfg


def _no_install(folder: Path) -> None:
    """OpenCode downloads the package for writing plugins from npm into a new settings folder (18 MB) before its first
    answer. Codeville uses no plugins, so the folder says the package is there: the first message works offline and at once."""
    lock = folder / "package-lock.json"
    if lock.is_file():
        return
    (folder / "node_modules").mkdir(parents=True, exist_ok=True)
    lock.write_text(json.dumps({"lockfileVersion": 3, "packages": {"": {"dependencies": {"@opencode-ai/plugin": "*"}}}}), encoding="utf8")


def _env(cfg: dict, root: str) -> dict:
    home = Path(config_dir()) / "opencode"
    env = engines.child_env(quiet=True)
    for k in [k for k in env if k.startswith("OPENCODE")]:
        env.pop(k)  # the person's own OpenCode settings do not apply here
    for var, sub in (("XDG_CONFIG_HOME", "config"), ("XDG_DATA_HOME", "data"), ("XDG_CACHE_HOME", "cache"), ("XDG_STATE_HOME", "state")):
        (home / sub).mkdir(parents=True, exist_ok=True)
        env[var] = str(home / sub)
    _no_install(home / "config" / "opencode")
    env.update(OPENCODE_CONFIG_CONTENT=json.dumps(cfg), OPENCODE_DISABLE_PROJECT_CONFIG="1", OPENCODE_PURE="1",
               OPENCODE_DISABLE_AUTOUPDATE="1", OPENCODE_DISABLE_MODELS_FETCH="1", OPENCODE_DISABLE_LSP_DOWNLOAD="1")
    env["PWD"] = str(Path(root).resolve())  # OpenCode believes this before its real folder
    return env


# ---------------------------------------------------------------------------------------------- reading what it does

_LOG = re.compile(r"timestamp=\S+ level=")
_FAILED_CALL = re.compile(r'message="stream error".* small=false .*error\.error="((?:[^"\\]|\\.)*)"')
_AWAY = re.compile(r"connect|fetch failed|ECONN|ENOTFOUND|timed? ?out", re.I)


class KeyTurn(agent.Turn):
    """Reads one turn of the agent's JSON events and turns it into the same chat lines and events as Claude Code's."""

    def __init__(self, engine: str, model: str, prompt: str, cwd: str, hub: EventHub, emit: Callable[[str, str], None], resumed: bool,
                 live: bool = True):
        super().__init__(prompt, cwd, hub, emit, hooked=False, resumed=resumed, live=live)
        self.engine, self.model = engine, model
        self.said: list = []
        self.began = False
        self.cost = 0.0
        self.out_tokens = 0
        self.stray: list = []  # lines that are not events: they explain a failure to start
        self.tries = 0  # how often the provider has refused in a row
        self.hopeless = False  # trying again cannot help: the process is to be ended

    def _begin(self, session: Optional[str]) -> None:
        self.session = session or self.session
        if self.began:
            return
        self.began = True
        if not self.resumed:
            self._push({"type": "session.start", "source": "agent", "cwd": self.cwd, "agent": label_of(self.engine), "model": self.model})
        self._push({"type": "prompt", "source": "agent", "text": self.prompt[:agent.PROMPT_KEPT]})

    def line(self, raw: str, stream: str = "out") -> None:
        raw = _ANSI.sub("", raw).strip()
        if not raw:
            return
        try:
            d = json.loads(raw) if raw.startswith("{") else None
        except ValueError:
            d = None
        if not isinstance(d, dict) or not isinstance(d.get("type"), str):
            if stream == "err" and _LOG.match(raw):
                self._refused_by_provider(raw)
                return
            if "permission requested" not in raw:  # the refusal itself comes as an event
                self.stray = [*self.stray, raw][-10:]
            return
        part = d.get("part") if isinstance(d.get("part"), dict) else {}
        self._begin(d.get("sessionID"))
        self.tries = 0
        if d["type"] == "text":
            text = str(part.get("text") or "")
            if text.strip():
                self.said.append(text.strip())
                if self.live:
                    self.emit(text.rstrip() + "\n\n", "delta")
                for row in text.strip().splitlines():
                    self.emit(row, "out")
        elif d["type"] == "tool_use":
            self._tool(part)
        elif d["type"] == "step_finish":
            t = part.get("tokens") if isinstance(part.get("tokens"), dict) else {}
            cache = t.get("cache") if isinstance(t.get("cache"), dict) else {}
            self.context = sum(int(v or 0) for v in (t.get("input"), t.get("output"), cache.get("read"), cache.get("write")))
            self.out_tokens += int(t.get("output") or 0)
        elif d["type"] == "error":
            self.failed = self._explain(d.get("error"))

    def _refused_by_provider(self, raw: str) -> None:
        """OpenCode tries a failed request again and again without an event; only its log tells. So the person hears it
        after seconds, and the turn ends at once when waiting is no use."""
        m = _FAILED_CALL.search(raw)
        if not m or self.hopeless:
            return
        try:
            detail = json.loads(f'"{m.group(1)}"')
        except ValueError:
            detail = m.group(1)
        detail = re.sub(r"^\w*Error: ", "", detail).split(" (cause:")[0]
        label = label_of(self.engine)
        session = re.search(r"session\.id=(ses_\w+)", raw)
        self._begin(session.group(1) if session else None)
        self.tries += 1
        away = bool(_AWAY.search(detail))
        if ai.no_credit(detail):
            self.failed = self._explain({"data": {"message": detail, "statusCode": 402}})
        elif away and self.tries > 1:
            self.failed = self._explain({"data": {"message": detail}})
        elif self.tries == 1:
            self.emit(f"{label} {'does not answer' if away else 'is busy'}. Trying again…", "tool" if self.live else "out")
        self.hopeless = bool(self.failed)

    def _tool(self, part: dict) -> None:
        name = str(part.get("tool") or "tool")
        st = part.get("state") if isinstance(part.get("state"), dict) else {}
        inp = st.get("input") if isinstance(st.get("input"), dict) else {}
        target = agent._target({**inp, "file_path": inp.get("filePath")})
        self.emit(f"→ {name.replace('codeville_', 'codeville: ')} {target}".rstrip(), "tool" if self.live else "out")
        self._push({"type": "tool", "source": "agent", "tool": name, "phase": "start", "target": target or None})
        if st.get("status") == "error":
            if _REJECTED in str(st.get("error")):
                self.refused.append({"tool": name, "input": inp})
            self._push({"type": "tool", "source": "agent", "tool": name, "phase": "fail", "target": target or None})
            return
        self._todo(name, inp)
        if name in _FILE_TOOLS:
            meta = st.get("metadata") if isinstance(st.get("metadata"), dict) else {}
            files = [f.get("filePath") for f in meta.get("files") or [] if isinstance(f, dict)] or [inp.get("filePath")]
            op = "edit" if meta.get("exists") else _FILE_TOOLS[name]
            for f in files:
                if isinstance(f, str) and f:
                    self._push({"type": "file.change", "source": "agent", "path": normalize_path(f, self.cwd), "op": op})

    def _explain(self, err) -> str:
        """The provider's error in the words Codeville uses everywhere: what broke, and what to do next."""
        data = err.get("data") if isinstance(err, dict) and isinstance(err.get("data"), dict) else {}
        detail = str(data.get("message") or (err.get("name") if isinstance(err, dict) else "") or "")[:300]
        code = data.get("statusCode")
        label = label_of(self.engine)
        if isinstance(code, int):
            p = ai._http_problem(code, label, self.model, detail)
        elif _AWAY.search(detail):
            p = problem(f"Could not reach {label}", [detail], "Check your connection, or start the local model, then try again.")
        else:
            p = problem(f"{label} stopped with an error", [detail] if detail else [], "Try again, or pick another model in the AI Hub.")
        return " ".join(x for x in (p["what"] + ".", re.sub(r"(?<![.!?])$", ".", ". ".join(p["why"])) if p["why"] else "", p["next"]) if x)

    def end(self, code: int, stopped: bool = False) -> None:
        """The process is over. OpenCode has no closing event, so the turn's end is made here."""
        if stopped:
            self.failed = ""
        elif not self.failed and code != 0:
            self.failed = self._explain({"data": {"message": " ".join(self.stray[-2:])}})
        window = _LIMITS["anthropic" if self.engine == PREFIX + "anthropic" else "local" if self.engine[len(PREFIX):] in ai.LOCAL else "other"][0]
        if self.context:
            self.usage = {"used": self.context, "window": window, "out": self.out_tokens, "cost": None}
        text = self.failed or "\n\n".join(self.said) or ("Stopped." if stopped else "")
        if self.refused and not self.failed:
            wanted = "; ".join(agent._target(r["input"]) or r["tool"] for r in self.refused)
            text = (text + f"\n\nI stopped because this needs your OK: `{wanted}`").strip()
        self.finish(text, failed=bool(self.failed))


# ---------------------------------------------------------------------------------------------- running it

def launch(engine: str, root: str, permission: dict, model: str = "", session: Optional[str] = None) -> tuple:
    """Starts the agent. Returns (process, model, cleanup): `cleanup` deletes the key file and is safe to call twice."""
    exe = opencode_path()
    if not exe:
        raise agent.AgentProblem(problem(
            "The key agent is missing", ["OpenCode, which does the work when you use your own key, was not found"],
            "Reinstall Codeville. In a source checkout run `npm run prepare:opencode`.",
        ))
    _check_project(root)
    try:
        pid, p, key, picked, base = ai._resolve(engine[len(PREFIX):])
    except ai.AIProblem as err:
        raise agent.AgentProblem(err.problem) from None
    if p["api"] == "cli":
        raise agent.AgentProblem(problem("That is not a key", [f"{p['label']} is an account"], "Pick it under Accounts instead."))
    model = model or picked
    key_file = None
    if key:
        folder = Path(config_dir()) / "opencode"
        folder.mkdir(parents=True, exist_ok=True)
        fd, key_file = tempfile.mkstemp(dir=folder, prefix="k", suffix=".tmp")  # readable only by this user
        with os.fdopen(fd, "w", encoding="utf8") as f:
            f.write(key)

    def cleanup() -> None:
        if key_file:
            try:
                os.unlink(key_file)
            except OSError:
                pass

    try:
        cfg = settings_for(pid, model, base, key_file, root, permission, exe)
        args = [exe, "run", "--print-logs", "--log-level", "ERROR", "--pure", "--format", "json", "--title", "Codeville", "--model", f"{PROVIDER}/{model}", *(["--session", session] if session else [])]
        proc = subprocess.Popen(args, cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                encoding="utf-8", errors="replace", creationflags=engines._FLAGS, env=_env(cfg, root))
    except OSError as err:
        cleanup()
        raise agent.AgentProblem(problem("The key agent could not be started", [str(err)], "Reinstall Codeville, then try again.")) from None
    return proc, model, cleanup


def follow(proc: subprocess.Popen, turn: KeyTurn, prompt: str, cleanup: Callable[[], None]) -> int:
    """Feeds the prompt and reads the agent until it ends. Returns the exit code."""
    def feed() -> None:
        try:
            proc.stdin.write(prompt)
            proc.stdin.close()
        except (OSError, ValueError):
            pass

    def pump(stream, name: str) -> None:
        for line in iter(stream.readline, ""):
            if name == "out":
                cleanup()  # it answered, so it has read the key
            turn.line(line, name)
            if turn.hopeless and proc.poll() is None:
                proc.kill()
        stream.close()

    threads = [threading.Thread(target=feed, daemon=True), threading.Thread(target=pump, args=(proc.stdout, "out"), daemon=True),
               threading.Thread(target=pump, args=(proc.stderr, "err"), daemon=True)]
    for t in threads:
        t.start()
    try:
        code = proc.wait()
    finally:
        cleanup()
    for t in threads:
        t.join(timeout=2)
    return code


_sessions: dict = {}  # (project folder, engine) -> the conversation to continue
_denied: dict = {}  # the same key -> {"session", "items"}: what the agent was not allowed to do


def send(engine: str, prompt: str, cwd: str, hub: EventHub, on_output: Optional[Callable[[str, str, str], None]] = None,
         accept_edits: bool = True, session_id: Optional[str] = None, fresh: bool = False, allow_denied: bool = False,
         attach: Optional[list] = None, plan: bool = False) -> str:
    """One prompt in the Chat. The project's conversation with this engine goes on unless `fresh` starts a new one."""
    key = (agent._key(cwd), engine)
    with agent._lock:
        # A conversation of another engine cannot be continued here; its ids look different.
        named = session_id if session_id and session_id.startswith("ses_") else None
        resume = None if fresh else (named or _sessions.get(key))
        last = _denied.pop(key, None) or {}
    also = allow_rules(last.get("items", [])) if allow_denied and resume and last.get("session") == resume else []
    if allow_denied and not also:
        raise agent.AgentProblem(problem(
            "That cannot be allowed from here", ["Only one plain command at a time can be allowed, in the conversation that asked for it"],
            "Run it yourself in the Terminal, then tell the agent to go on.",
        ))
    given, mark = agent._with_context(cwd, prompt, attach, resume, plan)
    proc, model, cleanup = launch(engine, cwd, plan_permission() if plan else chat_permission(accept_edits, also), session=resume)
    run_id = new_id("agent")
    run = agent.AgentRun(run_id, proc)
    with agent._lock:
        agent._runs[run_id] = run
    activity.begin(hub, run_id, "chat", prompt, label_of(engine), cwd)
    turn = KeyTurn(engine, model, prompt, cwd, hub, lambda line, stream: on_output(line, stream, run_id) if on_output else None, bool(resume))
    turn.session = resume

    def watch() -> None:
        code = follow(proc, turn, given, cleanup)
        memory.told(turn.session, mark if turn.began else None)
        with agent._lock:
            agent._runs.pop(run_id, None)
            if turn.session:
                _sessions[key] = turn.session
            _denied[key] = {"session": turn.session, "items": turn.refused}
        turn._begin(None)
        turn.end(code, run.stopped)
        agent.end_activity(hub, run, turn.trouble, turn.refused)

    threading.Thread(target=watch, daemon=True).start()
    return run_id


def ask_role(engine: str, prompt: str, root: str, permission: dict, turn: KeyTurn, on_proc: Callable[[subprocess.Popen], None], model: str = "") -> int:
    """One agent of the team: a fresh conversation with its own permissions, read until it ends."""
    proc, _, cleanup = launch(engine, root, permission, model=model)
    on_proc(proc)
    return follow(proc, turn, prompt, cleanup)
