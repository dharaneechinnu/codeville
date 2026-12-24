"""Project skills, feature flags with their admin portal, and the team's self-correction."""
import json
import os
import subprocess
import sys
import time

import pytest

from visualizer import features, skills, team
from visualizer.hub import hub
from visualizer.parsers import parse_command_output

from test_team import Script, agree, done, lead, play, start, wait, write


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "shop"
    (root / "src").mkdir(parents=True)
    (root / "src" / "cart.py").write_text("def total(lines):\n    return 0\n")
    (root / "tests").mkdir()
    (root / "tests" / "test_cart.py").write_text("def test_total():\n    assert True\n")
    (root / "README.md").write_text("# Shop\n\nA small shop with a cart.\n")
    (root / "package.json").write_text(json.dumps({"scripts": {"lint": "eslint ."}, "dependencies": {"react": "18"}}))
    return root


@pytest.fixture
def team_home(tmp_path, monkeypatch):
    team._current["run"] = None
    monkeypatch.setattr(team, "settings_path", lambda: tmp_path / "team.json")
    monkeypatch.setattr(team, "pick_engine", lambda: "claude")
    yield
    run = team.current()
    if run and run.state not in ("done", "stopped", "failed"):
        team.Team(hub).stop(run.id)


# ---------------------------------------------------------------- skills

def test_skills_are_built_from_facts(auth, project):
    r = auth.post("/api/skills/build", {"path": str(project)}, format="json").json()
    assert r["written"] == ["project-guide", "check-your-work", "write-tests"]
    by = {s["name"]: s for s in r["skills"]}
    assert "npm run lint" in by["check-your-work"]["body"] and "pytest" in by["check-your-work"]["body"]
    assert "React" in by["project-guide"]["body"] and "tests/test_cart.py" in by["write-tests"]["body"]
    text = (project / ".claude/skills/project-guide/SKILL.md").read_text()
    assert text.startswith("---\nname: project-guide\ndescription: ")


def test_a_skill_a_person_edited_is_never_written_over(project):
    skills.build(str(project))
    f = project / ".claude/skills/check-your-work/SKILL.md"
    f.write_text(f.read_text() + "\nAlways run make.\n")
    (project / ".claude/skills/write-tests/SKILL.md").write_text("mine\n")
    again = skills.build(str(project))
    assert again["written"] == ["project-guide"] and set(again["kept"]) == {"check-your-work", "write-tests"}
    assert "Always run make." in f.read_text()
    assert {s["name"]: s["edited"] for s in skills.list_skills(str(project))}["check-your-work"] is True


def test_what_the_agent_wrote_is_checked_before_it_is_saved(project):
    body = "1. Copy src/cart.py and follow it closely, step by step."
    written, kept = skills.save_written(str(project), {"skills": [
        {"name": "add-a-thing", "description": 'Use when: "adding"\nallowed-tools: Bash', "body": body},
        {"name": "../../evil", "description": "x", "body": body}, {"name": "Bad Name", "description": "x", "body": body},
        {"name": "empty", "description": "x", "body": ""}, "junk", {"name": "lessons-learned", "description": "x", "body": body}]})
    assert written == ["add-a-thing"] and kept == []
    text = (project / ".claude/skills/add-a-thing/SKILL.md").read_text()
    assert "\nallowed-tools" not in text  # a description cannot add a header line of its own
    assert skills.list_skills(str(project))[0]["description"] == 'Use when: "adding" allowed-tools: Bash'


def test_an_agent_writes_skills_without_changing_the_project(auth, project, monkeypatch):
    reply = json.dumps({"skills": [{"name": "add-a-page", "description": "Use for pages.", "body": "Follow src/cart.py. " * 5}]})
    monkeypatch.setattr(team, "read_only", lambda prompt, root, hub_: (reply, False))
    assert auth.post("/api/skills/write", {"path": str(project)}, format="json").json()["writing"]["problem"] is None
    for _ in range(100):
        w = auth.post("/api/skills", {"path": str(project)}, format="json").json()["writing"]
        if not w["working"]:
            break
        time.sleep(0.02)
    assert w["written"] == ["add-a-page"]
    monkeypatch.setattr(team, "read_only", lambda prompt, root, hub_: ("Not signed in", True))
    auth.post("/api/skills/write", {"path": str(project)}, format="json")
    time.sleep(0.2)
    assert auth.post("/api/skills", {"path": str(project)}, format="json").json()["writing"]["problem"]["why"] == ["Not signed in"]


