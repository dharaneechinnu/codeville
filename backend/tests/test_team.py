"""The development team. A stand-in plays each agent, so the Lead's choices, the gates and the limits on what each
agent may change are checked without a real Claude Code."""
import json
import os
import stat
import subprocess
import sys
import time

import pytest

from visualizer import agent, team
from visualizer.hub import hub


def done(note: str = "Done.", **result) -> str:
    return note + "\n" + json.dumps({"status": "done", "needs": [], "severity": "none", **result})


class Script:
    """What each agent does when it is called: a function (root, prompt) -> reply text."""

    def __init__(self, **plays):
        self.plays = plays
        self.calls: list = []

    def __call__(self, role, prompt, root, hub_, emit, model, on_proc):
        self.calls.append(role)
        play = self.plays.get(role, lambda r, p: done(f"{role} did its part."))
        if isinstance(play, list):
            play = play.pop(0) if len(play) > 1 else play[0]
        emit(f"{role} is working", "out")
        return play(root, prompt), False


def lead(*roles, summary="Do it.", tasks=("the task",)):
    return lambda root, prompt: json.dumps({"steps": [{"role": r, "why": f"{r} is needed"} for r in roles], "tasks": list(tasks), "summary": summary})


def keep(prompts, role, reply):
    """An agent that remembers every prompt it was given, then replies."""
    def go(root, p):
        prompts.setdefault(role, []).append(p)
        return reply(root, p) if callable(reply) else reply
    return go


def write(rel, text="x\n"):
    def go(root):
        f = os.path.join(root, rel)
        os.makedirs(os.path.dirname(f), exist_ok=True)
        with open(f, "w") as fh:
            fh.write(text)
    return go


@pytest.fixture(autouse=True)
def clean(tmp_path, monkeypatch):
    team._current["run"] = None
    team._queue.clear()
    monkeypatch.setattr(team, "settings_path", lambda: tmp_path / "team.json")
    yield
    run = team.current()
    if run and run.state not in ("done", "stopped", "failed"):
        team.Team(hub).stop(run.id)


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "shop"
    (root / "src").mkdir(parents=True)
    (root / "src" / "cart.py").write_text("def total(lines):\n    return 0\n")
    (root / "tests").mkdir()
    (root / "tests" / "test_cart.py").write_text("def test_total():\n    assert True\n")
    return root


def play(monkeypatch, script):
    monkeypatch.setattr(team, "run_stage", script)
    return script


