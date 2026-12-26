"""The coding agent that runs on the person's own key. A stand-in plays OpenCode, so no provider is called."""
import json
import os
import stat
import sys
import time
from pathlib import Path

import pytest

from visualizer import agent, ai, keyagent, team
from visualizer.hub import hub

KEY = "gsk-secret-1234567890"

# Plays OpenCode: notes how it was started, then does what the prompt says.
FAKE = '''
import json, os, sys, time
if "BUN_BE_BUN" in os.environ: sys.exit(0)
prompt = sys.stdin.read()
cfg = json.loads(os.environ["OPENCODE_CONFIG_CONTENT"])
key = cfg["provider"]["codeville"]["options"]["apiKey"]
path = key[6:-1] if key.startswith("{file:") else None
seen = open(path).read() if path else None
with open(os.environ["FAKE_LOG"], "a") as f:
    f.write(json.dumps({"args": sys.argv[1:], "cfg": cfg, "key": seen, "keyFile": path, "env": dict(os.environ), "prompt": prompt, "cwd": os.getcwd()}) + "\\n")
sid = "ses_new1"
def ev(type, **part): print(json.dumps({"type": type, "sessionID": sid, "part": part}), flush=True)
if "BADKEY" in prompt:
    print(json.dumps({"type": "error", "sessionID": sid, "error": {"name": "APIError", "data": {"message": "Incorrect API key", "statusCode": 401}}}), flush=True); sys.exit(1)
if "REFUSED" in prompt:  # what OpenCode does: it tries again and again, and only its log says why
    for wait in (0, .1, .1, 20):
        time.sleep(wait)
        why = json.dumps("AI_APICallError: " + prompt.split("REFUSED ")[1].strip() + " (cause: x)")
        print(f'timestamp=2026-01-01T00:00:00Z level=ERROR run=1 message="stream error" session.id={sid} small=false agent=build error.error={why}', file=sys.stderr, flush=True)
if "SLEEP" in prompt:
    ev("text", text="Thinking."); time.sleep(30)
ev("text", text="Working on it.")
if "WRITE" in prompt:
    ev("tool_use", tool="write", state={"status": "completed", "input": {"filePath": "src/new.py"}, "metadata": {"exists": False}})
if "TODO" in prompt:
    for a, b in (("in_progress", "pending"), ("completed", "in_progress")):
        ev("tool_use", tool="todowrite", state={"status": "completed", "input": {"todos": [{"content": "Cart", "status": a, "priority": "high"}, {"content": "Checkout", "status": b, "priority": "low"}]}})
if "TESTS" in prompt:
    print("! permission requested: bash (npm test); auto-rejecting", file=sys.stderr)
    ev("tool_use", tool="bash", state={"status": "error", "input": {"command": "npm test"}, "error": "The user rejected permission to use this specific tool call."})
    sys.exit(0)
ev("text", text="Done.\\nAll good.")
ev("step_finish", tokens={"input": 900, "output": 100, "cache": {"read": 50, "write": 0}})
'''

pytestmark = pytest.mark.skipif(os.name == "nt", reason="uses a shell stand-in")


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "shop"
    (root / "src").mkdir(parents=True)
    (root / "AGENTS.md").write_text("Use tabs.\n")
    return root


@pytest.fixture(autouse=True)
def fake(tmp_path, monkeypatch):
    script = tmp_path / "fake.py"
    script.write_text(FAKE)
    exe = tmp_path / "opencode"
    exe.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{script}" "$@"\n')
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    log = tmp_path / "log.jsonl"
    monkeypatch.setenv("FAKE_LOG", str(log))
    monkeypatch.setenv("OPENCODE_PERMISSION", '{"bash":"allow"}')
    monkeypatch.setattr(keyagent, "opencode_path", lambda: str(exe))
    monkeypatch.setattr(ai, "settings_path", lambda: tmp_path / "ai.json")
    keyagent._sessions.clear()
    keyagent._denied.clear()
    ai.update_settings("groq", api_key=KEY, model="openai/gpt-oss-120b", make_active=True)
    return lambda: [json.loads(line) for line in log.read_text().splitlines()]


