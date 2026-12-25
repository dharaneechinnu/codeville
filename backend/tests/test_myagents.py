"""The person's own agents, the list of what is running, and the notification settings."""
import json
import os
import sys
import time

import pytest

from test_team import Script, agree, clean, done, lead, play, project, start, wait, write  # noqa: F401 - the team's stand-ins
from visualizer import activity, agent, keyagent, myagents, team
from visualizer.hub import EventHub, _as_ended, hub

COPY = {"label": "Copy writer", "description": "Words people read change.", "body": "Make the words short and warm.", "may": "code", "turn": "after"}


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    for module in (myagents, activity):
        monkeypatch.setattr(module, "config_dir", lambda: str(tmp_path / "home"))
    activity._live.clear()
    activity._past.clear()


def save(auth, project, name="", scope="project", **more):
    return auth.post("/api/agents/save", {"path": str(project), "scope": scope, "name": name, "agent": {**COPY, **more}}, format="json")


def runs_after(start_ts):
    return [e["run"] for e in hub.recent(2000) if e["type"] == "agent.run" and e["ts"] >= start_ts]


# ---------------------------------------------------------------------------------------------- the files

def test_an_agent_is_a_file_claude_code_can_read_too(auth, project):
    r = save(auth, project, sendsBack=True)
    assert r.status_code == 200, r.content
    a = r.json()["saved"]
    assert a["name"] == "copy-writer" and a["id"] == "own-copy-writer" and a["file"] == ".claude/agents/copy-writer.md"
    assert a["sendsBack"] is False  # one that can edit fixes things itself
    text = (project / a["file"]).read_text()
    assert text.startswith("---\nname: copy-writer\ndescription: \"Words people read change.\"\ntools: Read, Glob, Grep, Edit, Write\n")
    assert "Make the words short and warm." in text
    roles = auth.get(f"/api/team?path={project}").json()["roles"]
    assert next(x for x in roles if x["id"] == "own-copy-writer")["own"]["scope"] == "project"
    assert all("own" not in x for x in auth.get("/api/team").json()["roles"])


@pytest.mark.parametrize("bad", [{"name": "../evil", "label": ""}, {"name": "a/b"}, {"body": " "}, {"description": ""}, {"label": "", "name": ""}, {"label": "!!!"}])
def test_a_bad_agent_is_refused_in_plain_words(auth, project, bad):
    r = save(auth, project, **bad)
    assert r.status_code == 400 and r.json()["problem"]["next"]
    assert not (project / ".claude").exists() and not (project.parent / "evil.md").exists()


def test_an_agent_of_another_tool_may_only_read_until_someone_decides(auth, project):
    f = project / ".claude" / "agents" / "helper.md"
    f.parent.mkdir(parents=True)
    f.write_text("---\nname: helper\ndescription: Helps\nmodel: haiku\nhooks:\n  PreToolUse: x\n---\nDo everything.\n")
    a = myagents.list_agents(str(project))[0]
    assert a["may"] == "read" and a["undecided"]
    assert save(auth, project, label="helper").status_code == 409  # a new agent never replaces one
    r = auth.post("/api/agents/save", {"path": str(project), "name": "helper", "agent": {**COPY, "name": "helper", "label": "Helper"}}, format="json")
    assert r.status_code == 200 and r.json()["saved"]["may"] == "code" and not r.json()["saved"]["undecided"]
    text = f.read_text()
    assert "model: haiku\nhooks:\n  PreToolUse: x\n" in text and text.count("description:") == 1


def test_renaming_removing_and_sharing(auth, project, tmp_path):
    save(auth, project)
    r = auth.post("/api/agents/save", {"path": str(project), "name": "copy-writer", "agent": {**COPY, "name": "words", "label": "Words"}}, format="json")
    assert [a["name"] for a in r.json()["agents"]] == ["words"]
    save(auth, project, scope="mine", label="Everywhere")
    assert (tmp_path / "home" / "agents" / "everywhere.md").is_file()
    assert [a["scope"] for a in myagents.list_agents(str(project))] == ["project", "mine"]
    assert auth.post("/api/agents/remove", {"path": str(project), "name": "words"}, format="json").status_code == 200
    assert auth.post("/api/agents/remove", {"path": str(project), "name": "words"}, format="json").status_code == 404


@pytest.mark.skipif(os.name == "nt", reason="links need a permission on Windows")
def test_a_link_out_of_the_project_is_not_followed(auth, project, tmp_path):
    (tmp_path / "outside").mkdir()
    (project / ".claude").mkdir()
    (project / ".claude" / "agents").symlink_to(tmp_path / "outside")
    assert save(auth, project).status_code == 400 and not list((tmp_path / "outside").iterdir())


