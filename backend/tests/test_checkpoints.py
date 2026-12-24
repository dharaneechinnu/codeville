"""Going back to how a project was before an agent worked, without losing anything on the way."""
import json
import os
import subprocess
import time
from pathlib import Path

import pytest

from test_keyagent import fake, project, send  # noqa: F401 - the stand-in for OpenCode
from visualizer import activity, checkpoints
from visualizer.hub import hub

unix = pytest.mark.skipif(os.name == "nt", reason="uses a shell stand-in")
pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def clean(tmp_path, monkeypatch):
    monkeypatch.setattr(checkpoints, "config_dir", lambda: str(tmp_path / "cv"))
    monkeypatch.setitem(checkpoints._pruned, "at", time.time())
    monkeypatch.setattr(activity, "_live", {})


def write(root: Path, files: dict) -> None:
    for p, text in files.items():
        (root / p).parent.mkdir(parents=True, exist_ok=True)
        (root / p).write_bytes(text.encode() if isinstance(text, str) else text)


def read(root: Path) -> dict:
    return {p.relative_to(root).as_posix(): p.read_bytes().decode() for p in sorted(root.rglob("*")) if p.is_file() and ".git/" not in p.as_posix()}


def git(root: Path, *args: str) -> None:
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args], cwd=root, check=True, capture_output=True)


@pytest.fixture(params=["git", "plain"])
def root(tmp_path, request):
    p = tmp_path / "app"
    write(p, {"a.py": "a = 1\n", "src/b.py": "b = 1\n", "gone.txt": "keep me\n"})
    if request.param == "git":
        git(p, "init", "-q")
        git(p, "add", ".")
        git(p, "commit", "-qm", "one")
    return p


def ops(result: dict) -> dict:
    return {f["path"]: f["op"] for f in result["files"]}


def test_there_and_back_and_there_again(root):
    first = read(root)
    c = checkpoints.take(str(root), "Make  it\nblue")
    write(root, {"a.py": "a = 2\n", "new/deep/c.py": "c = 1\n"})
    (root / "gone.txt").unlink()
    second = read(root)
    seen = checkpoints.look(str(root), c["id"])
    assert seen["title"] == "Make it blue" and read(root) == second
    assert ops(seen) == {"a.py": "change", "gone.txt": "bring", "new/deep/c.py": "remove"}
    r = checkpoints.back(str(root), c["id"], None, hub)
    assert read(root) == first and r["left"] == [] and not (root / "new").exists()
    checkpoints.back(str(root), r["undo"], None, hub)
    assert read(root) == second


def test_only_the_files_the_person_chose(root):
    c = checkpoints.take(str(root), "x")
    write(root, {"a.py": "a = 2\n", "src/b.py": "b = 2\n", "mine.txt": "mine"})
    r = checkpoints.back(str(root), c["id"], ["a.py", "../outside.txt"], hub)
    assert [f["path"] for f in r["files"]] == ["a.py"]
    assert read(root)["src/b.py"] == "b = 2\n" and read(root)["mine.txt"] == "mine"


def test_a_change_of_the_same_size_right_away_is_seen(root):
    c = checkpoints.take(str(root), "x")
    write(root, {"a.py": "a = 7\n"})
    os.utime(root / "a.py", ns=(c["ns"], c["files"]["a.py"][2]))
    assert ops(checkpoints.look(str(root), c["id"])) == {"a.py": "change"}
    d = checkpoints.take(str(root), "y")
    assert d["files"]["a.py"][0] != c["files"]["a.py"][0]


def test_nothing_changed(root):
    c = checkpoints.take(str(root), "x")
    os.utime(root / "a.py")  # touched, not changed
    assert checkpoints.look(str(root), c["id"])["files"] == []
    assert checkpoints.back(str(root), c["id"], None, hub) == {"files": [], "left": [], "undo": ""}


def test_git_is_not_used_and_not_changed(tmp_path):
    root = tmp_path / "app"
    write(root, {"a.py": "1", "staged.py": "1"})
    git(root, "init", "-q")
    git(root, "add", "a.py")
    git(root, "commit", "-qm", "one")
    git(root, "add", "staged.py")
    index, head = (root / ".git/index").read_bytes(), (root / ".git/HEAD").read_bytes()
    c = checkpoints.take(str(root), "x")
    write(root, {"a.py": "2"})
    checkpoints.back(str(root), c["id"], None, hub)
    assert ((root / ".git/index").read_bytes(), (root / ".git/HEAD").read_bytes()) == (index, head)