def send(auth, project, prompt, **more):
    since = len(hub.recent(2000))
    before = {e["id"] for e in hub.recent(2000)}
    r = auth.post("/api/agent/send", {"path": str(project), "prompt": prompt, "engine": "key:groq", **more}, format="json")
    assert r.status_code == 202, (since, r.content)
    end = time.time() + 10
    while time.time() < end:
        new = [e for e in hub.recent(2000) if e["id"] not in before and e["type"] != "agent.run"]
        if any(e["type"] == "turn.end" for e in new):
            time.sleep(0.05)
            return new
        time.sleep(0.02)
    raise AssertionError("the turn never ended")


def test_a_key_alone_runs_the_coding_agent(auth, project, fake):
    events = send(auth, project, "WRITE it")
    assert events.pop(0)["type"] == "checkpoint"  # before anything can change
    assert [e["type"] for e in events] == ["session.start", "prompt", "tool", "file.change", "turn.end"]
    assert events[0]["agent"] == "Groq" and events[0]["model"] == "openai/gpt-oss-120b"
    assert events[3]["path"] == "src/new.py" and events[3]["op"] == "create"
    assert events[4]["message"] == "Working on it.\n\nDone.\nAll good." and events[4]["usage"]["used"] == 1050
    assert all(e["sessionId"] == "ses_new1" for e in events)
    run = fake()[0]
    assert run["prompt"] == "WRITE it" and "WRITE it" not in run["args"]
    assert run["args"][run["args"].index("--model") + 1] == "codeville/openai/gpt-oss-120b"
    assert run["cfg"]["provider"]["codeville"]["options"]["baseURL"] == "https://api.groq.com/openai/v1"
    assert run["cwd"] == run["env"]["PWD"] == str(project)  # OpenCode works in PWD, whatever its real folder is
    assert run["cfg"]["instructions"] == [(project / "AGENTS.md").as_posix()]


def test_its_to_do_list_reaches_the_chat(auth, project, fake):
    got = [[(t["text"], t["state"]) for t in e["items"]] for e in send(auth, project, "TODO please") if e["type"] == "todo"]
    assert got == [[("Cart", "doing"), ("Checkout", "todo")], [("Cart", "done"), ("Checkout", "doing")]]


def test_the_key_is_not_left_where_a_command_could_read_it(auth, project, fake):
    send(auth, project, "hello")
    run = fake()[0]
    assert run["key"] == KEY and not os.path.exists(run["keyFile"])
    assert KEY not in json.dumps(run["env"]) and KEY not in json.dumps(run["args"])


def test_the_persons_own_opencode_settings_do_not_apply(auth, project, fake):
    send(auth, project, "hello")
    env = fake()[0]["env"]
    assert "OPENCODE_PERMISSION" not in env and env["OPENCODE_DISABLE_PROJECT_CONFIG"] == "1"
    assert env["XDG_DATA_HOME"].startswith(os.environ["CV_HOME"])


def test_it_remembers_the_conversation_until_a_new_one_starts(auth, project, fake):
    first = send(auth, project, "one")
    second = send(auth, project, "two")
    send(auth, project, "three", fresh=True)
    send(auth, project, "four", sessionId="a-claude-code-session")
    assert "session.start" in [e["type"] for e in first] and "session.start" not in [e["type"] for e in second]
    a = [r["args"] for r in fake()]
    assert "--session" not in a[0] and a[1][a[1].index("--session") + 1] == "ses_new1" and "--session" not in a[2]
    assert "a-claude-code-session" not in a[3]


def test_a_refused_command_can_be_allowed_once_word_for_word(auth, project, fake):
    events = send(auth, project, "TESTS")
    assert any(e["type"] == "tool" and e["phase"] == "fail" and e["target"] == "npm test" for e in events)
    assert "needs your OK: `npm test`" in events[-1]["message"] and not events[-1].get("failed")
    send(auth, project, "go on", allowDenied=True)
    send(auth, project, "and more")
    bash = [r["cfg"]["permission"]["bash"] for r in fake()]
    assert bash == [{"*": "ask"}, {"*": "ask", "npm test": "allow"}, {"*": "ask"}]
    r = auth.post("/api/agent/send", {"path": str(project), "prompt": "x", "engine": "key:groq", "allowDenied": True}, format="json")
    assert r.status_code == 400 and "problem" in r.json()