def wait(state, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        run = team.current()
        if run and run.state == state:
            return run
        time.sleep(0.02)
    raise AssertionError(f"the run never reached {state}; it is {team.current() and team.current().state}")


def agree(auth, run, roles=None):
    body = {"runId": run.id, "gate": "pick", **({"roles": roles} if roles is not None else {})}
    r = auth.post("/api/team/answer", body, format="json")
    assert r.status_code == 200, r.content
    return r


def start(auth, project, request):
    r = auth.post("/api/team/start", {"path": str(project), "request": request}, format="json")
    assert r.status_code == 202, r.content
    return r.json()


def test_a_small_fix_uses_only_the_developer(auth, project, monkeypatch):
    script = play(monkeypatch, Script(lead=lead("developer"), developer=lambda root, p: (write("src/cart.py", "def total(lines):\n    return 1\n")(root), done("Changed total."))[1]))
    start(auth, project, "Fix the typo in the cart total")
    run = wait("pick")
    assert [p["role"] for p in run.pick] == ["developer"] and run.pick[0]["why"] == "developer is needed"
    agree(auth, run)
    run = wait("done")
    assert script.calls == ["lead", "developer"]
    assert run.changed == ["src/cart.py"] and run.commit is None
    assert (project / run.notes / "01-developer.md").read_text().startswith("# Developer\n\nChanged total.")
    assert (project / ".codeville" / "team" / ".gitignore").read_text() == "*\n"
    assert "Developer: done" in (project / run.notes / "summary.md").read_text()
    events = [e for e in hub.recent(200) if e["type"] == "team.run"]
    assert events and events[-1]["run"]["state"] == "done"


def test_the_lead_sees_the_request_and_each_agent_sees_the_notes_before_it(auth, project, monkeypatch):
    prompts: dict = {}

    def keep(role, reply):
        return lambda root, p: (prompts.__setitem__(role, p), reply)[1]

    play(monkeypatch, Script(lead=lambda r, p: (prompts.__setitem__("lead", p), lead("architect", "developer")(r, p))[1],
                             architect=keep("architect", done("Put it in cart.py.")), developer=keep("developer", done("Did it."))))
    team.save_settings({"approveDesign": False})
    start(auth, project, "Add a discount field")
    agree(auth, wait("pick"))
    wait("done")
    assert "Add a discount field" in prompts["lead"] and "SMALLEST team" in prompts["lead"]
    assert "## Architect\nPut it in cart.py." in prompts["developer"] and "You are the Developer" in prompts["developer"]


def test_sign_in_work_always_gets_security_and_it_cannot_be_removed(auth, project, monkeypatch):
    script = play(monkeypatch, Script(lead=lead("developer")))
    start(auth, project, "Add login with Google")
    run = wait("pick")
    sec = next(p for p in run.pick if p["role"] == "security")
    assert sec["locked"] and "login" in sec["why"]
    agree(auth, run, roles=["developer"])
    run = wait("done")
    assert script.calls == ["lead", "developer", "security"]


def test_security_is_switched_off_but_still_runs_for_payments(auth, project, monkeypatch):
    team.save_settings({"roles": {"security": {"enabled": False}}})
    play(monkeypatch, Script(lead=lead("developer", "security")))
    start(auth, project, "Add Stripe checkout")
    run = wait("pick")
    assert [p["role"] for p in run.pick] == ["developer", "security"] and run.pick[1]["locked"]


def test_security_is_added_when_the_code_turns_out_to_touch_payments(auth, project, monkeypatch):
    script = play(monkeypatch, Script(lead=lead("developer"), developer=lambda root, p: (write("src/payments/charge.py")(root), done())[1]))
    start(auth, project, "Tidy the cart code")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "developer", "security"]
    assert run.stages[1].added == "The Lead added Security after the code was written." and "payments/charge.py" in run.stages[1].why


def test_you_can_add_and_remove_specialists(auth, project, monkeypatch):
    script = play(monkeypatch, Script(lead=lead("ux", "developer")))
    start(auth, project, "Make the cart page nicer")
    agree(auth, wait("pick"), roles=["developer", "tester"])
    run = wait("done")
    assert script.calls == ["lead", "developer", "tester"] and run.pick[1]["why"] == "Added by you"


def test_agents_cannot_change_what_they_may_not(auth, project, monkeypatch):
    def reviewer(root, p):
        write("src/cart.py", "hacked\n")(root)
        return done("Looked.")

    def tester(root, p):
        write("tests/test_new.py", "def test_new():\n    pass\n")(root)
        write("src/cart.py", "changed by the tester\n")(root)
        return done()

    def developer(root, p):
        write("src/discount.py")(root)
        write(".env", "SECRET=1\n")(root)
        return done()

    play(monkeypatch, Script(lead=lead("developer", "tester", "security"), developer=developer, tester=tester, security=reviewer))
    start(auth, project, "Add a discount")
    agree(auth, wait("pick"))
    run = wait("done")
    by = {s.role: s for s in run.stages}
    assert by["developer"].changed == ["src/discount.py"] and by["developer"].putBack == [".env"] and not (project / ".env").exists()
    assert by["tester"].changed == ["tests/test_new.py"] and by["tester"].putBack == ["src/cart.py"]
    assert by["security"].putBack == ["src/cart.py"] and by["security"].changed == []
    assert (project / "src" / "cart.py").read_text() == "def total(lines):\n    return 0\n"
    assert "may not change them" in by["security"].note
    assert sorted(run.changed) == ["src/discount.py", "tests/test_new.py"]