def test_what_git_ignores_and_secrets_are_never_copied_or_removed(tmp_path):
    root = tmp_path / "app"
    write(root, {".gitignore": "data.db\nlogs/\n", "data.db": "customers", "logs/a.log": "1", ".env": "KEY=first", "a.py": "1", "node_modules/x/i.js": "1"})
    git(root, "init", "-q")
    git(root, "add", ".gitignore", "a.py")
    c = checkpoints.take(str(root), "x")
    assert set(c["files"]) == {".gitignore", "a.py"}
    # The agent makes git see them. They were there before, so they are not the agent's to be removed.
    write(root, {".gitignore": "", ".env": "KEY=second", "logs/b.log": "2"})
    git(root, "add", "-f", "node_modules")
    assert ops(checkpoints.look(str(root), c["id"])) == {".gitignore": "change"}
    checkpoints.back(str(root), c["id"], None, hub)
    now = read(root)
    assert now["data.db"] == "customers" and now[".env"] == "KEY=second" and "node_modules/x/i.js" in now and "logs/b.log" in now
    copies = b"".join(checkpoints._copy(checkpoints._home(str(root)), p.parent.name + p.name) for p in (checkpoints._home(str(root)) / "objects").rglob("*") if p.is_file())
    assert b"KEY=" not in copies and b"customers" not in copies


def test_a_file_that_git_starts_to_ignore_is_not_gone(tmp_path):
    root = tmp_path / "app"
    write(root, {"notes.txt": "1"})
    git(root, "init", "-q")
    c = checkpoints.take(str(root), "x")
    write(root, {".gitignore": "notes.txt\n"})
    assert ops(checkpoints.look(str(root), c["id"])) == {".gitignore": "remove"}


def test_git_that_comes_or_goes_removes_nothing(tmp_path):
    root = tmp_path / "app"
    write(root, {"a.py": "1", "bin/tool": "1"})
    c = checkpoints.take(str(root), "x")
    git(root, "init", "-q")
    git(root, "add", "-f", ".")
    assert checkpoints.look(str(root), c["id"])["files"] == []
    d = checkpoints.take(str(root), "y")
    (root / ".git").rename(tmp_path / "away")
    write(root, {"new.py": "1"})
    assert checkpoints.look(str(root), d["id"])["files"] == []


def test_a_big_file_is_noticed_and_never_lost(root, monkeypatch):
    monkeypatch.setattr(checkpoints, "MAX_FILE", 10)
    write(root, {"big.bin": "x" * 50})
    c = checkpoints.take(str(root), "x")
    write(root, {"big.bin": "y" * 60, "a.py": "z" * 40, "new.bin": "n" * 40})
    seen = checkpoints.look(str(root), c["id"])
    assert {f["path"]: f["kept"] for f in seen["files"]} == {"a.py": True, "big.bin": False, "new.bin": False}
    r = checkpoints.back(str(root), c["id"], None, hub)
    assert r["files"] == [] and {x["path"] for x in r["left"]} == {"a.py", "big.bin", "new.bin"}
    assert read(root)["a.py"] == "z" * 40  # it could not be brought back again, so it stays


@unix
def test_it_never_writes_through_a_link(root, tmp_path):
    c = checkpoints.take(str(root), "x")
    outside = tmp_path / "outside"
    write(outside, {"b.py": "not yours"})
    (root / "src/b.py").unlink()
    (root / "src").rmdir()
    (root / "src").symlink_to(outside)
    (root / "a.py").unlink()
    (root / "a.py").symlink_to(outside / "b.py")
    r = checkpoints.back(str(root), c["id"], None, hub)
    assert (outside / "b.py").read_text() == "not yours"
    assert {x["path"] for x in r["left"]} == {"a.py", "src/b.py"}


@unix
def test_the_right_to_run_a_file_comes_back(root):
    (root / "a.py").chmod(0o755)
    c = checkpoints.take(str(root), "x")
    (root / "a.py").unlink()
    checkpoints.back(str(root), c["id"], None, hub)
    assert (root / "a.py").stat().st_mode & 0o777 == 0o755


def test_a_folder_where_a_file_was(root):
    c = checkpoints.take(str(root), "x")
    (root / "gone.txt").unlink()
    write(root, {"gone.txt/inner.py": "1"})
    checkpoints.back(str(root), c["id"], None, hub)
    assert (root / "gone.txt").read_bytes() == b"keep me\n"


