"""Runs the user's own coding agent on this computer. Claude Code runs as a real conversation; the other AI engines
(Copilot, Codex, Gemini, ... see engines.py) answer one prompt at a time and their output is shown as they print it.

Each prompt starts `claude -p` in its native streaming mode and reads what it prints as it goes: the words as they are
written, each tool it uses, and how the turn ended. A project keeps its session, so the next prompt continues the same
conversation (`--resume`) instead of starting over. Claude Code is given the Codeville tools (the plugin's MCP server),
so it can ask this app about the project and save a project map.

Nothing here edits files; Claude Code does, and only in the folder the user opened. When the Codeville plugin is
installed, its hooks report what Claude Code does; when it is not, the stream is turned into the same events here, so
the chat and the town work either way."""

from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from django.db import DatabaseError

from . import activity, engines, memory, todos
from .claude_hooks import FILE_TOOLS
from .config import config_dir
from .events import new_id, problem
from .exe import find_exe
from .hub import EventHub
from .parsers import normalize_path

log = logging.getLogger(__name__)
MCP_NAME = "codeville"
# The Codeville tools Claude Code may call without asking: the ones that only read the project, and saving the project
# map. `run_check` is left out on purpose: it runs a shell command, so it goes through Claude Code's own permissions.
SAFE_TOOLS = (
    "project_map", "analyze_project", "detect_stack", "find_connections", "project_map_request", "save_project_map",
    "find_commands", "find_tests", "find_features", "recent_events", "current_problems", "git_status",
    "remember", "recall", "read_session",
)
ALLOWED_TOOLS = [f"mcp__{server}__{tool}" for server in (MCP_NAME, f"plugin_code-visualizer_{MCP_NAME}") for tool in SAFE_TOOLS]
# Plan first: the agent gets no tool that changes a file or runs a command, so it cannot start early.
PLAN_TOOLS = ("Read", "Grep", "Glob", "WebFetch", "WebSearch", "TodoWrite")
PLAN = (
    "Plan only, for this one message. Do not change any file and do not run commands: you have no tools for that now. Read what you need, "
    "then answer with the plan in Markdown, for a person who will change it and may not be a programmer: one sentence on what they get, the "
    "steps in order with the files each one touches, how to check that it works, and the questions you need answered, if any. Keep it "
    "short. The person starts the work themselves."
)
NOT_SIGNED_IN = re.compile(r"(invalid api key|please run /login|not logged in|authentication_error|oauth token has expired)", re.I)
NO_SESSION = re.compile(r"no conversation found", re.I)
# How much of a prompt and of an answer is kept in the conversation. Long answers are common: a plan, a review, a file.
PROMPT_KEPT = 8000
ANSWER_KEPT = 20000
SIGN_IN_HELP = "Claude Code is not signed in. Open a terminal, run `claude`, sign in, then send your message again."


class AgentProblem(Exception):
    def __init__(self, p: dict):
        super().__init__(p["what"])
        self.problem = p


@dataclass
class AgentRun:
    run_id: str
    proc: subprocess.Popen
    stopped: bool = False  # the person pressed Stop


_runs: dict = {}
_sessions: dict = {}  # project folder -> the Claude Code session to continue
_lock = threading.Lock()
_plugin: dict = {"at": 0.0, "installed": False}
# project folder -> {"session": the conversation it happened in, "items": what Claude Code was not allowed to do}
_denied: dict = {}
MAX_ALLOWED = 10


def denied_for(cwd: str) -> list:
    with _lock:
        return list((_denied.get(_key(cwd)) or {}).get("items", []))