@pytest.mark.parametrize("command", ["rm *", "npm test && rm x", "a; b", "echo $(id)", "cat x | sh", "echo `id`", "a\nb", "ls ?"])
def test_a_command_that_would_allow_more_than_it_says_is_never_allowed(command):
    assert keyagent.allow_rules([{"tool": "bash", "input": {"command": command}}]) == []


def test_only_known_tools_can_be_allowed():
    denied = [{"tool": "webfetch", "input": {}}, {"tool": "codeville_run_check", "input": {}}, {"tool": "external_directory", "input": {}}, {"tool": "edit", "input": {}}]
    assert keyagent.allow_rules(denied) == [("tool", "webfetch"), ("tool", "codeville_run_check")]


def test_a_wrong_key_says_what_to_do(auth, project, fake):
    end = send(auth, project, "BADKEY")[-1]
    assert end["failed"] and "Groq did not accept the API key" in end["message"] and "Paste a new key" in end["message"]


@pytest.mark.parametrize("said, told", [
    ("You exceeded your current \"quota\", please check your plan and billing details.", "Your Groq account has no credit left"),
    ("Cannot connect to API: ECONNREFUSED", "Could not reach Groq"),
])
def test_a_provider_that_cannot_answer_is_told_at_once(auth, project, fake, said, told):
    t = time.time()
    end = send(auth, project, f"REFUSED {said}")[-1]
    assert time.time() - t < 10  # OpenCode would go on for over a minute
    assert end["failed"] and told in end["message"] and said in end["message"] and "timestamp=" not in end["message"]
    assert end["sessionId"] == "ses_new1"


def test_a_short_limit_is_waited_for(monkeypatch):
    lines = []
    turn = keyagent.KeyTurn("key:groq", "m", "hi", "/x", hub, lambda text, stream: lines.append((text, stream)), False)
    log = 'timestamp=1 level=ERROR message="stream error" session.id=ses_1 small=false error.error="AI_APICallError: You exceeded your current quota. Please retry in 20.5s."'
    for _ in range(3):
        turn.line(log, "err")
    assert lines == [("Groq is busy. Trying again…", "tool")] and not turn.hopeless and not turn.failed and not turn.stray


def test_no_credit_and_too_many_requests_are_told_apart():
    from visualizer import ai

    assert "no credit" in ai._http_problem(429, "X", "m", "insufficient_quota")["what"]
    for said in ("", "Rate limit reached for tokens per day (TPD): try again in 7m12s", "Quota exceeded for requests per minute"):
        assert "too many requests" in ai._http_problem(429, "X", "m", said)["what"]
    assert all("Extensions" not in ai._http_problem(c, "X", "m", "")["next"] for c in (401, 402, 404, 429, 500))


def test_stop_ends_it_without_an_error(auth, project, fake):
    r = auth.post("/api/agent/send", {"path": str(project), "prompt": "SLEEP", "engine": "key:groq"}, format="json").json()
    time.sleep(0.6)
    assert auth.post("/api/stop", {"runId": r["runId"]}, format="json").json()["stopped"] is True
    time.sleep(0.4)
    end = [e for e in hub.recent(20) if e["type"] == "turn.end"][-1]
    assert not end.get("failed") and end["message"] == "Thinking."


@pytest.mark.parametrize("path,text", [
    (".opencode/plugin/x.js", "x"), (".opencode/plugins/x.ts", "x"), (".opencode/tool/x.js", "x"),
    ("opencode.json", '{"plugin": ["./x.js"]}'), ("opencode.json", '{"\\u0070lugin": []}'), ("opencode.jsonc", '// hi\n{"plugin": []}'),
    (".opencode/opencode.json", '{"plugin": []}'), ("opencode.json", '{"a": "{file:./more}"}'),
])
def test_a_project_that_brings_plugins_is_refused_before_anything_runs(auth, project, fake, tmp_path, path, text):
    f = project / path
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(text)
    r = auth.post("/api/agent/send", {"path": str(project), "prompt": "hi", "engine": "key:groq"}, format="json")
    assert r.status_code == 400 and r.json()["error"] == "This project brings its own OpenCode plugins"
    assert not (tmp_path / "log.jsonl").exists()
    assert keyagent.unsafe_files(str(project / "src"))  # also from a folder inside it


def test_plain_opencode_settings_are_fine(project):
    (project / "opencode.json").write_text('{"model": "x/y"}')
    assert keyagent.unsafe_files(str(project)) == []