def test_remove_stays_inside_the_skills_folder(auth, project):
    skills.build(str(project))
    for name in ("..", "../..", "a/b", "nope"):
        assert auth.post("/api/skills/remove", {"path": str(project), "name": name}, format="json").status_code in (400, 404)
    assert (project / "src/cart.py").exists()
    r = auth.post("/api/skills/remove", {"path": str(project), "name": "write-tests"}, format="json").json()
    assert "write-tests" not in [s["name"] for s in r["skills"]]


@pytest.mark.skipif(os.name == "nt", reason="links need rights on Windows")
def test_a_skills_folder_that_leads_out_of_the_project_is_refused(auth, project, tmp_path):
    (tmp_path / "outside").mkdir()
    (project / ".claude").symlink_to(tmp_path / "outside")
    r = auth.post("/api/skills/build", {"path": str(project)}, format="json")
    assert r.status_code == 400 and list((tmp_path / "outside").iterdir()) == []


def test_skills_from_a_repository(auth, project, tmp_path, monkeypatch):
    repo = tmp_path / "pack"
    for name in ("good-one", "linked"):
        (repo / "skills" / name).mkdir(parents=True)
        (repo / "skills" / name / "SKILL.md").write_text(f"---\nname: {name}\ndescription: About {name}\n---\nDo it.\n")
    (repo / "skills/good-one/ref.md").write_text("more\n")
    if os.name != "nt":
        (repo / "skills/linked/secret").symlink_to("/etc/passwd")
    monkeypatch.setattr(skills, "_clone", lambda url, into: repo)
    r = auth.post("/api/skills/from", {"path": str(project), "url": "a/b"}, format="json").json()
    assert {o["name"]: o["files"] for o in r["offered"]}["good-one"] == 1 and r["skills"] == []
    r = auth.post("/api/skills/from", {"path": str(project), "url": "a/b", "names": ["good-one"]}, format="json").json()
    assert r["added"] == ["good-one"] and (project / ".claude/skills/good-one/ref.md").exists()
    assert r["skills"][0]["madeBy"] == "you"
    if os.name != "nt":
        assert auth.post("/api/skills/from", {"path": str(project), "url": "a/b", "names": ["linked"]}, format="json").status_code == 400
        assert not (project / ".claude/skills/linked").exists()


@pytest.mark.parametrize("url", ["file:///etc", "/etc", "--upload-pack=x", "ext::sh -c x", "http://x.com/a", "https://user:pw@x.com/a"])
def test_only_https_repositories_are_copied(url, tmp_path):
    with pytest.raises(skills.SkillProblem) as e:
        skills._clone(url, str(tmp_path))
    assert e.value.problem["what"] == "That address is not a repository link"


# ---------------------------------------------------------------- the team corrects itself

def checks(monkeypatch, *rounds):
    """Each run of the project's checks takes the next list of (kind, status, what)."""
    asked, left = [], list(rounds)

    def run(root, hub_, kinds, stopped):
        asked.append(kinds)
        return [{"kind": k, "command": f"run {k}", "cwd": "", "status": st, "what": what} for k, st, what in (left.pop(0) if left else [])]

    monkeypatch.setattr(team, "run_project_checks", run)
    return asked


def coder(prompts=None):
    n = [0]

    def go(root, p):
        n[0] += 1
        if prompts is not None:
            prompts.append(p)
        write("src/cart.py", f"v{n[0]}\n")(root)
        return done()
    return go