def allow_rules(denials: list) -> list:
    """Permission rules for exactly what was refused: the same command, word for word, and nothing wider. Another
    tool (a web page, for example) is allowed by its name, since it has no command to pin down."""
    rules: list = []
    for d in denials:
        tool, inp = str(d.get("tool") or ""), d.get("input") if isinstance(d.get("input"), dict) else {}
        command = inp.get("command")
        if tool == "Bash":
            if not isinstance(command, str) or not command.strip() or "\n" in command:
                continue  # a command over several lines cannot be named exactly; it stays blocked
            rule = f"Bash({command.strip()})"
        elif re.fullmatch(r"[A-Za-z][\w-]*", tool):
            rule = tool
        else:
            continue
        if rule not in rules:
            rules.append(rule)
    return rules[:MAX_ALLOWED]


def claude_path() -> Optional[str]:
    return find_exe("claude")


def _key(cwd: str) -> str:
    return os.path.normcase(os.path.abspath(cwd))


def session_for(cwd: str) -> Optional[str]:
    with _lock:
        return _sessions.get(_key(cwd))


def forget_session(cwd: str) -> None:
    with _lock:
        _sessions.pop(_key(cwd), None)


def forget_plugin_state() -> None:
    """Call after the plugin is installed or removed, so the next prompt checks again."""
    _plugin["at"] = 0.0


def plugin_installed() -> bool:
    """Whether the plugin's hooks will report this session. Asked at most once every few minutes: it starts `claude`."""
    if time.time() - _plugin["at"] > 300:
        from . import connector

        _plugin["installed"] = bool(connector.status().get("installed"))
        _plugin["at"] = time.time()
    return _plugin["installed"]


def mcp_config() -> Optional[str]:
    """A file that tells Claude Code how to start the Codeville tool server. Used when the plugin is not installed."""
    script = Path(__file__).resolve().parents[2] / "plugin" / "code-visualizer" / "scripts" / "mcp.mjs"
    if not script.is_file():
        return None
    target = Path(config_dir()) / "mcp.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps({"mcpServers": {MCP_NAME: {"command": "node", "args": [str(script)]}}}), encoding="utf8")
    return str(target)


def build_args(exe: str, model: Optional[str], accept_edits: bool, resume: Optional[str], hooked: bool,
               also_allow: Optional[list] = None, plan: bool = False) -> list:
    """The prompt itself goes in on standard input, so long prompts with new lines survive every shell."""
    args = [exe, "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"]
    if resume:
        args += ["--resume", resume]
    if model:
        args += ["--model", model]
    if plan:
        args += ["--tools", ",".join(PLAN_TOOLS)]
    elif accept_edits:
        args += ["--permission-mode", "acceptEdits"]
    if not hooked:
        cfg = mcp_config()
        if cfg:
            args += ["--mcp-config", cfg]
    # What the user allowed for this one prompt goes in as its own values, so a comma in a command stays in it.
    # A plan has no to-do list: its tools are the ones named above, and nothing is worked on yet.
    allowed = [t for t in ALLOWED_TOOLS if not t.endswith("save_project_map")] if plan else [*ALLOWED_TOOLS, *todos.CLAUDE_TOOLS]
    args += ["--allowedTools", ",".join(allowed), *(also_allow or [])]
    return args


def _target(inp: dict) -> str:
    for k in ("file_path", "notebook_path", "command", "pattern", "url", "path", "description"):
        v = inp.get(k)
        if isinstance(v, str) and v:
            return v.splitlines()[0][:120]
    return ""


