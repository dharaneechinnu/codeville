"""The Explorer, search and replace, git beyond commit and push, suggestions, and terminals."""
import os
import re
import subprocess
import sys
import time

import pytest

from visualizer import ai, checkpoints, files, gitops, term
from visualizer.hub import hub


def git(cwd, *args):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True)


@pytest.fixture
def repo(tmp_path):
    root = tmp_path / "shop"
    (root / "src").mkdir(parents=True)
    git(root, "init", "-b", "main")
    git(root, "config", "user.name", "Tester")
    git(root, "config", "user.email", "tester@example.com")
    git(root, "config", "core.autocrlf", "false")
    (root / "src" / "cart.ts").write_bytes(b"export const total = 1;\nexport const Total = total + 1;\n")
    (root / "src" / "windows.ts").write_bytes(b"const total = 2;\r\nlast total")
    (root / "README.md").write_bytes(b"The total.\n")
    (root / ".gitignore").write_bytes(b"dist/\n.env\n")
    (root / "dist").mkdir()
    (root / "dist" / "out.js").write_bytes(b"total")
    git(root, "add", "-A")
    git(root, "commit", "-m", "start")
    return root


@pytest.fixture
def ask(auth, repo):
    def go(path, status=200, **body):
        r = auth.post(path, {"path": str(repo), **body}, format="json")
        assert r.status_code == status, r.content
        return r.json()

    return go


def names(listing):
    return [(e["name"], e["folder"], e["ignored"]) for e in listing["entries"]]


def test_a_folder_lists_folders_first_and_says_what_git_ignores(ask):
    assert names(ask("/api/files/list")) == [("dist", True, True), ("src", True, False), (".gitignore", False, False), ("README.md", False, False)]
    assert [e["path"] for e in ask("/api/files/list", folder="src")["entries"]] == ["src/cart.ts", "src/windows.ts"]
    assert ask("/api/files/all")["files"] == [".gitignore", "README.md", "src/cart.ts", "src/windows.ts"]


@pytest.mark.parametrize("bad", ["../x.txt", "src/../../x.txt", "/", ".git/config", ".GIT/hooks/post-commit", "a\0b"])
def test_nothing_outside_the_project_or_in_gits_folder_is_touched(ask, repo, bad):
    before = (repo / ".git" / "config").read_bytes()
    for path, more in (("make", {}), ("rename", {"to": "new.txt"}), ("delete", {})):
        ask(f"/api/files/{path}", 400, file=bad, **more)
    ask("/api/files/rename", 400, file="README.md", to=bad)
    assert not (repo.parent / "x.txt").exists() and (repo / ".git" / "config").read_bytes() == before and (repo / "README.md").exists()


@pytest.mark.skipif(os.name == "nt", reason="links need more rights on Windows")
def test_a_link_out_of_the_project_is_not_followed(ask, repo, tmp_path):
    out = tmp_path / "private"
    out.mkdir()
    (out / "keep.txt").write_text("mine total")
    (repo / "way").symlink_to(out)
    ask("/api/files/make", 400, file="way/new.txt")
    ask("/api/files/list", 400, folder="way")
    ask("/api/files/delete", file="way")  # the link goes, what it points to stays
    assert not (repo / "way").is_symlink() and (out / "keep.txt").read_text() == "mine total"


def test_make_rename_delete_and_undo(ask, repo):
    ask("/api/files/make", file="src/new/deep.ts")
    ask("/api/files/make", file="docs", folder=True)
    ask("/api/files/make", 409, file="README.md")
    assert (repo / "src/new/deep.ts").read_bytes() == b"" and (repo / "docs").is_dir()
    ask("/api/files/rename", 409, file="src/new/deep.ts", to="README.md")
    ask("/api/files/rename", 400, file="src", to="src/new/src")
    ask("/api/files/rename", file="src/new/deep.ts", to="docs/Deep.ts")
    ask("/api/files/rename", file="docs/Deep.ts", to="docs/deep.ts")
    assert [p.name for p in (repo / "docs").iterdir()] == ["deep.ts"]
    gone = ask("/api/files/delete", file="src")
    assert gone["folder"] and not (repo / "src").exists()
    (repo / "src").mkdir()
    ask("/api/files/undo", 409, file=gone["undo"])
    (repo / "src").rmdir()
    assert ask("/api/files/undo", file=gone["undo"]) == {"file": "src"}
    assert (repo / "src/cart.ts").read_bytes().startswith(b"export") and not (files._bin() / gone["undo"]).exists()
    ask("/api/files/undo", 404, file=gone["undo"])
    ask("/api/files/undo", 404, file="../config")


