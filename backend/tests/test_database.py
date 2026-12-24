"""Using Postgres in place of the file on this computer. The parts that need a real one run when CV_TEST_POSTGRES names it."""
import json
import os
import subprocess
import sys
import uuid
from pathlib import Path

import pytest

from visualizer import database

PG = os.environ.get("CV_TEST_POSTGRES", "")
real = pytest.mark.skipif(not PG, reason="CV_TEST_POSTGRES is not set")


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "_file", lambda: tmp_path / "database.json")
    monkeypatch.delenv("CV_DATABASE_URL", raising=False)
    monkeypatch.setattr(database, "_why_local", "")
    return tmp_path


def test_an_address_becomes_settings():
    d = database.postgres("postgres://bob:p%40ss%2Fword@db.example.com:6543/my%20shop?sslmode=require")
    assert (d["NAME"], d["USER"], d["PASSWORD"], d["HOST"], d["PORT"]) == ("my shop", "bob", "p@ss/word", "db.example.com", "6543")
    assert d["OPTIONS"]["sslmode"] == "require"


@pytest.mark.parametrize("bad", ["mysql://a:secretpw@h/x", "postgres://bob:secretpw@h", "postgres://bob:secretpw@h:port/x", "postgres://bob:secretpw@h/x?service=evil", "hello"])
def test_a_wrong_address_is_refused_without_showing_the_password(auth, bad):
    r = auth.post("/api/database", {"url": bad}, format="json")
    assert r.status_code == 400 and "secretpw" not in r.content.decode()
    assert database.url() == ""


def test_a_database_that_does_not_answer_is_not_saved_and_does_not_stop_the_server(auth, monkeypatch):
    gone = "postgres://bob:secretpw@127.0.0.1:1/shop"
    r = auth.post("/api/database", {"url": gone}, format="json")
    assert r.status_code == 400 and "does not answer" in r.content.decode() and "secretpw" not in r.content.decode()
    assert database.url() == ""
    monkeypatch.setenv("CV_DATABASE_URL", gone)
    assert database.config()["ENGINE"].endswith("sqlite3")
    assert database._why_local and "secretpw" not in database._why_local
    assert "secretpw" not in auth.get("/api/database").content.decode()


@pytest.mark.skipif(os.name == "nt", reason="Windows has no such file modes")
def test_the_saved_address_is_for_this_user_only(home):
    database.save_url("postgres://bob:pw@h/x")
    assert (home / "database.json").stat().st_mode & 0o077 == 0 and database.url() == "postgres://bob:pw@h/x"
    database.save_url("")
    assert database.url() == ""


def test_what_postgres_refuses_is_taken_out():
    assert database._plain({"a\0": ["x\0y", 3, "ok \ud800"], "b": None}) == {"a": ["xy", 3, "ok ?"], "b": None}


SEED = """
import django; django.setup()
from django.core.management import call_command
call_command("migrate", verbosity=0, interactive=False)
from visualizer import memory, sessions
from visualizer.hub import hub
from visualizer.models import Event, Project
import sys
root = sys.argv[1]
Project.objects.create(root=sessions.key_of(root), name="shop")
memory.add(sessions.key_of(root), "Use tabs")
hub.push({"type": "session.start", "source": "agent", "sessionId": "s1", "cwd": root, "agent": "Claude Code"})
hub.push({"type": "prompt", "source": "agent", "sessionId": "s1", "text": "Add a\\0 wishlist"})
hub.push({"type": "team.run", "source": "app", "run": {"id": "t1", "root": root, "request": "Login", "state": "done"}})
Event.objects.create(id="x" * 60, ts=1, type="prompt", source="agent", payload={})  # too long for a proper column
"""
LOOK = """
import django; django.setup()
from visualizer import database, memory, sessions
from visualizer.hub import hub
import sys, json, threading
root = sys.argv[1]
def later(): hub.push({"type": "prompt", "source": "agent", "sessionId": "s1", "text": "from a thread \\0"})
for _ in range(40):
    t = threading.Thread(target=later); t.start(); t.join()
print(json.dumps({"where": database.where(), "loaded": hub.load_from_db(), "told": memory.for_agent(root)[0], "brief": sessions.brief(sessions.key_of(root), "s1")}))
"""


@real
def test_everything_moves_over_once_and_is_used_from_then_on(tmp_path):
    """As the person does it: the real command, on a real Postgres."""
    import psycopg

    name = "cv_" + uuid.uuid4().hex[:10]
    with psycopg.connect(PG, autocommit=True) as c:
        c.execute(f'CREATE DATABASE "{name}"')
    target = PG.rsplit("/", 1)[0] + "/" + name
    env = {**{k: v for k, v in os.environ.items() if k not in ("CV_DATABASE_URL", "CV_DB")}, "CV_HOME": str(tmp_path / "home"), "DJANGO_SETTINGS_MODULE": "cv_backend.settings"}
    (tmp_path / "home").mkdir()

    def run(*args, stdin=""):
        r = subprocess.run([sys.executable, *args], cwd=Path(__file__).parents[1], env=env, input=stdin, capture_output=True, text=True, timeout=60)
        assert r.returncode == 0, r.stderr
        return r.stdout

    try:
        run("-c", SEED, str(tmp_path))
        said = run("serve.py", "database", "--postgres", stdin=target + "\n")
        assert "Copied: 1 projects, 2 conversations, 1 memories, 3 events." in said and target not in said
        used = json.loads(run("-c", LOOK, str(tmp_path)))
        assert used["where"]["kind"] == "postgres" and used["loaded"] == 43
        assert "Use tabs" in used["told"] and "Add a wishlist" in used["brief"]
        assert "a file" not in run("serve.py", "database")
        run("serve.py", "database", "--sqlite")
        assert "On this computer" in run("serve.py", "database")
        # A second time copies only what is new.
        assert "0 projects, 0 conversations, 0 memories, 0 events" in run("serve.py", "database", "--postgres", stdin=target + "\n")
    finally:
        with psycopg.connect(PG, autocommit=True) as c:
            c.execute(f'DROP DATABASE "{name}" WITH (FORCE)')