class Turn:
    """Reads one turn of Claude Code's stream and turns it into what the app shows: lines for the chat and events."""

    def __init__(self, prompt: str, cwd: str, hub: EventHub, emit: Callable[[str, str], None], hooked: bool, resumed: bool,
                 live: bool = False):
        self.prompt, self.cwd, self.hub, self.emit, self.hooked, self.resumed = prompt, cwd, hub, emit, hooked, resumed
        # The chat shows the answer as it is written: the words go out as they arrive ("delta"), and each tool as its
        # own kind of line ("tool"). Whole lines still go out as before, for the terminal.
        self.live = live
        self.session: Optional[str] = None
        self.buf = ""
        self.done = False
        self.failed = ""
        # How full the conversation's memory is after this turn, and what the turn cost. Shown as a ring in the chat.
        self.context = 0
        self.usage: Optional[dict] = None
        self.refused: list = []  # what the agent wanted to do and was not allowed to
        self.trouble = ""  # the error the turn ended with
        self.todos: Optional[list] = None  # the agent's to-do list, once it used one in this turn
        self.asked: dict = {}  # a use of a to-do tool that has no answer yet: its id -> (tool, input)

    def _push(self, event: dict) -> None:
        self.hub.push({**event, **({"sessionId": self.session} if self.session else {})})

    def _todo(self, tool: str, inp: dict, answer: str = "") -> None:
        """The agent changed its to-do list: the chat gets the whole list as it is now. Also with the plugin, whose
        hooks name the tool and not what was in it."""
        if self.todos is None:
            # A continued conversation goes on with its list, unless everything on it was done.
            last = self.hub.find(lambda e: e["type"] == "todo" and e.get("sessionId") == self.session, 2000) if self.session else None
            before = last["items"] if last else []
            self.todos = before if any(t["state"] != "done" for t in before) else []
        items = todos.change(self.todos, tool, inp, answer)
        if items is not None:
            self.todos = items
            self._push({"type": "todo", "source": "agent", "items": items})

    def _flush(self, everything: bool = False) -> None:
        while "\n" in self.buf:
            line, self.buf = self.buf.split("\n", 1)
            self.emit(line, "out")
        if everything and self.buf:
            self.emit(self.buf, "out")
            self.buf = ""

    def line(self, raw: str, stream: str = "out") -> None:
        raw = raw.strip()
        if not raw:
            return
        try:
            d = json.loads(raw) if raw.startswith("{") else None
        except ValueError:
            d = None
        if not isinstance(d, dict):
            # Not part of the stream: an error the command printed. Say it in plain words when we know it.
            if NOT_SIGNED_IN.search(raw):
                self.failed = SIGN_IN_HELP
            elif NO_SESSION.search(raw):
                self.failed = "That conversation could not be continued. Send your message again to start a new one."
                forget_session(self.cwd)
            self.emit(raw, stream)
            return
        kind = d.get("type")
        if kind == "system" and d.get("subtype") == "init":
            self.session = d.get("session_id") or self.session
            if self.session:
                with _lock:
                    _sessions[_key(self.cwd)] = self.session
            if not self.hooked:
                if not self.resumed:
                    self._push({"type": "session.start", "source": "agent", "cwd": self.cwd, "agent": "Claude Code", "model": d.get("model")})
                self._push({"type": "prompt", "source": "agent", "text": self.prompt[:PROMPT_KEPT]})
        elif kind == "stream_event":
            ev = d.get("event") or {}
            delta = ev.get("delta") or {}
            if ev.get("type") == "content_block_delta" and delta.get("type") == "text_delta":
                self.buf += delta.get("text") or ""
                if self.live and delta.get("text"):
                    self.emit(delta["text"], "delta")
                self._flush()
            elif ev.get("type") == "content_block_stop":
                self._flush(True)
        elif kind == "assistant":
            # What the model was sent for this step is what the conversation now holds; the last step counts.
            u = (d.get("message") or {}).get("usage")
            if isinstance(u, dict):
                sent = sum(int(u.get(k) or 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
                if sent:
                    self.context = sent + int(u.get("output_tokens") or 0)
            for block in (d.get("message") or {}).get("content") or []:
                if not isinstance(block, dict) or block.get("type") != "tool_use":
                    continue
                name = str(block.get("name") or "tool")
                inp = block.get("input") if isinstance(block.get("input"), dict) else {}
                target = _target(inp)
                if name in todos.WRITES and block.get("id") and not d.get("parent_tool_use_id"):  # a sub-agent's list is its own
                    self.asked[block["id"]] = (name, inp)
                self._flush(True)
                self.emit(f"→ {name.replace('mcp__', '').replace('__', ': ')} {target}".rstrip(), "tool" if self.live else "out")
                if self.hooked:
                    continue  # the plugin's hooks report tools and file changes
                self._push({"type": "tool", "source": "agent", "tool": name, "phase": "start", "target": target or None})
                file = inp.get("file_path") or inp.get("notebook_path")
                if name in FILE_TOOLS and isinstance(file, str) and file:
                    self._push({"type": "file.change", "source": "agent", "path": normalize_path(file, self.cwd), "op": FILE_TOOLS[name]})
        elif kind == "user" and self.asked:
            content = (d.get("message") or {}).get("content")
            for block in content if isinstance(content, list) else []:
                use = self.asked.pop(block.get("tool_use_id"), None) if isinstance(block, dict) else None
                if use and not block.get("is_error"):
                    said = block.get("content")
                    self._todo(*use, said if isinstance(said, str) else json.dumps(said))
        elif kind == "result":
            self._flush(True)
            text = str(d.get("result") or "")
            if d.get("is_error") and NOT_SIGNED_IN.search(text):
                text = SIGN_IN_HELP
            # Something Claude Code wanted to do and was not allowed to. Without this the user only sees it give up.
            models = d.get("modelUsage") if isinstance(d.get("modelUsage"), dict) else {}
            window = max([int(m.get("contextWindow") or 0) for m in models.values() if isinstance(m, dict)] or [0])
            total = d.get("usage") if isinstance(d.get("usage"), dict) else {}
            if self.context and window:
                cost = d.get("total_cost_usd")
                self.usage = {"used": self.context, "window": window, "out": int(total.get("output_tokens") or 0),
                              "cost": round(float(cost), 4) if isinstance(cost, (int, float)) else None}
            refused = []
            for denial in d.get("permission_denials") or []:
                if not isinstance(denial, dict):
                    continue
                inp = denial.get("tool_input") if isinstance(denial.get("tool_input"), dict) else {}
                refused.append({"tool": str(denial.get("tool_name") or ""), "input": inp})
                self._push({"type": "tool", "source": "agent", "tool": str(denial.get("tool_name") or "tool"), "phase": "fail", "target": _target(inp) or None})
            # Kept so the user can allow exactly these and let Claude Code go on.
            with _lock:
                _denied[_key(self.cwd)] = {"session": self.session, "items": refused}
            self.refused = refused
            self.finish(text, bool(d.get("is_error")))

    def finish(self, text: str, failed: bool = False) -> None:
        if self.done:
            return
        self.done = True
        self.trouble = text if failed else ""
        if failed and text:
            self.emit(text, "err")
        # The whole answer, also with the plugin: its Stop hook reports the last words too, and the chat shows one of them.
        self._push({"type": "turn.end", "source": "app", "message": text[:ANSWER_KEPT] or None, **({"failed": True} if failed else {}),
                    **({"usage": self.usage} if self.usage else {})})


def _with_context(cwd: str, prompt: str, attach: Optional[list], session: Optional[str], plan: bool = False) -> tuple:
    if plan:
        given, mark = _with_context(cwd, prompt, attach, session)
        return memory.beside(given, PLAN), mark
    try:
        return memory.with_context(cwd, prompt, attach, session)
    except memory.MemoryProblem as err:
        raise AgentProblem(err.problem) from None
    except DatabaseError:  # a locked or full database must not stop the person from working
        log.exception("the prompt goes out without its background")
        return prompt, None


def send_prompt(prompt: str, cwd: str, hub: EventHub, model: Optional[str] = None,
                on_output: Optional[Callable[[str, str, str], None]] = None, accept_edits: bool = True,
                session_id: Optional[str] = None, fresh: bool = False, engine: str = "claude",
                allow_denied: bool = False, attach: Optional[list] = None, plan: bool = False) -> str:
    """Sends one prompt. With Claude Code it continues the project's conversation unless `fresh` asks for a new one or
    `session_id` names another one to continue. Any other engine gets the prompt on its own. What the person wants
    remembered goes in front of it, and the notes of the earlier conversations in `attach`. With `plan` the agent can
    only read, and answers with a plan."""
    show = on_output

    def on_output(line: str, stream: str, run_id: str) -> None:  # noqa: F811 - the same callback, and the run is noted
        activity.note(run_id, line)
        if show:
            show(line, stream, run_id)

    if engine.startswith("key:"):
        from . import keyagent  # it builds on this module, so it is loaded when it is needed

        return keyagent.send(engine, prompt, cwd, hub, on_output, accept_edits, session_id, fresh, allow_denied, attach, plan)
    if session_id and session_id.startswith("ses_"):
        session_id = None  # a conversation of a key engine; Claude Code cannot continue it
    if engine != "claude":
        return _send_plain(engine, prompt, cwd, hub, model, on_output, accept_edits, attach, plan)
    exe = claude_path()
    if not exe:
        raise AgentProblem(problem(
            "Claude Code was not found", ["The `claude` command is not on this computer's PATH"],
            "Install Claude Code, then try again. The app still shows what it does when you use it from a terminal.",
        ))
    if fresh:
        forget_session(cwd)
    # The user may allow what the last turn was refused. It holds for this one prompt and for those exact commands.
    resume = None if fresh else (session_id or session_for(cwd))
    with _lock:
        last = _denied.pop(_key(cwd), None) or {}
    # Only in the conversation where it was refused: allowing in one conversation must never let another one run it.
    same = bool(resume) and last.get("session") == resume
    also_allow = allow_rules(last.get("items", [])) if allow_denied and same else []
    if allow_denied and not also_allow:
        raise AgentProblem(problem(
            "There is nothing to allow any more", ["Codeville was restarted, or another prompt or conversation came in between"],
            "Send your request again. If Claude Code is stopped again, allow it then.",
        ))
    given, mark = _with_context(cwd, prompt, attach, resume, plan)
    hooked = plugin_installed()
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    proc = subprocess.Popen(
        build_args(exe, model, accept_edits, resume, hooked, also_allow, plan), cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        stdin=subprocess.PIPE, text=True, encoding="utf-8", errors="replace", creationflags=flags,
    )
    try:
        proc.stdin.write(given)
        proc.stdin.close()
    except OSError:
        pass
    run_id = new_id("agent")
    run = AgentRun(run_id, proc)
    with _lock:
        _runs[run_id] = run
    activity.begin(hub, run_id, "chat", prompt, "Claude Code", cwd)
    turn = Turn(prompt, cwd, hub, lambda line, stream: on_output(line, stream, run_id) if on_output else None, hooked, bool(resume), live=True)
    turn.session = resume

    def pump(stream, name: str) -> None:
        for line in iter(stream.readline, ""):
            turn.line(line, name)
        stream.close()

    def watch() -> None:
        threads = [threading.Thread(target=pump, args=(proc.stdout, "out"), daemon=True), threading.Thread(target=pump, args=(proc.stderr, "err"), daemon=True)]
        for t in threads:
            t.start()
        proc.wait()
        for t in threads:
            t.join(timeout=2)
        with _lock:
            _runs.pop(run_id, None)
        memory.told(turn.session, mark if turn.done else None)
        # A turn that never reported its own end: it was stopped, or the command failed before it could start.
        turn.finish(turn.failed or ("Stopped." if proc.returncode else ""), failed=bool(turn.failed))
        end_activity(hub, run, turn.trouble or turn.failed or ("Claude Code stopped with an error" if proc.returncode else ""), turn.refused)

    threading.Thread(target=watch, daemon=True).start()
    return run_id


def _send_plain(engine: str, prompt: str, cwd: str, hub: EventHub, model: Optional[str],
                on_output: Optional[Callable[[str, str, str], None]], accept_edits: bool, attach: Optional[list] = None, plan: bool = False) -> str:
    """An engine without Claude Code's stream: the prompt goes in on standard input and its lines are shown as they come."""
    try:
        label = engines.spec(engine)["label"]
        args = engines.plan_command(engine, model) if plan else engines.agent_command(engine, model, accept_edits)
    except engines.EngineProblem as err:
        raise AgentProblem(err.problem) from None
    given, _ = _with_context(cwd, prompt, attach, None, plan)
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    try:
        proc = subprocess.Popen(
            args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.PIPE,
            text=True, encoding="utf-8", errors="replace", creationflags=flags, env=engines.child_env(),
        )
    except OSError as err:
        raise AgentProblem(problem(f"{label} could not be started", [str(err)], "Reinstall it, then try again.")) from None

    def feed() -> None:
        try:
            proc.stdin.write(given)
            proc.stdin.close()
        except (OSError, ValueError):
            pass  # it exited before reading; its own output says why

    threading.Thread(target=feed, daemon=True).start()
    run_id = new_id("agent")
    run = AgentRun(run_id, proc)
    with _lock:
        _runs[run_id] = run
    activity.begin(hub, run_id, "chat", prompt, label, cwd)
    hub.push({"type": "prompt", "source": "app", "text": prompt[:PROMPT_KEPT]})
    said: dict = {"out": [], "err": []}  # the last lines it printed, to explain a failure
    answer: list = []  # what it wrote on standard output: that is its reply

    def tell(line: str, name: str) -> None:
        said[name].append(line)
        del said[name][:-20]
        if name == "out":
            answer.append(line)
            del answer[:-400]
        if on_output:
            on_output(line, name, run_id)

    def pump(stream, name: str) -> None:
        for line in iter(stream.readline, ""):
            clean = line.rstrip("\r\n")
            if clean:
                tell(clean, name)
        stream.close()

    def watch() -> None:
        threads = [threading.Thread(target=pump, args=(proc.stdout, "out"), daemon=True), threading.Thread(target=pump, args=(proc.stderr, "err"), daemon=True)]
        for t in threads:
            t.start()
        proc.wait()
        for t in threads:
            t.join(timeout=2)
        with _lock:
            _runs.pop(run_id, None)
        if (proc.returncode or 0) > 0:  # a negative code means the user pressed Stop
            # A failed run usually means the account: say what to do, not only what the tool printed.
            # Its error stream, when it has one: the other stream is the agent talking about the user's code.
            p = engines.explain(engine, model, proc.returncode, "\n".join(said["err"] or said["out"]))
            failed = f"{p['what']}. {p['next']}"
            tell(failed, "err")
            answer.append(failed)
        # Like Claude Code's last words, the reply becomes a message in the conversation.
        text = "\n".join(answer)[-ANSWER_KEPT:] or ("Stopped." if proc.returncode else f"{label} finished and printed nothing.")
        hub.push({"type": "turn.end", "source": "app", "message": text, **({"failed": True} if (proc.returncode or 0) > 0 else {})})
        end_activity(hub, run, answer[-1] if (proc.returncode or 0) > 0 else "", [])

    threading.Thread(target=watch, daemon=True).start()
    return run_id


def end_activity(hub: EventHub, run: AgentRun, trouble: str, refused: list) -> None:
    """How a chat turn ended, for the list of runs and the notifications."""
    if run.stopped:
        activity.update(hub, run.run_id, "stopped")
    elif trouble:
        activity.update(hub, run.run_id, "failed", detail=trouble[:300])
    else:
        wanted = "; ".join(_target(r["input"]) or r["tool"] for r in refused)
        activity.update(hub, run.run_id, "done", **({"detail": f"It needs your OK: {wanted}"[:300], "asks": True} if refused else {}))


def stop(run_id: str) -> bool:
    with _lock:
        run = _runs.get(run_id)
    if not run:
        return False
    if run.proc.poll() is None:
        run.stopped = True
        run.proc.kill()
    return True