def test_the_bin_belongs_to_one_project_and_is_emptied_after_a_while(ask, repo, tmp_path):
    bid = ask("/api/files/delete", file="README.md")["undo"]
    (tmp_path / "other").mkdir()
    with pytest.raises(files.FileProblem, match="another project"):
        files.undo(str(tmp_path / "other"), bid)
    old = time.time() - 31 * 86400
    os.utime(files._bin() / bid, (old, old))
    files.prune()
    ask("/api/files/undo", 404, file=bid)


def found(r):
    return {f["path"]: [(m["line"], m["col"], m["hit"]) for m in f["matches"]] for f in r["files"]}


def test_search(ask):
    assert found(ask("/api/search", query="total")) == {
        "README.md": [(1, 5, "total")], "src/cart.ts": [(1, 14, "total"), (2, 14, "Total"), (2, 22, "total")], "src/windows.ts": [(1, 7, "total"), (2, 6, "total")]}
    assert found(ask("/api/search", query="Total", case=True)) == {"src/cart.ts": [(2, 14, "Total")]}
    assert ask("/api/search", query="tot", word=True)["total"] == 0
    assert found(ask("/api/search", query=r"tot\w+ = \d", regex=True, include="src/**/*.ts", exclude="windows.ts")) == {"src/cart.ts": [(1, 14, "total = 1")]}
    assert ask("/api/search", query="total", include="src")["total"] == 5 and ask("/api/search", query=".", include="*.md")["total"] == 1
    assert "not complete" in ask("/api/search", 400, query="(", regex=True)["error"]
    hit = ask("/api/search", query="Total", case=True)["files"][0]["matches"][0]
    assert (hit["before"], hit["after"]) == ("export const ", " = total + 1;")


def test_a_pattern_without_end_does_not_stop_the_server(ask, repo, monkeypatch):
    (repo / "long.txt").write_text("a" * 60 + "!\n")
    real = subprocess.run
    monkeypatch.setattr(files.subprocess, "run", lambda *a, **k: real(*a, **{**k, "timeout": 2 if k.get("timeout") == 20 else k.get("timeout")}))
    assert "too long" in ask("/api/search", 504, query="(a+)+$", regex=True)["error"]


def test_replace_keeps_line_ends_and_can_be_undone(ask, repo):
    was = {p: (repo / p).read_bytes() for p in ("src/cart.ts", "src/windows.ts", "README.md")}
    r = ask("/api/search/replace", query=r"const (\w+)", replace="let $1 /*$&$$*/", regex=True, files=["src/cart.ts", "src/windows.ts", "dist/out.js"])
    assert sorted(r["files"]) == ["src/cart.ts", "src/windows.ts"] and r["total"] == 3 and r["left"] == 0
    assert (repo / "src/windows.ts").read_bytes() == b"let total /*const total$*/ = 2;\r\nlast total"
    ask("/api/checkpoints/back", id=r["undo"])
    assert {p: (repo / p).read_bytes() for p in was} == was and (repo / "dist/out.js").read_bytes() == b"total"
    # Without the pattern button, $1 and \ are just text.
    ask("/api/search/replace", query="The total.", replace=r"\1 $1")
    assert (repo / "README.md").read_bytes() == b"\\1 $1\n"
    assert ask("/api/search/replace", query="nowhere", replace="x") == {"files": [], "total": 0, "undo": "", "left": 0}


def test_replace_leaves_what_no_checkpoint_holds(ask, repo):
    (repo / ".gitignore").write_bytes(b"dist/\n")
    (repo / ".env").write_bytes(b"KEY=total\n")
    (repo / "old.txt").write_bytes("total caf\u00e9".encode("latin-1"))
    r = ask("/api/search/replace", query="total", replace="sum")
    assert (repo / ".env").read_bytes() == b"KEY=total\n" and r["left"] == 1
    assert (repo / "old.txt").read_bytes() == b"total caf\xe9"


def test_a_file_in_an_old_encoding_opens_and_is_not_damaged(ask, repo):
    (repo / "old.txt").write_bytes(b"caf\xe9\n")
    body = ask("/api/file", file="old.txt")
    assert body["readonly"] is True and ask("/api/file", file="README.md")["readonly"] is False
    assert "cannot be saved" in ask("/api/file/write", 400, file="old.txt", base=body["text"], content="new")["error"]
    assert (repo / "old.txt").read_bytes() == b"caf\xe9\n"


def test_what_the_person_does_is_not_shown_as_an_agents_work(ask):
    ask("/api/file/write", file="README.md", base="The total.\n", content="Mine\n", mine=True)
    ask("/api/files/make", file="a.txt")
    last = [e for e in hub.recent(5) if e["type"] == "file.change"][-2:]
    assert [(e["path"], e["op"], e["quiet"]) for e in last] == [("README.md", "edit", True), ("a.txt", "create", True)]