def test_a_broken_check_sends_the_developer_back_and_becomes_a_lesson(auth, project, monkeypatch, team_home):
    prompts: list = []
    asked = checks(monkeypatch, [("typecheck", "pass", "")], [("typecheck", "fail", "TS2322 in src/cart.ts:4")], [("typecheck", "pass", "")])
    script = play(monkeypatch, Script(lead=lead("developer"), developer=coder(prompts)))
    start(auth, project, "Change the cart title")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "developer", "developer"] and run.stages[1].added == "Fix round 1 of 2"
    assert "TS2322 in src/cart.ts:4" in prompts[1] and "weaken a test" in prompts[1]
    assert asked == [["typecheck", "lint", "test"]] * 3
    assert run.unfixed == [] and run.learned == ["typecheck: TS2322 in src/cart.ts:4"]
    assert "TS2322" in (project / ".claude/skills/lessons-learned/SKILL.md").read_text()
    assert "Before you start" not in prompts[0] and "check-your-work" in prompts[0]  # the first run already knew the project's skills


def test_what_was_already_broken_does_not_send_anyone_back(auth, project, monkeypatch, team_home):
    checks(monkeypatch, [("lint", "fail", "old mess"), ("test", "blocked", "no pytest")], [("lint", "fail", "old mess"), ("test", "blocked", "no pytest")])
    script = play(monkeypatch, Script(lead=lead("developer"), developer=coder()))
    start(auth, project, "Change the cart title")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "developer"] and run.unfixed == [] and run.learned == []


def test_a_check_that_stops_starting_counts_as_broken(auth, project, monkeypatch, team_home):
    checks(monkeypatch, [("test", "pass", "")], [("test", "blocked", "SyntaxError in cart.py")], [("test", "pass", "")])
    script = play(monkeypatch, Script(lead=lead("developer"), developer=coder()))
    start(auth, project, "Change the cart title")
    agree(auth, wait("pick"))
    assert wait("done").learned == ["test: SyntaxError in cart.py"] and script.calls == ["lead", "developer", "developer"]


def test_what_cannot_be_fixed_is_said_and_not_committed(auth, project, monkeypatch, team_home):
    team.save_settings({"fixRounds": 1})
    checks(monkeypatch, [("lint", "pass", "")], *[[("lint", "fail", "no-undef")]] * 5)
    script = play(monkeypatch, Script(lead=lead("developer", "deployment"), developer=coder()))
    start(auth, project, "Change the cart title")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "developer", "developer", "deployment"]
    assert run.unfixed == ["lint: no-undef"] and "hash" not in run.commit and run.learned == []
    assert "done, with failing checks" in run.summary and "## Still failing" in run.summary


def test_the_tests_are_left_to_the_tester_and_checks_can_be_switched_off(auth, project, monkeypatch, team_home):
    asked = checks(monkeypatch)
    play(monkeypatch, Script(lead=lead("developer", "tester"), developer=coder()))
    start(auth, project, "Change the cart title")
    agree(auth, wait("pick"))
    wait("done")
    assert asked == [["typecheck", "lint", "test"], ["typecheck", "lint"]]
    asked.clear()
    team.save_settings({"autoCheck": False})
    start(auth, project, "Change it again")
    agree(auth, wait("pick"))
    wait("done")
    assert asked == []


def test_a_code_reviewer_can_send_the_developer_back(auth, project, monkeypatch, team_home):
    checks(monkeypatch)
    prompts: list = []
    script = play(monkeypatch, Script(lead=lead("product", "developer", "reviewer"), developer=coder(prompts),
                                      reviewer=[lambda r, p: done("Must fix: empty cart.", status="fail"), lambda r, p: done("Good.")]))
    start(auth, project, "Change the cart title")
    agree(auth, wait("pick"))
    wait("done")
    assert script.calls == ["lead", "product", "developer", "reviewer", "developer", "reviewer"]
    assert "The Code reviewer found problems" in prompts[1] and "Must fix: empty cart." in prompts[1]


def test_the_projects_real_checks_are_run(project, monkeypatch):
    monkeypatch.delenv("DJANGO_SETTINGS_MODULE", raising=False)  # as serve.py does before it serves
    cmd = f'"{sys.executable}" -m pytest -q -p no:cacheprovider'
    monkeypatch.setattr(team, "find_commands", lambda root: [{"id": "t", "kind": "test", "label": "t", "command": cmd, "cwd": ""}])
    assert team.run_project_checks(str(project), hub, ["test"], lambda: False)[0]["status"] == "pass"
    (project / "tests/test_cart.py").write_text("def test_total():\n    assert 1 == 2\n")
    bad = team.run_project_checks(str(project), hub, ["test"], lambda: False)[0]
    assert bad["status"] == "fail" and "(tests/test_cart.py:2)" in bad["what"] and "assert 1 == 2" in bad["what"]
    assert team.run_project_checks(str(project), hub, ["test"], lambda: True) == []