def test_the_design_is_approved_before_any_code_is_written(auth, project, monkeypatch):
    script = play(monkeypatch, Script(lead=lead("architect", "developer")))
    start(auth, project, "Add wish lists")
    agree(auth, wait("pick"))
    run = wait("design")
    assert script.calls == ["lead", "architect"]
    auth.post("/api/team/answer", {"runId": run.id, "gate": "design", "approve": False}, format="json")
    run = wait("stopped")
    assert script.calls == ["lead", "architect"] and run.stages[1].status == "stopped"


def test_explaining_needs_no_design_approval(auth, project, monkeypatch):
    script = play(monkeypatch, Script(lead=lead("architect")))
    start(auth, project, "Explain how the cart works")
    agree(auth, wait("pick"))
    wait("done")
    assert script.calls == ["lead", "architect"]


def test_failing_tests_send_the_developer_back_at_most_twice(auth, project, monkeypatch):
    fail = lambda root, p: done("test_total fails at tests/test_cart.py:2", status="fail")  # noqa: E731
    script = play(monkeypatch, Script(lead=lead("developer", "tester"), tester=fail))
    start(auth, project, "Make totals include quantity")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "developer", "tester", "developer", "tester", "developer", "tester"]
    assert run.stages[3].added == "Fix round 1 of 2" and run.stages[5].added == "Fix round 2 of 2"


def test_failing_tests_first_run_the_tester_then_the_developer(auth, project, monkeypatch):
    prompts = []
    calls = [lambda r, p: done("cart test fails", status="fail"), lambda r, p: done("all pass")]
    script = play(monkeypatch, Script(lead=lead("tester", "developer", "tester"), tester=calls,
                                      developer=lambda r, p: (prompts.append(p), done())[1]))
    start(auth, project, "The cart tests are failing")
    agree(auth, wait("pick"))
    wait("done")
    assert script.calls[:4] == ["lead", "tester", "developer", "tester"]
    assert "The Tester found failures" in prompts[0]


def test_a_specialist_can_ask_the_lead_for_help(auth, project, monkeypatch):
    dev = [lambda r, p: done("Needs a new table.", needs=["architect"]), lambda r, p: done("Done with the table.")]
    script = play(monkeypatch, Script(lead=lead("developer"), developer=dev))
    team.save_settings({"approveDesign": False})
    start(auth, project, "Save carts between visits")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "developer", "architect", "developer"]
    assert run.stages[1].added == "Asked for by the Developer"


def test_an_agent_cannot_pull_in_testing_or_a_release(auth, project, monkeypatch):
    script = play(monkeypatch, Script(lead=lead("developer"), developer=lambda r, p: done("Done.", needs=["tester", "deployment", "security"])))
    start(auth, project, "Change the cart title")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "developer"] and run.commit is None


def test_a_high_security_finding_waits_for_you(auth, project, monkeypatch):
    script = play(monkeypatch, Script(lead=lead("security", "deployment"), security=lambda r, p: done("Secret in config.py:3", severity="high")))
    start(auth, project, "Is the app safe to launch, then prepare a release")
    agree(auth, wait("pick"))
    run = wait("security")
    auth.post("/api/team/answer", {"runId": run.id, "gate": "security", "proceed": False}, format="json")
    wait("stopped")
    assert script.calls == ["lead", "security"]


def test_deployment_commits_only_the_teams_files_and_never_pushes(auth, project, monkeypatch):
    git = lambda *a: subprocess.run(["git", *a], cwd=project, capture_output=True, text=True)  # noqa: E731
    git("init", "-q", "-b", "main")
    git("config", "user.email", "t@example.com")
    git("config", "user.name", "T")
    git("add", "-A")
    git("commit", "-qm", "start")
    (project / "notes.txt").write_text("mine, not the team's\n")
    (project / "staged.txt").write_text("staged by me\n")
    git("add", "staged.txt")

    def developer(r, p):
        write("src/cart.py", "v2\n")(r)
        write("src/scratch.py")(r)
        return done()

    def tidy(r, p):
        os.remove(os.path.join(r, "src", "scratch.py"))  # made by the team, then removed again
        return done()

    tester = lambda r, p: (write("tests/test_more.py", "def test_more():\n    pass\n")(r), done())[1]  # noqa: E731
    play(monkeypatch, Script(lead=lead("developer", "developer", "tester", "deployment"), developer=[developer, tidy], tester=tester,
                             deployment=lambda r, p: (write(".github/workflows/ci.yml", "on: push\n")(r), done("Release notes."))[1]))
    start(auth, project, "Release the new cart")
    agree(auth, wait("pick"))
    run = wait("done")
    assert run.commit and run.commit["files"] == 3, run.commit
    shown = git("show", "--name-only", "--format=%s", "HEAD").stdout.split()
    assert {"src/cart.py", "tests/test_more.py", ".github/workflows/ci.yml"} <= set(shown)
    assert not {"notes.txt", "staged.txt", "src/scratch.py"} & set(shown)
    assert git("status", "--porcelain").stdout.splitlines() == ["A  staged.txt", "?? notes.txt"]
    assert "Push it from Source control" in run.summary