# ---------- git ----------

def test_the_two_sides_of_a_change(ask, repo):
    (repo / "README.md").write_bytes(b"staged\n")
    git(repo, "add", "README.md")
    (repo / "README.md").write_bytes(b"later\n")
    (repo / "new.txt").write_bytes(b"new\n")
    assert ask("/api/git/versions", file="README.md", staged=True) == {"was": "The total.\n", "now": "staged\n"}
    assert ask("/api/git/versions", file="README.md") == {"was": "staged\n", "now": None}
    assert ask("/api/git/versions", file="new.txt") == {"was": "", "now": None}
    ask("/api/git/versions", 400, file="../x")


def test_branches(ask, repo):
    assert ask("/api/git/switch", name="feature/login", create=True) == {"branch": "feature/login"}
    (repo / "README.md").write_bytes(b"on the branch\n")
    git(repo, "commit", "-am", "branch")
    b = ask("/api/git/branches")
    assert b["now"] == "feature/login" and {x["name"] for x in b["branches"]} == {"main", "feature/login"}
    (repo / "README.md").write_bytes(b"not saved in git\n")
    assert "in the way" in ask("/api/git/switch", 400, name="main")["error"]
    git(repo, "checkout", "README.md")
    ask("/api/git/switch", name="main")
    assert (repo / "README.md").read_bytes() == b"The total.\n"
    for bad in ("--orphan", "a b", "", "nope"):
        ask("/api/git/switch", 400, name=bad)
    for bad in ("-f", "a b", "x..y"):
        ask("/api/git/switch", 400, name=bad, create=True)


def test_pull(ask, repo, tmp_path):
    assert "not on the server" in ask("/api/git/pull", 400)["error"]
    git(tmp_path, "clone", "--bare", str(repo), "server.git")
    git(repo, "remote", "add", "origin", str(tmp_path / "server.git"))
    git(repo, "push", "-u", "origin", "main")
    git(tmp_path, "clone", str(tmp_path / "server.git"), "friend")
    friend = tmp_path / "friend"
    git(friend, "config", "user.name", "F")
    git(friend, "config", "user.email", "f@example.com")
    (friend / "theirs.txt").write_text("x")
    git(friend, "add", "-A")
    git(friend, "commit", "-m", "theirs")
    git(friend, "push")
    assert ask("/api/git/pull") == {"branch": "main", "commits": 1}
    assert (repo / "theirs.txt").exists() and ask("/api/git/pull")["commits"] == 0


def test_discard_can_be_undone_and_refuses_what_it_could_not_bring_back(ask, repo):
    (repo / "README.md").write_bytes(b"mine\n")
    (repo / "new.txt").write_bytes(b"new\n")
    r = ask("/api/git/discard", files=["README.md", "new.txt"])
    assert (repo / "README.md").read_bytes() == b"The total.\n" and not (repo / "new.txt").exists()
    ask("/api/checkpoints/back", id=r["undo"])
    assert (repo / "README.md").read_bytes() == b"mine\n" and (repo / "new.txt").read_bytes() == b"new\n"
    (repo / "server.key").write_bytes(b"secret")
    assert "cannot be undone" in ask("/api/git/discard", 400, files=["server.key"])["error"] and (repo / "server.key").exists()
    ask("/api/git/discard", 400, files=["src/cart.ts"])
    ask("/api/git/discard", 400, files=["../x"])


def test_a_commit_message_from_the_staged_changes_without_secrets(ask, repo, monkeypatch):
    sent = []
    monkeypatch.setattr(ai, "chat", lambda p, system, user: (sent.append(user), ("```\nAdd a sum\n```", "groq", "m"))[1])
    assert ask("/api/git/message", 400)["error"] == "Nothing to describe"
    (repo / "README.md").write_bytes(b"sum\n")
    (repo / "server.key").write_bytes(b"hunter2")
    git(repo, "add", "-A")
    assert ask("/api/git/message") == {"message": "Add a sum", "model": "m"}
    assert "+sum" in sent[0] and "hunter2" not in sent[0]


# ---------- suggestions ----------