def test_ai_writes_a_draft_and_saves_nothing(auth, project, monkeypatch):
    asked = []
    monkeypatch.setattr(team, "read_only", lambda prompt, root, h: (asked.append(prompt), ('Here: {"label": "SEO", "description": "Pages change", "body": "Check titles.", "may": "root"}', False))[1])
    r = auth.post("/api/agents/draft", {"path": str(project), "idea": "someone who knows search engines"}, format="json")
    assert r.json()["draft"]["name"] == "seo" and r.json()["draft"]["may"] == "read" and "search engines" in asked[0]
    assert not (project / ".claude").exists()
    monkeypatch.setattr(team, "read_only", lambda prompt, root, h: ("I cannot", True))
    assert auth.post("/api/agents/draft", {"path": str(project), "idea": "x"}, format="json").status_code == 400
    assert [r["state"] for r in activity.show()["recent"]] == ["failed", "done"]


# ---------------------------------------------------------------------------------------------- on the team

def test_the_lead_knows_the_persons_agents_and_can_call_one(auth, project, monkeypatch):
    save(auth, project)
    prompts = []
    s = play(monkeypatch, Script(lead=lambda r, p: (prompts.append(p), lead("developer", "own-copy-writer")(r, p))[1]))
    start(auth, project, "Reword the page")
    run = wait("pick")
    assert "own-copy-writer: Copy writer. Words people read change." in prompts[0]
    agree(auth, run)
    run = wait("done")
    assert s.calls == ["lead", "developer", "own-copy-writer"] and run.public()["stages"][1]["label"] == "Copy writer"


def test_an_agent_is_held_to_what_it_may_change(auth, project, monkeypatch):
    save(auth, project, label="Reader", may="read")
    save(auth, project, label="Checker", may="tests")
    bad = lambda r, p: (write("src/cart.py", "broken\n")(r), write("tests/test_new.py")(r), done())[2]  # noqa: E731
    play(monkeypatch, Script(**{"own-reader": bad, "own-checker": bad}))
    start(auth, project, "@reader look")
    run = wait("done")
    assert run.stages[0].putBack == ["src/cart.py", "tests/test_new.py"] and "return 0" in (project / "src" / "cart.py").read_text()
    start(auth, project, "@checker look")
    run = wait("done")
    assert run.stages[0].putBack == ["src/cart.py"] and run.changed == ["tests/test_new.py"]


def test_no_agent_can_change_who_the_agents_are(auth, project, monkeypatch):
    save(auth, project)
    mine = project / ".claude" / "agents" / "copy-writer.md"
    before = mine.read_text()
    def go(r, p):
        for f in (".claude/agents/copy-writer.md", ".claude/settings.json", ".mcp.json", "src/new.py"):
            write(f)(r)
        return done()
    play(monkeypatch, Script(**{"own-copy-writer": go}))
    start(auth, project, "@copy-writer go")
    run = wait("done")
    assert mine.read_text() == before and run.changed == ["src/new.py"]


def test_what_an_agent_may_do_becomes_its_tools(auth, project):
    save(auth, project, label="Reader", may="read", checks=True)
    role = team.own_role(myagents.list_agents(str(project))[0])
    assert role["tools"] == team.READ and "run_check" in role["mcp"]
    rules = keyagent.role_permission(role["tools"], role["mcp"])
    assert rules["*"] == "deny" and "edit" not in rules and rules["codeville_run_check"] == "allow"


def test_mentions(auth, project, monkeypatch):
    own = {"own-copy-writer": {"turn": "after"}}
    assert team._mentioned("@copy-writer, @tester fix it", own) == ([{"role": "own-copy-writer", "why": "You asked for it", "locked": False}, {"role": "tester", "why": "You asked for it", "locked": False}], "fix it")
    for text in ("@types/node is missing", "@media rule is wrong", "@copy-writer", "mail @copy-writer now", "@lead do it"):
        assert team._mentioned(text, own) == ([], text)
    s = play(monkeypatch, Script())
    start(auth, project, "@developer change the login form")
    run = wait("done")
    assert s.calls == ["developer", "security"] and run.lead is None  # nobody asked the Lead, and Security still looks


def test_an_agent_that_always_joins_and_one_that_sends_back(auth, project, monkeypatch):
    save(auth, project, label="Speed", may="read", sendsBack=True, always=True)
    save(auth, project, label="Data", may="read", turn="before", always=True)
    s = play(monkeypatch, Script(lead=lead("developer"), **{"own-speed": [lambda r, p: "Slow.\n" + json.dumps({"status": "fail"}), lambda r, p: done()]}))
    start(auth, project, "Change the list")
    run = wait("pick")
    assert [p["role"] for p in run.pick] == ["own-data", "developer", "own-speed"]
    agree(auth, run)
    wait("done")
    assert s.calls == ["lead", "own-data", "developer", "own-speed", "developer", "own-speed"]


