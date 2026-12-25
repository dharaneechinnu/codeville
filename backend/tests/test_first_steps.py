"""What a person meets who has never written code: no git, no Python, and a project name like "My Tea Shop"."""

import http.client
import os
import subprocess
import sys
import threading

import pytest

import show_page
from visualizer import code, gitops, projects, toolbox

pytestmark = pytest.mark.django_db


@pytest.fixture
def no_git(monkeypatch):
    def gone():
        return "git-that-is-not-here"

    monkeypatch.setattr(gitops, "git", gone)


@pytest.fixture
def page(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    (tmp_path / "index.html").write_text("<h1>one</h1>")
    (tmp_path / ".env").write_text("KEY=1")
    s = show_page.serve(0)
    threading.Thread(target=s.serve_forever, daemon=True).start()

    def get(path, host="localhost"):
        c = http.client.HTTPConnection("127.0.0.1", s.server_port, timeout=5)
        c.request("GET", path, headers={"Host": f"{host}:{s.server_port}"})
        r = c.getresponse()
        return r.status, r.read().decode(), r.headers

    yield get
    s.shutdown()
    s.server_close()


def test_a_project_starts_without_git(auth, tmp_path, no_git):
    r = auth.post("/api/project/new", {"parent": str(tmp_path), "name": "shop", "template": "empty"}, format="json")
    assert r.status_code == 201, r.json()
    assert (tmp_path / "shop" / "README.md").is_file()


def test_saving_without_git_says_so(auth, tmp_path, no_git):
    r = auth.post("/api/git/start", {"path": str(tmp_path)}, format="json")
    assert r.status_code == 400 and r.json()["problem"]["what"] == "Git is not installed"  # the window looks for these words


def test_saving_works_for_a_person_git_does_not_know(tmp_path, monkeypatch):
    for k, v in {"HOME": str(tmp_path / "home"), "USERPROFILE": str(tmp_path / "home"), "XDG_CONFIG_HOME": str(tmp_path / "home"), "GIT_CONFIG_NOSYSTEM": "1",
                 "GIT_CONFIG_GLOBAL": str(tmp_path / "none")}.items():
        monkeypatch.setenv(k, v)
    for k in [k for k in os.environ if k.startswith(("GIT_AUTHOR", "GIT_COMMITTER")) or k == "EMAIL"]:
        monkeypatch.delenv(k)
    root = projects.create(str(tmp_path), "shop", "empty")
    gitops._git(root, "config", "user.useConfigOnly", "true")
    gitops._git(root, "add", "-A")
    with pytest.raises(gitops.GitProblem):  # a developer is still asked for a name
        gitops.commit(root, "first")
    assert gitops.commit(root, "first", simple=True)["files"] == 1
    assert not gitops._git(root, "config", "user.email").stdout.strip()  # and nothing is written into their settings


def test_a_page_runs_on_the_python_of_codeville(tmp_path):
    (tmp_path / "index.html").write_text("<h1>hi</h1>")
    t = next(t for t in code.targets(str(tmp_path))["targets"] if t["name"] == "Web page")
    assert sys.executable in t["command"] and "show_page.py" in t["command"]
    args = ["powershell", "-NoProfile", "-Command", t["command"]] if os.name == "nt" else ["/bin/sh", "-c", "exec " + t["command"]]
    p = subprocess.Popen(args, cwd=tmp_path, stdout=subprocess.PIPE, text=True)
    try:
        assert "http://localhost:" in p.stdout.readline()
    finally:
        if os.name == "nt":
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
        p.kill()
        p.wait()


def test_the_page_is_never_an_old_one(page):
    status, body, headers = page("/")
    assert status == 200 and "one" in body and headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize("path", ["/.env", "/%2eenv", "/a/..%5c.env", "/.git/config"])
def test_hidden_files_are_not_given_out(page, path):
    assert page(path)[0] == 404


def test_only_this_computer_is_answered(page):
    assert page("/", host="evil.example")[0] == 403


def test_two_pages_can_run_at_once():
    a, b = show_page.serve(), show_page.serve()
    try:
        assert a.server_port != b.server_port
    finally:
        a.server_close()
        b.server_close()


def test_git_is_fetched_from_its_makers_with_their_checksum(monkeypatch, tmp_path):
    asked = {}
    names = ["MinGit-2.50.0-32-bit.zip", "MinGit-2.50.0-busybox-64-bit.zip", "MinGit-2.50.0-64-bit.zip"]
    release = {"assets": [{"name": n, "browser_download_url": f"https://github.com/{n}", "digest": "sha256:" + "a" * 64} for n in names]}
    monkeypatch.setattr(toolbox, "WINDOWS", True)
    monkeypatch.setattr(toolbox, "ARM", False)
    monkeypatch.setattr(toolbox, "which", lambda n: None)
    monkeypatch.setattr(toolbox, "read_url", lambda u: __import__("json").dumps(release))
    monkeypatch.setattr(toolbox, "download", lambda job, url, digest: asked.update(url=url, digest=digest) or tmp_path)
    monkeypatch.setattr(toolbox, "unpack", lambda job, a, into: into)
    monkeypatch.setattr(toolbox, "remember", lambda paths: asked.update(paths=paths))
    monkeypatch.setattr(toolbox, "run", lambda args, timeout: (0, "git version 2.50.0.windows.1"))
    assert toolbox._git(None) == "Git 2.50.0.windows.1"
    assert asked["url"].endswith("/MinGit-2.50.0-64-bit.zip") and asked["digest"] == "a" * 64 and asked["paths"][0].name == "cmd"


@pytest.mark.parametrize("title, folder", [
    ("My Tea Shop", "my-tea-shop"), ("my-shop", "my-shop"), ("My_App.v2", "My_App.v2"), ("Zoë's Café!", "zoës-café"),
    ("தேநீர் கடை", "தேநீர்-கடை"), ("../evil", "evil"), ("CON", "con-project"), ("nul.txt", "nul.txt-project"), ("x" * 90, "x" * 64),
])
def test_a_project_can_have_any_name(title, folder):
    assert projects.folder_name(title) == folder


def test_a_name_in_words_makes_a_working_project(auth, tmp_path):
    r = auth.post("/api/project/new", {"parent": str(tmp_path), "name": " My  Tea Shop ", "template": "node"}, format="json")
    assert r.status_code == 201, r.json()
    root = tmp_path / "my-tea-shop"
    assert (root / "README.md").read_text().startswith("# My Tea Shop\n") and '"name": "my-tea-shop"' in (root / "package.json").read_text()


def test_the_usual_place_is_made_with_the_first_project(auth, tmp_path, monkeypatch):
    monkeypatch.setattr(projects, "usual_place", lambda: str(tmp_path / "Codeville"))
    parent = auth.get("/api/project/templates").json()["parent"]
    assert not (tmp_path / "Codeville").exists()
    assert auth.post("/api/project/new", {"parent": parent, "name": "a", "template": "empty"}, format="json").status_code == 201
    assert (tmp_path / "Codeville" / "a").is_dir()