def test_checks_that_could_not_run_are_never_shown_as_passed(auth, project, monkeypatch):
    def tester(root, p):
        hub.push({"type": "run.end", "source": "terminal", "runId": "r1", "kind": "test", "status": "fail", "passed": 0, "failed": 0, "skipped": 0, "ms": 5,
                  "problem": {"what": "The tests did not run", "why": ["No module named pytest"], "file": None, "line": None, "next": "Install it."}})
        return done("All good.")

    play(monkeypatch, Script(lead=lead("tester"), tester=tester))
    start(auth, project, "Check the cart")
    agree(auth, wait("pick"))
    run = wait("done")
    assert run.stages[0].result["didNotRun"] == ["test: No module named pytest"]
    assert "## Checks that could not run" in run.summary and "cannot install packages" in run.summary


def test_tests_that_cannot_run_do_not_send_the_developer_back(auth, project, monkeypatch):
    """A missing package is not failing code. The Developer is not called again, and the run ends as not tested."""
    def tester(root, p):
        hub.push({"type": "run.end", "source": "terminal", "runId": "r2", "kind": "test", "status": "fail", "passed": 0, "failed": 0, "skipped": 0, "ms": 5,
                  "problem": {"what": "The tests did not run", "why": ["No module named pytest"], "file": None, "line": None, "next": "Install it."}})
        return done("Could not run the tests.", status="fail")

    script = play(monkeypatch, Script(lead=lead("developer", "tester"), developer=lambda r, p: (write("src/cart.py", "def total(lines):\n    return 1\n")(r), done())[1], tester=tester))
    start(auth, project, "Make the cart total work")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "developer", "tester"]  # no fix rounds
    assert run.untested and run.public()["untested"] is True
    assert "**Result:** done, not tested" in run.summary


def test_real_test_failures_still_send_the_developer_back(auth, project, monkeypatch):
    calls = [lambda r, p: done("cart test fails", status="fail"), lambda r, p: done("all pass")]
    script = play(monkeypatch, Script(lead=lead("developer", "tester"), tester=calls))
    start(auth, project, "Make the cart total work")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "developer", "tester", "developer", "tester"]
    assert not run.untested and "**Result:** done\n" in run.summary


def test_one_run_at_a_time_and_stop(auth, project, monkeypatch):
    """A request sent while the team works waits in the queue. Stop ends the run and leaves the queue waiting."""
    play(monkeypatch, Script(lead=lead("developer")))
    run = start(auth, project, "One thing")
    wait("pick")
    r = auth.post("/api/team/start", {"path": str(project), "request": "Another thing"}, format="json")
    assert r.status_code == 202 and r.json()["id"] == run["id"]
    assert [q["request"] for q in r.json()["queue"]] == ["Another thing"]
    auth.post("/api/team/stop", {"runId": run["id"]}, format="json")
    wait("stopped")
    body = auth.get("/api/team").json()
    assert body["run"]["state"] == "stopped" and body["run"]["id"] == run["id"]
    assert [q["request"] for q in body["run"]["queue"]] == ["Another thing"]