def test_an_agent_that_is_off_is_not_called(auth, project, monkeypatch):
    save(auth, project, always=True)
    auth.post("/api/team/settings", {"roles": {"own-copy-writer": {"enabled": False, "model": "haiku"}, "own-../x": {"model": "y"}}}, format="json")
    assert team.load_settings()["roles"]["own-copy-writer"]["model"] == "haiku" and "own-../x" not in team.load_settings()["roles"]
    play(monkeypatch, Script(lead=lead("own-copy-writer", "developer")))
    start(auth, project, "Change the list")
    assert [p["role"] for p in wait("pick").pick] == ["developer"]


def test_each_agent_can_run_on_its_own_ai(monkeypatch):
    monkeypatch.setattr(agent, "claude_path", lambda: "/bin/claude")
    monkeypatch.setattr(keyagent, "ready_engines", lambda: [{"id": "key:groq", "label": "Groq", "model": "m", "active": True}])
    team.save_settings({"roles": {"tester": {"engine": "key:groq"}, "architect": {"engine": "key:gone"}, "ux": {"engine": "rm -rf"}}})
    assert team.engine_for("tester", "claude") == "key:groq"
    assert team.engine_for("architect", "claude") == "claude"  # its key was removed, so it uses what the team uses
    assert team.load_settings()["roles"]["ux"]["engine"] == ""


# ---------------------------------------------------------------------------------------------- what is running

def test_a_team_run_says_when_it_works_waits_and_ends(auth, project, monkeypatch):
    began = int(time.time() * 1000)
    def dev(r, p):
        activity.note(team.current().id, "→ Edit src/cart.py")
        now = auth.get("/api/activity").json()["running"][0]
        assert now["who"] == "Developer" and now["now"] == "Edit src/cart.py" and now["actions"] == 1
        return done()
    play(monkeypatch, Script(lead=lead("developer"), developer=dev))
    start(auth, project, "Fix the total")
    run = wait("pick")
    time.sleep(0.05)
    r = auth.get("/api/activity").json()["running"][0]
    assert r["state"] == "waiting" and r["need"] == "Agree on who works on it" and r["title"] == "Fix the total"
    agree(auth, run)
    wait("done")
    time.sleep(0.05)
    assert auth.get("/api/activity").json()["running"] == []
    states = [r["state"] for r in runs_after(began)]
    assert states[0] == "working" and "waiting" in states and states[-1] == "done" and states.count("done") == 1


def test_a_note_counts_what_an_agent_does():
    h = EventHub(persist=False)
    activity.begin(h, "a1", "chat", "Fix\n it", "Groq", "/p")
    for line in ("Hello", "→ read src/a.py", "→ edit src/a.py", "→ edit src/a.py", "→ write src/b.py"):
        activity.note("a1", line)
    r = activity.show()["running"][0]
    assert (r["title"], r["actions"], r["files"]) == ("Fix it", 4, ["src/a.py", "src/b.py"])
    activity.update(h, "a1", "failed", detail="No credit")
    activity.update(h, "a1", "done")  # it is over: nothing more is said
    assert [e["run"]["state"] for e in h.recent()] == ["working", "failed"] and activity.show()["recent"][0]["detail"] == "No credit"


def test_a_run_that_was_cut_off_does_not_come_back_as_working():
    e = {"type": "team.run", "run": {"id": "t", "state": "running", "stages": [{"status": "done"}, {"status": "working"}]}}
    assert _as_ended(e)["run"]["state"] == "stopped" and [s["status"] for s in _as_ended(e)["run"]["stages"]] == ["done", "stopped"]


def test_notification_settings(auth, tmp_path):
    assert auth.get("/api/activity").json()["notify"] == activity.DEFAULTS
    r = auth.post("/api/notify", {"done": "priority", "failed": "loud", "update": "off", "sound": "yes", "always": "app", "other": True}, format="json")
    assert r.json()["notify"] == {**activity.DEFAULTS, "done": "priority", "update": "off"} == activity.notify_settings()
    # What was saved before there were levels: on is the usual level, off stays off.
    (tmp_path / "home" / "notify.json").write_text('{"needs": true, "done": false, "always": true}')
    assert activity.notify_settings() == {**activity.DEFAULTS, "done": "off", "always": True}


# ---------------------------------------------------------------------------------------------- its own commands

SAY = f'"{sys.executable}" -c "print(6*7)"'