def test_only_keys_and_the_chosen_local_model_are_offered(auth, fake):
    ai.update_settings("openai", api_key="sk-abcdefgh1234")
    assert [e["id"] for e in keyagent.ready_engines()] == ["key:groq", "key:openai"]
    ai.update_settings("ollama", make_active=True)
    assert [e["id"] for e in keyagent.ready_engines()][0] == "key:ollama"


def test_adapters_and_addresses():
    assert keyagent._adapter("anthropic", "https://api.anthropic.com") == ("@ai-sdk/anthropic", "https://api.anthropic.com/v1")
    assert keyagent._adapter("openai", "https://api.openai.com/v1")[0] == "@ai-sdk/openai"
    assert keyagent._adapter("deepseek", "https://api.deepseek.com/v1") == ("@ai-sdk/openai-compatible", "https://api.deepseek.com/v1")


def test_each_team_role_gets_only_its_own_tools(project, fake, monkeypatch, tmp_path):
    monkeypatch.setattr(team, "settings_path", lambda: tmp_path / "team.json")
    text, failed = team._key_stage("key:groq", "architect", "look", str(project), hub, lambda line, s: None, "opus", lambda p: None)
    assert not failed and text.endswith("Done.\nAll good.")
    team._key_stage("key:groq", "developer", "WRITE", str(project), hub, lambda line, s: None, "", lambda p: None)
    team._key_stage("key:groq", "tester", "test", str(project), hub, lambda line, s: None, "", lambda p: None)
    look, dev, tester = (r["cfg"]["permission"] for r in fake())
    assert all(p["*"] == "deny" and "bash" not in p for p in (look, dev, tester))
    assert "edit" not in look and dev["edit"]["*"] == "allow" and dev["edit"]["*.env"] == "deny"
    assert "codeville_run_check" not in dev and tester["codeville_run_check"] == "allow"
    assert fake()[0]["args"][fake()[0]["args"].index("--model") + 1] == "codeville/openai/gpt-oss-120b"  # "opus" is Claude Code's name
    assert [e for e in hub.recent(20) if e["type"] == "file.change"][-1]["team"] == "developer"


def test_the_team_uses_the_key_when_there_is_no_claude_code(fake, monkeypatch, tmp_path):
    monkeypatch.setattr(team, "settings_path", lambda: tmp_path / "team.json")
    monkeypatch.setattr(agent, "claude_path", lambda: None)
    assert team.pick_engine() == "key:groq"
    monkeypatch.setattr(agent, "claude_path", lambda: "/usr/bin/claude")
    assert team.pick_engine() == "claude"
    team.save_settings({"engine": "key:groq"})
    assert team.pick_engine() == "key:groq"
    ai.update_settings("groq", clear_key=True)
    ai.update_settings("ollama", make_active=True)
    assert team.pick_engine() == "claude"


def test_the_agent_never_downloads_packages(tmp_path, monkeypatch):
    """A new settings folder makes OpenCode fetch its plugin package from npm; ours says the package is there."""
    monkeypatch.setattr(keyagent, "config_dir", lambda: str(tmp_path / "home"))
    folder = Path(keyagent._env({}, str(tmp_path))["XDG_CONFIG_HOME"]) / "opencode"
    assert (folder / "node_modules").is_dir()
    assert json.loads((folder / "package-lock.json").read_text())["packages"][""]["dependencies"] == {"@opencode-ai/plugin": "*"}


def test_a_plan_changes_nothing(auth, project, fake):
    first = send(auth, project, "WRITE it", plan=True)
    run = fake()[-1]
    may = run["cfg"]["permission"]
    assert may["*"] == "deny" and may["read"] == "allow" and "edit" not in may and "bash" not in may
    assert may["codeville_recall"] == "allow" and "codeville_save_project_map" not in may
    assert "Plan only" in run["prompt"] and [e["text"] for e in first if e["type"] == "prompt"] == ["WRITE it"]
    assert [e["plan"] for e in first if e["type"] == "checkpoint"] == [True]
    # Building goes on in the same conversation, with the usual rights again.
    send(auth, project, "Build this plan:\n\n1. WRITE it")
    built = fake()[-1]
    assert built["cfg"]["permission"]["edit"]["*"] == "allow" and "Plan only" not in built["prompt"] and "ses_new1" in built["args"]