def test_not_while_an_agent_works(auth, root):
    c = checkpoints.take(str(root), "x")
    write(root, {"a.py": "2"})
    activity.begin(hub, "r1", "chat", "hello", "Claude Code", str(root / "src"))
    r = auth.post("/api/checkpoints/back", {"path": str(root), "id": c["id"]}, format="json")
    assert r.status_code == 409 and read(root)["a.py"] == "2"
    activity.update(hub, "r1", "stopped")
    r = auth.post("/api/checkpoints/back", {"path": str(root), "id": c["id"]}, format="json")
    assert r.status_code == 200 and read(root)["a.py"] == "a = 1\n"


def test_the_next_agent_is_told_once(root):
    c = checkpoints.take(str(root), "x")
    write(root, {"a.py": "2"})
    checkpoints.back(str(root), c["id"], None, hub)
    assert "a.py" in checkpoints.news(str(root)) and checkpoints.news(str(root)) == ""


def test_the_api(auth, root):
    c = checkpoints.take(str(root), "first")
    checkpoints.take(str(root), "second")
    assert [x["title"] for x in auth.post("/api/checkpoints", {"path": str(root)}, format="json").json()["checkpoints"]] == ["second", "first"]
    assert auth.post("/api/checkpoints/look", {"path": str(root), "id": c["id"]}, format="json").json()["files"] == []
    for bad in ("cpnothere", "../../config", "cp../../x"):
        assert auth.post("/api/checkpoints/look", {"path": str(root), "id": bad}, format="json").status_code == 404


def test_old_ones_go_and_what_is_needed_stays(root, monkeypatch):
    monkeypatch.setattr(checkpoints, "KEEP", 2)
    ids = []
    for n in range(4):
        write(root, {"a.py": f"version {n}"})
        ids.append(checkpoints.take(str(root), str(n))["id"])
        time.sleep(0.02)
    checkpoints.prune()
    assert [x["title"] for x in checkpoints.listing(str(root))] == ["3", "2"]
    checkpoints.back(str(root), ids[2], None, hub)
    assert read(root)["a.py"] == "version 2" and read(root)["src/b.py"] == "b = 1\n"
    home = checkpoints._home(str(root))
    for p in home.glob("cp*.json"):
        os.utime(p, (1, 1))
    checkpoints.prune()
    assert not home.exists()


def test_too_many_files_is_said_and_stops_nobody(root, monkeypatch):
    monkeypatch.setattr(checkpoints, "MAX_FILES", 2)
    assert checkpoints.before(hub, str(root), "x") is None
    assert "more than 2 files" in hub.recent(1)[0]["why"]


def test_a_second_one_copies_only_what_changed(root):
    for p in root.rglob("*.*"):
        os.utime(p, (1_000_000, 1_000_000))
    checkpoints.take(str(root), "x")
    write(root, {"a.py": "2"})
    before = sum(1 for p in (checkpoints._home(str(root)) / "objects").rglob("*") if p.is_file())
    checkpoints.take(str(root), "y")
    assert sum(1 for p in (checkpoints._home(str(root)) / "objects").rglob("*") if p.is_file()) == before + 1


def test_the_apps_own_folder_is_left_alone(tmp_path, monkeypatch):
    root = tmp_path / "app"
    write(root, {"a.py": "1", "cv/ai.json": "key"})
    monkeypatch.setattr(checkpoints, "config_dir", lambda: str(root / "cv"))
    assert set(checkpoints.take(str(root), "x")["files"]) == {"a.py"}
    assert checkpoints.take(str(root / "cv"), "x")["files"] == {}


@unix
def test_every_message_in_the_chat_has_one(auth, fake, project):  # noqa: F811
    root = str(project)
    e = [x for x in send(auth, project, "do  it") if x["type"] == "checkpoint"][-1]
    assert e["title"] == "do it" and checkpoints.look(root, e["checkpoint"])["title"] == "do it"
    # After going back, the same conversation hears of it, and the person does not see that note in their message.
    write(project, {"AGENTS.md": "changed"})
    checkpoints.back(root, e["checkpoint"], None, hub)
    new = send(auth, project, "and now")
    assert [x["text"] for x in new if x["type"] == "prompt"] == ["and now"]
    assert "AGENTS.md" in fake()[-1]["prompt"]