def test_queued_requests_start_one_after_another(auth, project, monkeypatch):
    script = play(monkeypatch, Script(lead=lead("developer")))
    first = start(auth, project, "First thing")
    wait("pick")
    for n in range(team.MAX_QUEUE):
        assert auth.post("/api/team/start", {"path": str(project), "request": f"Queued {n}"}, format="json").status_code == 202
    full = auth.post("/api/team/start", {"path": str(project), "request": "One too many"}, format="json")
    assert full.status_code == 409 and full.json()["error"] == "The team's queue is full"
    # take one out
    gone = team._queue[1]["id"]
    assert auth.post("/api/team/unqueue", {"id": gone}, format="json").status_code == 200
    assert [q["request"] for q in team._queue] == ["Queued 0", "Queued 2", "Queued 3", "Queued 4"]
    assert auth.post("/api/team/unqueue", {"id": gone}, format="json").status_code == 404
    agree(auth, team.current())
    # the first run ends, and the next request starts by itself
    end = time.time() + 10
    while time.time() < end and (team.current().id == first["id"] or team.current().state != "pick"):
        time.sleep(0.02)
    nxt = team.current()
    assert nxt.id != first["id"] and nxt.request == "Queued 0" and nxt.state == "pick"
    assert [q["request"] for q in team._queue] == ["Queued 2", "Queued 3", "Queued 4"]
    assert script.calls[:3] == ["lead", "developer", "lead"]


def test_a_request_split_into_tasks_is_built_tested_and_reviewed_task_by_task(auth, project, monkeypatch):
    prompts: dict = {}
    script = play(monkeypatch, Script(lead=lead("developer", "tester", "reviewer", tasks=("Cart model", "Cart page", "Checkout button")),
                                      developer=keep(prompts, "developer", done("Built it."))))
    start(auth, project, "Add a shopping cart")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead"] + ["developer", "tester", "reviewer"] * 3
    assert [s.task for s in run.stages] == [0, 0, 0, 1, 1, 1, 2, 2, 2]
    assert [t["status"] for t in run.work] == ["done", "done", "done"]
    assert "Your task now (2 of 3): Cart page" in prompts["developer"][1]
    assert "## Tasks" in run.summary and "2. Cart page (done)" in run.summary


def test_the_reviewer_sends_the_developer_back_for_its_task_only(auth, project, monkeypatch):
    reviews = [lambda r, p: done("Missing the empty cart state.", status="fail"), lambda r, p: done("Good now."), lambda r, p: done("Good.")]
    prompts: dict = {}
    script = play(monkeypatch, Script(lead=lead("developer", "tester", "reviewer", tasks=("Cart page", "Order list")), reviewer=reviews,
                                      developer=keep(prompts, "developer", done("Built it."))))
    start(auth, project, "Add a cart page and an order list")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "developer", "tester", "reviewer", "developer", "tester", "reviewer", "developer", "tester", "reviewer"]
    assert [s.task for s in run.stages] == [0, 0, 0, 0, 0, 0, 1, 1, 1]
    assert "The Code reviewer found problems" in prompts["developer"][1]
    assert [t["status"] for t in run.work] == ["done", "done"]


def test_a_task_still_failing_after_two_fix_rounds_is_marked_failing(auth, project, monkeypatch):
    play(monkeypatch, Script(lead=lead("developer", "tester", tasks=("Cart page", "Checkout")),
                             tester=[lambda r, p: done("fails", status="fail")] * 3 + [lambda r, p: done("all pass")]))
    start(auth, project, "Add a cart page and checkout")
    agree(auth, wait("pick"))
    run = wait("done")
    assert [t["status"] for t in run.work] == ["failing", "done"]
    assert [s.role for s in run.stages if s.task == 0] == ["developer", "tester"] * 3


def test_a_lead_that_picks_nobody_says_what_to_do(auth, project, monkeypatch):
    play(monkeypatch, Script(lead=lambda r, p: "I am not sure."))
    start(auth, project, "Hmm")
    run = wait("failed")
    assert run.problem["what"] == "The Lead did not pick a team"