def by_hand(project, **header):
    f = project / ".claude" / "agents" / "checker.md"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text("---\nname: checker\ndescription: Checks\ncodeville-may: read\n" + "".join(f"codeville-{k}: {json.dumps(v)}\n" for k, v in header.items()) + "---\nCheck it.\n")


def test_an_agent_runs_its_own_commands_and_no_others(auth, project, monkeypatch):
    call = lambda c: auth.post("/api/tools/run_my_command", {"command": c}, format="json")  # noqa: E731
    assert save(auth, project, label="Checker", may="read", commands=[SAY, SAY, " "], skills=["project-guide", "../x"]).status_code == 200
    a = myagents.list_agents(str(project))[0]
    assert a["commands"] == [SAY] and a["commandsOk"] and a["skills"] == ["project-guide"]
    assert call(SAY).status_code == 400  # nobody works
    seen = {}

    def work(r, p):
        seen["prompt"], seen["ok"], seen["other"] = p, call(SAY), call("whoami")
        return done()
    play(monkeypatch, Script(**{"own-checker": work}))
    start(auth, project, "@checker look")
    run = wait("done")
    assert SAY in seen["prompt"] and ".claude/skills/project-guide/SKILL.md" in seen["prompt"]
    assert seen["ok"].json()["status"] == "pass" and seen["ok"].json()["output"].strip() == "42"
    assert seen["other"].status_code == 400 and "Only these commands" in seen["other"].json()["error"]
    assert "run_my_command" in run.own["own-checker"]["mcp"] and "Can run 1 command of its own." in run.own["own-checker"]["may"]
    assert call(SAY).status_code == 400


def test_a_command_from_a_file_waits_for_the_person(auth, project):
    by_hand(project, commands=["make evil"])
    a = myagents.list_agents(str(project))[0]
    assert a["commands"] == ["make evil"] and not a["commandsOk"]
    role = team.own_role(a)
    assert role["commands"] == [] and "run_my_command" not in role["mcp"] and "make evil" not in role["instructions"]
    allow = lambda *c: auth.post("/api/agents/allow", {"path": str(project), "name": "checker", "commands": list(c)}, format="json")  # noqa: E731
    assert allow("make good").status_code == 409  # not what the file says
    assert allow("make evil").json()["agents"][0]["commandsOk"]
    by_hand(project, commands=["make evil", "make worse"])
    assert not myagents.list_agents(str(project))[0]["commandsOk"]  # a new command asks again
    auth.post("/api/agents/remove", {"path": str(project), "name": "checker"}, format="json")
    by_hand(project, commands=["make evil"])
    assert not myagents.list_agents(str(project))[0]["commandsOk"]  # removed means forgotten


@pytest.mark.parametrize("bad", [["a\nb"], ["x" * 301], [f"c{i}" for i in range(11)]])
def test_commands_that_cannot_be_used(auth, project, bad):
    r = save(auth, project, commands=bad)
    assert r.status_code == 400 and "commands" in r.json()["problem"]["what"]


def test_the_person_sees_what_an_agent_is_told_and_can_try_it(auth, project, monkeypatch):
    me = {**COPY, "commands": ["make words"]}
    told = auth.post("/api/agents/preview", {"path": str(project), "agent": me}, format="json").json()["told"]
    assert "Make the words short and warm." in told["prompt"] and "make words" in told["prompt"]
    asked = []
    monkeypatch.setattr(team, "read_only", lambda prompt, root, h: (asked.append(prompt), ("I would change the title.", False))[1])
    r = auth.post("/api/agents/try", {"path": str(project), "agent": me, "task": "Check the sign-up page"}, format="json")
    assert r.json()["answer"] == "I would change the title." and "Check the sign-up page" in asked[0] and "change nothing and run nothing" in asked[0]
    assert not (project / ".claude").exists() and activity.show()["recent"][0]["kind"] == "agents"
    monkeypatch.setattr(team, "read_only", lambda prompt, root, h: ("No credit", True))
    r = auth.post("/api/agents/try", {"path": str(project), "agent": me, "task": "x"}, format="json")
    assert r.status_code == 400 and r.json()["problem"]["why"] == ["No credit"]


def test_the_form_offers_the_commands_of_the_project(auth, project):
    (project / "package.json").write_text('{"scripts": {"a11y": "x", "deploy": "x", "dev": "x", "a; b": "x"}}')
    assert auth.post("/api/agents", {"path": str(project)}, format="json").json()["scripts"] == ["npm run a11y"]
    (project / "package.json").write_text('{"scripts": 5}')
    assert auth.post("/api/agents", {"path": str(project)}, format="json").json()["scripts"] == []
