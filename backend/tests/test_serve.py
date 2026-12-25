"""The server as its own program: whose server is already there, and stopping when nobody uses it."""
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import serve
from visualizer import idle
from visualizer.hub import EventHub

HERE = Path(__file__).parents[1]


def start(home: Path, **env) -> subprocess.Popen:
    home.mkdir(exist_ok=True)
    clean = {k: v for k, v in os.environ.items() if k not in ("CV_DATABASE_URL", "CV_DB", "DJANGO_SETTINGS_MODULE")}
    return subprocess.Popen([sys.executable, "serve.py"], cwd=HERE, env={**clean, "CV_HOME": str(home), **env}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)


def config(home: Path) -> dict:
    return json.loads((home / "config.json").read_text(encoding="utf8"))


def until(check, seconds: float = 25):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            if check():
                return True
        except (OSError, ValueError):
            pass
        time.sleep(0.1)
    return False


def test_two_people_on_one_computer_each_get_their_own_server(tmp_path):
    port = serve.free_port(4790)
    for who in ("ann", "bob"):
        (tmp_path / who).mkdir()
        (tmp_path / who / "config.json").write_text(json.dumps({"port": port, "token": who * 12}), encoding="utf8")
    ann = start(tmp_path / "ann")
    bob = again = None
    try:
        assert until(lambda: serve._is_mine(port, "ann" * 12))
        assert not serve._is_mine(port, "bob" * 12)
        bob = start(tmp_path / "bob")
        assert until(lambda: config(tmp_path / "bob")["port"] != port and serve._is_mine(config(tmp_path / "bob")["port"], "bob" * 12))
        again = start(tmp_path / "ann")  # their own second start does nothing
        assert "already running" in again.communicate(timeout=25)[0]
    finally:
        for p in (ann, bob, again):
            if p and p.poll() is None:
                p.kill()
                p.communicate()


def test_servers_that_start_together_do_not_take_each_others_port(tmp_path):
    port = serve.free_port(4790)
    procs = []
    try:
        for who in ("cat", "dan", "eve"):
            (tmp_path / who).mkdir()
            (tmp_path / who / "config.json").write_text(json.dumps({"port": port, "token": who * 12}), encoding="utf8")
            procs.append((who, start(tmp_path / who)))
        for who, _ in procs:
            assert until(lambda: serve._is_mine(config(tmp_path / who)["port"], who * 12)), who
        assert len({config(tmp_path / who)["port"] for who, _ in procs}) == 3
    finally:
        for _, p in procs:
            p.kill()
            p.communicate()


def test_it_stops_when_nobody_uses_it(tmp_path):
    """What the extension asks for: windows share the server, so it has to notice by itself."""
    home = tmp_path / "home"
    p = start(home, CV_IDLE_EXIT="0.02", CV_IDLE_TICK="0.3", CV_STREAM_PING="0.5")
    try:
        assert until(lambda: serve._health(config(home)["port"]))
        c = config(home)
        with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{c['port']}/stream", headers={"x-cv-token": c["token"]}), timeout=10) as stream:
            stream.readline()
            time.sleep(2.5)
            assert p.poll() is None  # a window is there
        assert until(lambda: p.poll() is not None, 25)
    finally:
        if p.poll() is None:
            p.kill()
        p.communicate()


def test_what_counts_as_use(monkeypatch):
    hub = EventHub(persist=False)
    monkeypatch.setattr(idle.runner, "_handles", {})
    monkeypatch.setattr(idle.activity, "busy", lambda: False)
    assert not idle.in_use(hub)
    q = hub.subscribe()
    assert idle.in_use(hub)
    hub.unsubscribe(q)
    monkeypatch.setattr(idle.activity, "busy", lambda: True)
    assert idle.in_use(hub)
    monkeypatch.setattr(idle.activity, "busy", lambda: False)
    handle = idle.runner.RunHandle("r")
    monkeypatch.setattr(idle.runner, "_handles", {"r": handle})
    assert idle.in_use(hub)
    handle.done.set()
    assert not idle.in_use(hub)