def test_settings_and_roles(auth):
    body = auth.get("/api/team").json()
    assert [r["id"] for r in body["roles"]] == ["lead", "analyst", "architect", "ux", "developer", "tester", "reviewer", "security", "docs", "deployment"]
    assert body["approveDesign"] is True and body["run"] is None
    r = auth.post("/api/team/settings", {"approveDesign": False, "roles": {"ux": {"enabled": False, "model": "sonnet", "extra": "Use our design system."}, "lead": {"enabled": False}}}, format="json").json()
    ux = next(x for x in r["roles"] if x["id"] == "ux")
    assert r["approveDesign"] is False and ux["enabled"] is False and ux["model"] == "sonnet" and ux["extra"] == "Use our design system."
    assert next(x for x in r["roles"] if x["id"] == "lead")["enabled"] is True


def test_each_agent_is_started_with_its_own_tools(tmp_path, monkeypatch):
    """The real starter, with a stand-in `claude` that reports how it was started."""
    script = tmp_path / "claude.py"
    script.write_text(
        "import json, sys\n"
        "sys.stdin.read()\n"
        "print(json.dumps({'type': 'system', 'subtype': 'init', 'session_id': 'team-session'}))\n"
        "print(json.dumps({'type': 'result', 'result': json.dumps(sys.argv[1:]), 'is_error': False}))\n"
    )
    exe = tmp_path / "claude"
    exe.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{script}" "$@"\n')
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    if os.name == "nt":
        pytest.skip("uses a shell stand-in")
    monkeypatch.setattr(agent, "claude_path", lambda: str(exe))
    with agent._lock:
        agent._sessions[agent._key(str(tmp_path))] = "chat-session"

    def args(role):
        text, failed = team._claude_stage(role, "hi", str(tmp_path), hub, lambda l, s: None, "", lambda p: None)
        assert not failed
        return json.loads(text)

    sec, dev, tester = args("security"), args("developer"), args("tester")
    assert sec[sec.index("--tools") + 1] == "Read,Glob,Grep" and "--permission-mode" not in sec
    assert dev[dev.index("--tools") + 1] == "Read,Glob,Grep,Edit,Write,NotebookEdit" and dev[dev.index("--permission-mode") + 1] == "acceptEdits"
    assert not any("run_check" in a for a in dev) and "mcp__codeville__run_check" in tester[tester.index("--allowedTools") + 1]
    assert not any(w in " ".join(sec + dev + tester) for w in ("Bash", "bypassPermissions", "dangerously"))
    assert agent.session_for(str(tmp_path)) == "chat-session"


# ---------------------------------------------------------------------------------------------- the owner and the brief

def analyst_reply(tasks, questions=()):
    def go(root, p):
        write(team.BRIEF, "# Project brief\n\n## Product\nA shop.\n\n## Decisions\n- older decision\n")(root)
        return "Tasks written.\n" + json.dumps({"status": "done", "needs": [], "questions": list(questions), "severity": "none",
                                                   "tasks": [{"title": t, "criteria": [f"{t} works", f"{t} has a test"]} for t in tasks]})
    return go


def test_the_analyst_writes_the_brief_and_the_tasks_with_criteria(auth, project, monkeypatch):
    prompts: dict = {}
    play(monkeypatch, Script(lead=lead("analyst", "developer", "tester", tasks=("rough",)), analyst=analyst_reply(["Cart model", "Cart page"]),
                             tester=keep(prompts, "tester", done("Tests pass."))))
    start(auth, project, "Build a shopping cart")
    agree(auth, wait("pick"))
    run = wait("done")
    assert [t["title"] for t in run.work] == ["Cart model", "Cart page"]
    assert run.work[1]["criteria"] == ["Cart page works", "Cart page has a test"]
    assert "- Cart page works" in prompts["tester"][1] and "A shop." in prompts["tester"][1]
    assert (project / team.BRIEF).read_text().startswith("# Project brief")
    assert team.BRIEF not in [p for s in run.stages for p in s.putBack]