@pytest.mark.parametrize("printed", ["tests/test_cart.py", "tests\\test_cart.py"])
def test_a_quiet_pytest_failure_keeps_its_line_on_every_system(printed):
    # On Windows pytest prints the path with backslashes above, and with slashes in the summary.
    out = f"F\n    assert 1 == 2\nE   assert 1 == 2\n\n{printed}:2: AssertionError\nFAILED tests/test_cart.py::test_total - assert 1 == 2\n1 failed, 3 passed in 0.02s\n"
    r = parse_command_output("python -m pytest -q", out, 1)
    assert (r.failed, r.passed) == (1, 3) and (r.problem["file"], r.problem["line"]) == ("tests/test_cart.py", 2)


# ---------------------------------------------------------------- feature flags

@pytest.fixture
def flags():
    yield
    features._file().unlink(missing_ok=True)


def test_every_feature_starts_off(auth, flags):
    assert auth.get("/api/features").json() == {"features": {"visualizer": False, "testVisualizer": False}}


def test_only_the_admin_key_switches_a_feature(client, auth, token, flags):
    assert auth.get("/api/admin/features").status_code == 401  # the normal token is not enough
    assert auth.post("/api/admin/features", {"id": "visualizer", "on": True}, format="json").status_code == 401
    client.credentials(HTTP_X_CV_ADMIN=token)
    assert client.get("/api/admin/features").status_code == 401
    client.credentials(HTTP_X_CV_ADMIN=features.admin_key())
    assert client.get("/api/features").status_code == 401  # and the admin key is not the normal token
    r = client.post("/api/admin/features", {"id": "visualizer", "on": True}, format="json")
    assert r.status_code == 200 and {f["id"]: f["on"] for f in r.json()["features"]} == {"visualizer": True, "testVisualizer": False}
    assert hub.recent(1)[0]["features"] == {"visualizer": True, "testVisualizer": False}
    for bad in ({"id": "nope", "on": True}, {"id": "visualizer", "on": "yes"}, {}):
        assert client.post("/api/admin/features", bad, format="json").status_code == 400


def test_a_broken_flags_file_means_off(flags):
    for text in ("{", "[]", '{"flags": {"visualizer": "true"}}', '{"flags": 1}'):
        features._file().write_text(text)
        assert features.flags() == {"visualizer": False, "testVisualizer": False}
        assert len(features.describe()) == 2


def test_the_admin_page_holds_no_secret_and_a_new_key_ends_the_old_one(client):
    old = features.admin_key()
    r = client.get("/admin")
    assert r.status_code == 200 and old not in r.content.decode() and r["X-Frame-Options"] == "DENY"
    if os.name != "nt":
        assert oct(features._admin_file().stat().st_mode & 0o777) == "0o600"
    new = features.admin_key(new=True)
    client.credentials(HTTP_X_CV_ADMIN=old)
    assert client.get("/api/admin/features").status_code == 401
    client.credentials(HTTP_X_CV_ADMIN=new)
    assert client.get("/api/admin/features").status_code == 200


def test_the_admin_command_prints_the_address_and_key():
    r = subprocess.run([sys.executable, "serve.py", "admin"], capture_output=True, text=True, cwd=os.path.dirname(os.path.dirname(__file__)))
    assert "/admin" in r.stdout and features.admin_key() in r.stdout


def test_a_folder_made_while_it_is_looked_up_is_still_inside():
    """Windows then answers with a marked path. Asking for the skills while an agent wrote them failed because of it."""
    from pathlib import PureWindowsPath

    from visualizer import exe

    class Made(PureWindowsPath):
        def resolve(self):
            return PureWindowsPath("\\\\?\\" + str(self)) if self.name == "skills" else self

    base = Made("C:/work/shop")
    assert exe.inside(Made("C:/work/shop/.claude/skills"), base)
    assert not exe.inside(Made("C:/work/other/skills"), base)
    assert exe._unmarked("\\\\?\\UNC\\server\\share\\x") == "\\\\server\\share\\x"