def test_suggestions(ask, monkeypatch):
    monkeypatch.setattr(ai, "_resolve", lambda p: ("groq", {"api": "openai", "label": "Groq"}, "", "m", ""))
    sent = []

    def chat(p, system, user):
        sent.append(user)
        return "```ts\n  return a + b;\n}\n```", "groq", "m"

    monkeypatch.setattr(ai, "chat", chat)
    assert ask("/api/ai/complete", file="a.ts", before="function add(a, b) {\n  return", after="\n")["text"] == " a + b;\n}"
    assert "return<CURSOR/>" in sent[0]
    assert ask("/api/ai/complete", file=".env", before="KEY=", after="")["text"] == "" and len(sent) == 1
    monkeypatch.setattr(ai, "_resolve", lambda p: ("claude-cli", {"api": "cli", "label": "Claude Code"}, "", "m", ""))
    ask("/api/ai/complete", 400, file="a.ts", before="x", after="")


# ---------- terminals ----------

class Follow:
    """A window that shows terminals."""

    def __init__(self):
        self.q, self.text, self.end = hub.subscribe(terms=True), "", None

    def until(self, what, seconds=20):
        stop = time.monotonic() + seconds
        while time.monotonic() < stop:
            if what(self):
                return self
            try:
                kind, p = self.q.get(timeout=0.2)
            except Exception:  # noqa: BLE001 - nothing yet
                continue
            if kind == "term":
                self.text += p["data"]
                self.end = p if p.get("ended") else self.end
        raise AssertionError(f"not seen: {self.text[-600:]!r}")


@pytest.fixture
def window():
    w = Follow()
    yield w
    hub.unsubscribe(w.q)
    term.close_all()


def test_a_terminal_runs_a_shell_in_the_project(ask, repo, window):
    plain = hub.subscribe()
    t = ask("/api/term/open", cols=100, rows=30)
    code = "import os,sys;print('size',os.get_terminal_size().columns,sys.stdin.isatty());print('in',os.path.basename(os.getcwd()));print('cv','CV_HOME' in os.environ)"
    script = repo / "say.py"
    script.write_text(code)
    ask("/api/term", id=t["id"], data=f'"{sys.executable}" say.py\r' if os.name != "nt" else f'& "{sys.executable}" say.py\r')
    window.until(lambda w: "cv False" in w.text)
    assert "size 100 True" in window.text and "in shop" in window.text
    ask("/api/term", id=t["id"], cols=60, rows=10)
    # A window that opens now gets what was printed.
    again = ask("/api/terms")["terms"]
    assert [x["id"] for x in again] == [t["id"]] and "size 100 True" in again[0]["text"]
    ask("/api/term", id=t["id"], data="exit\r")
    window.until(lambda w: w.end)
    assert ask("/api/terms")["terms"] == []
    ask("/api/term", 404, id=t["id"], data="x")
    kinds = set()
    while not plain.empty():
        kinds.add(plain.get()[0])
    hub.unsubscribe(plain)
    assert "term" not in kinds  # a window that shows no terminals, such as an older extension, hears nothing of them


def test_ctrl_c_stops_the_program_and_not_the_shell(ask, repo, window):
    (repo / "wait.py").write_text("import time\nprint('wai'+'ting', flush=True)\ntime.sleep(60)\n")
    t = ask("/api/term/open")
    call = "" if os.name != "nt" else "& "
    ask("/api/term", id=t["id"], data=f'{call}"{sys.executable}" wait.py\r')
    window.until(lambda w: "waiting" in w.text)
    ask("/api/term", id=t["id"], data="\x03")
    # PowerShell throws away what is typed before it shows its prompt again, so wait for the prompt like a person does.
    window.until(lambda w: re.search(r"[$#>%] ", w.text.rpartition("KeyboardInterrupt")[2]) if "KeyboardInterrupt" in w.text else None)
    ask("/api/term", id=t["id"], data="echo al''ive\r")
    window.until(lambda w: "alive" in w.text)


def test_closing_a_terminal_ends_what_runs_in_it(ask, repo, window):
    (repo / "stay.py").write_text("import os,time\nopen('pid','w').write(str(os.getpid()))\nprint('sta'+'rted', flush=True)\ntime.sleep(90)\n")
    t = ask("/api/term/open")
    ask("/api/term", id=t["id"], data=f'{"& " if os.name == "nt" else ""}"{sys.executable}" stay.py\r')
    window.until(lambda w: "started" in w.text)
    ask("/api/term", id=t["id"], close=True)
    window.until(lambda w: w.end)
    if os.name != "nt":
        pid = int((repo / "pid").read_text())
        for _ in range(50):
            try:
                os.kill(pid, 0)
                time.sleep(0.1)
            except ProcessLookupError:
                return
        raise AssertionError("still running")


def test_terminals_need_the_token(client, repo):
    for path in ("/api/term/open", "/api/terms", "/api/term", "/api/files/delete", "/api/search", "/api/git/discard"):
        assert client.post(path, {"path": str(repo)}, format="json").status_code in (401, 403)