def test_the_team_stops_to_ask_the_owner_and_keeps_the_answers_in_the_brief(auth, project, monkeypatch):
    prompts: dict = {}
    play(monkeypatch, Script(lead=lead("analyst", "developer"), analyst=analyst_reply(["Cart"], ["Guests or signed-in users only?", "Which currency?"]),
                             developer=keep(prompts, "developer", done("Built it."))))
    start(auth, project, "Build a shopping cart")
    agree(auth, wait("pick"))
    run = wait("questions")
    assert [q["q"] for q in run.questions] == ["Guests or signed-in users only?", "Which currency?"]
    assert run.questions[0]["from"] == "Product analyst"
    r = auth.post("/api/team/answer", {"runId": run.id, "gate": "questions", "answers": ["Guests too", ""]}, format="json")
    assert r.status_code == 200, r.content
    run = wait("done")
    brief = (project / team.BRIEF).read_text()
    assert "- older decision" in brief and "Guests or signed-in users only? → Guests too" in brief
    assert "Which currency? → No answer: the team decides" in brief
    assert "A: Guests too" in prompts["developer"][0] and "Guests too" in prompts["developer"][0].split("The project brief")[1]
    assert "## Your answers" in run.summary


def test_an_agent_that_needs_an_answer_is_called_again_with_it(auth, project, monkeypatch):
    dev = [lambda r, p: done("Stopped: need a decision.", status="fail", questions=["Round prices up or down?"]), lambda r, p: done("Built it.")]
    script = play(monkeypatch, Script(lead=lead("developer"), developer=dev))
    start(auth, project, "Show prices")
    agree(auth, wait("pick"))
    run = wait("questions")
    assert run.questions[0]["from"] == "Developer"
    auth.post("/api/team/answer", {"runId": run.id, "gate": "questions", "answers": ["Up"]}, format="json")
    run = wait("done")
    assert script.calls == ["lead", "developer", "developer"]
    assert run.stages[1].added == "Called again with the owner's answers"


def test_only_the_analyst_and_the_owner_may_change_the_brief(auth, project, monkeypatch):
    (project / ".codeville").mkdir()
    (project / team.BRIEF).write_text("# Project brief\nThe owner's words.\n")
    play(monkeypatch, Script(lead=lead("developer"), developer=lambda r, p: (write(team.BRIEF, "rewritten by the developer")(r), done())[1]))
    start(auth, project, "Change something")
    agree(auth, wait("pick"))
    run = wait("done")
    assert (project / team.BRIEF).read_text() == "# Project brief\nThe owner's words.\n"
    assert team.BRIEF in run.stages[0].putBack
    # the owner edits it through the app
    r = auth.post("/api/team/brief", {"path": str(project), "text": "# Project brief\nNew words.\n"}, format="json")
    assert r.status_code == 200 and r.json()["text"] == "# Project brief\nNew words.\n"
    assert auth.get("/api/team/brief", {"path": str(project)}).json()["text"] == "# Project brief\nNew words.\n"


def test_the_docs_writer_may_only_change_documentation(auth, project, monkeypatch):
    def docs(root, p):
        write("README.md", "# Shop\nHow to run it.\n")(root)
        write("docs/cart.md", "The cart.\n")(root)
        write("src/cart.py", "broken\n")(root)
        write("notes.txt", "scratch\n")(root)
        return done("Docs updated.")

    play(monkeypatch, Script(lead=lead("developer", "docs"), docs=docs))
    start(auth, project, "Document the cart")
    agree(auth, wait("pick"))
    run = wait("done")
    assert (project / "README.md").exists() and (project / "docs" / "cart.md").exists()
    assert (project / "src" / "cart.py").read_text() == "def total(lines):\n    return 0\n"
    assert not (project / "notes.txt").exists()
    assert sorted(run.stages[-1].putBack) == ["notes.txt", "src/cart.py"]


def test_security_docs_and_deployment_always_come_last(auth, project, monkeypatch):
    script = play(monkeypatch, Script(lead=lead("deployment", "docs", "security", "developer", "reviewer")))
    start(auth, project, "Ship the cart")
    agree(auth, wait("pick"))
    wait("done")
    assert script.calls == ["lead", "developer", "reviewer", "security", "docs", "deployment"]
