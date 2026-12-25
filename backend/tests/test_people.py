"""Who uses the server, what each of them may use, and joining the server of a group."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from rest_framework.test import APIClient

from visualizer import features, gateway, joined, memory, people
from visualizer.hub import EventHub, hub
from visualizer.models import AdminLog, Person, PersonDay
from visualizer.tls import ensure_certificate, fingerprint_of_pem, server_context


@pytest.fixture(autouse=True)
def clean():
    joined._cache = None
    yield
    gateway.from_afar.clear()
    features._file().unlink(missing_ok=True)
    joined._file().unlink(missing_ok=True)
    joined._cache = None


@pytest.fixture
def admin():
    c = APIClient(HTTP_HOST="127.0.0.1")
    c.credentials(HTTP_X_CV_ADMIN=features.admin_key())
    return c


def person(key: str) -> APIClient:
    c = APIClient(HTTP_HOST="127.0.0.1")
    c.credentials(HTTP_X_CV_TOKEN=key)
    return c


def post(c, url, /, **data):
    return c.post(url, data, format="json")


def test_every_window_on_this_computer_is_one_person(auth, admin):
    auth.get("/api/features", HTTP_X_CV_APP="desktop")
    auth.get("/api/features", HTTP_X_CV_APP="vscode", HTTP_X_CV_PERSON="another-window-1")
    o = admin.get("/api/admin").json()
    assert o["counts"]["people"] == 1 and o["counts"]["online"] == 1 and o["counts"]["today"] == 1
    assert o["people"][0]["how"] == "owner" and o["people"][0]["name"]


def test_programs_that_share_the_token_from_afar_are_counted_one_by_one(auth, admin):
    gateway.from_afar.add(5555)
    for pid in ("window-aaaa", "window-bbbb", "window-aaaa"):
        assert auth.get("/api/features", REMOTE_PORT="5555", HTTP_X_CV_PERSON=pid, HTTP_X_CV_APP="desktop").status_code == 200
    assert auth.get("/api/features", REMOTE_PORT="5555", HTTP_X_CV_PERSON="../../x", HTTP_X_CV_APP="desktop").status_code == 200  # let in, not counted
    assert {p["how"] for p in admin.get("/api/admin").json()["people"]} == {"shared"} and Person.objects.count() == 2


def test_a_key_of_ones_own_says_who_it_is_and_opens_no_server_settings(auth, admin):
    made = post(admin, "/api/admin/add", name="Asha").json()["made"]
    assert made["key"].startswith("cvp_") and made["key"] not in json.dumps(list(Person.objects.values()), default=str)
    asha = person(made["key"])
    assert asha.get("/api/features").json()["name"] == "Asha"
    assert asha.get("/api/admin").status_code == 401
    for path in ("/api/server", "/api/database"):
        assert post(asha, path, port=4400).status_code == 403
    assert post(asha, "/api/portal").status_code == 403 and post(asha, "/api/join", leave=True).status_code == 403
    again = post(admin, "/api/admin/key", id=made["id"]).json()["made"]["key"]
    assert asha.get("/api/features").status_code == 401 and person(again).get("/api/features").status_code == 200
    assert post(admin, "/api/admin/remove", ids=[made["id"]]).status_code == 200
    assert person(again).get("/api/features").status_code == 401
    assert post(admin, "/api/admin/add", name="  ").status_code == 400


def test_a_part_can_be_off_for_one_person_and_off_for_everybody(auth, admin, tmp_path):
    a, b = (post(admin, "/api/admin/add", name=n).json()["made"] for n in ("Asha", "Ben"))
    post(admin, "/api/admin/change", ids=[a["id"]], features={"skills": False})
    r = post(person(a["key"]), "/api/skills", path=str(tmp_path))
    assert r.status_code == 403 and r.json()["problem"]["off"] == "skills" and "switched off" in r.json()["error"]
    assert post(person(b["key"]), "/api/skills", path=str(tmp_path)).status_code == 200
    # Off for everybody, but Ben is an exception.
    post(admin, "/api/admin/change", ids=[a["id"]], features={"skills": None})
    post(admin, "/api/admin/change", ids=[b["id"]], features={"skills": True})
    post(admin, "/api/admin/features", id="skills", on=False)
    assert post(person(a["key"]), "/api/skills", path=str(tmp_path)).status_code == 403
    assert post(person(b["key"]), "/api/skills", path=str(tmp_path)).status_code == 200
    part = next(f for f in admin.get("/api/admin").json()["features"] if f["id"] == "skills")
    assert part["on"] is False and part["exceptions"] == {"on": 1, "off": 0}
    # And now really for everybody.
    post(admin, "/api/admin/features", id="skills", on=False, all=True)
    assert post(person(b["key"]), "/api/skills", path=str(tmp_path)).status_code == 403
    assert post(admin, "/api/admin/change", ids=[a["id"]], features={"nope": True}).status_code == 400
    assert post(admin, "/api/admin/change", ids=[], features={}).status_code == 400
    assert any("Asha" in x["text"] and "Skills off" in x["text"] for x in admin.get("/api/admin/log").json()["log"])


@pytest.mark.parametrize("method, path, part", [
    ("POST", "/api/agent/send", "chat"), ("POST", "/api/git/commit", "sourceControl"), ("POST", "/api/git/message", "suggestions"), ("POST", "/api/git", None),
    ("GET", "/api/ai/settings", None), ("POST", "/api/ai/settings", "keys"), ("POST", "/api/term/open", "terminal"), ("POST", "/api/terms", "terminal"),
    ("POST", "/api/file/write", None), ("POST", "/api/agents", None), ("POST", "/api/agents/save", "ownAgents"), ("POST", "/api/checkpoints", None),
])
def test_which_part_a_call_belongs_to(method, path, part):
    assert features.needed(method, path) == part


def test_pausing_a_person_and_the_whole_app(auth, admin, tmp_path):
    asha = post(admin, "/api/admin/add", name="Asha").json()["made"]
    post(admin, "/api/admin/change", ids=[asha["id"]], paused=True, message="Back on Monday")
    c = person(asha["key"])
    me = c.get("/api/features").json()
    assert me["open"] is False and me["message"] == "Back on Monday" and me["by"] == "you"
    r = post(c, "/api/analyze", path=str(tmp_path))
    assert r.status_code == 403 and r.json()["problem"]["off"] == "app"
    assert post(auth, "/api/analyze", path=str(tmp_path)).status_code == 200
    post(admin, "/api/admin/change", ids=[asha["id"]], paused=False)
    post(admin, "/api/admin/app", open=False, message="Moving to a new server", stop=True)
    assert post(auth, "/api/analyze", path=str(tmp_path)).status_code == 403
    assert auth.get("/api/features").json()["message"] == "Moving to a new server"
    assert auth.get("/api/server").status_code == 200  # the desktop app looks here whether the server is its own
    assert admin.get("/api/admin").json()["app"]["open"] is False
    post(admin, "/api/admin/app", open=True)
    assert post(auth, "/api/analyze", path=str(tmp_path)).status_code == 200


def test_only_people_with_their_own_key_from_afar(auth, admin):
    asha = post(admin, "/api/admin/add", name="Asha").json()["made"]
    post(admin, "/api/admin/app", keysOnly=True)
    gateway.from_afar.add(5555)
    assert auth.get("/api/features", REMOTE_PORT="5555").status_code == 401
    assert auth.get("/api/features").status_code == 200  # this computer
    assert person(asha["key"]).get("/api/features", REMOTE_PORT="5555").status_code == 200
    assert post(auth, "/api/portal").json()["path"].startswith("/admin#key=")
    assert auth.post("/api/portal", {}, format="json", REMOTE_PORT="5555").status_code == 401
    assert post(admin, "/api/admin/app", address="192.168.1.20").status_code == 400


def test_the_stream_says_nothing_to_somebody_who_is_paused(auth, admin):
    asha = post(admin, "/api/admin/add", name="Asha").json()["made"]
    c = person(asha["key"])
    stream = c.get("/stream")
    body = stream.streaming_content
    assert next(body).startswith(b": connected")
    hub.push({"type": "git.push", "source": "git", "branch": "main", "commits": 1})
    while b"git.push" not in next(body):
        pass
    assert next(p for p in admin.get("/api/admin").json()["people"] if p["id"] == asha["id"])["online"]
    post(admin, "/api/admin/change", ids=[asha["id"]], paused=True)
    hub.push({"type": "git.push", "source": "git", "branch": "secret", "commits": 1})
    post(admin, "/api/admin/features", id="team", on=False)
    seen = b""
    while b'"team": false' not in seen:
        seen += next(body)
    assert b"secret" not in seen
    post(admin, "/api/admin/change", ids=[asha["id"]], paused=False)
    post(admin, "/api/admin/remove", ids=[asha["id"]])  # an open window of somebody who was removed hears nothing either
    hub.push({"type": "git.push", "source": "git", "branch": "secret", "commits": 1})
    post(admin, "/api/admin/features", id="team", on=True)
    while b'"team": true' not in seen:
        seen += next(body)
    assert b"secret" not in seen
    stream.close()
    assert not people._streams


def test_memory_that_is_off_is_not_told_to_the_agent(auth, admin, tmp_path):
    memory.add(memory.sessions.project_of(str(tmp_path)), "Prices are in paise", "rule")
    assert "paise" in memory.for_agent(str(tmp_path), "hello")[0]
    post(admin, "/api/admin/features", id="memory", on=False)
    auth.get("/api/features")
    assert "paise" not in memory.for_agent(str(tmp_path), "hello")[0]


def test_the_way_of_working_and_the_messages_are_counted(auth, admin):
    assert post(auth, "/api/me", mode="vibe", name="Dana", version="0.2.0", platform="Windows").json()["mode"] == "vibe"
    post(auth, "/api/me", mode="wizard")
    people.sent_message(people._load(people.OWNER))
    people.sent_message(people._load(people.OWNER))
    o = admin.get("/api/admin").json()
    assert o["counts"]["vibe"] == 1 and o["counts"]["messages"] == 2 and o["people"][0]["name"] == "Dana" and o["days"][-1]["messages"] == 2 and len(o["days"]) == 30
    assert AdminLog.objects.count() == 0


# ---------------------------------------------------------------- joining

class _Central(BaseHTTPRequestHandler):
    answer = {"features": {"team": False, "chat": True}, "open": True, "message": "", "name": "Asha", "server": "Class 10B"}
    status = 200
    got: list = []

    def do_POST(self):  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        _Central.got.append((self.path, self.headers["x-cv-token"], body))
        out = json.dumps(self.answer).encode()
        self.send_response(self.status)
        self.send_header("content-length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *a):
        pass


@pytest.fixture
def central(tmp_path, monkeypatch):
    """A joined server behind the real gateway, with a certificate of its own."""
    monkeypatch.setattr(joined, "watch", lambda hub: None)  # checked by hand here
    _Central.status, _Central.got = 200, []
    up = ThreadingHTTPServer(("127.0.0.1", 0), _Central)
    threading.Thread(target=up.serve_forever, daemon=True).start()
    cert, key = ensure_certificate(str(tmp_path / "tls"), "Class", ["127.0.0.1"])
    g = gateway.Gateway(["127.0.0.1"], 0, up.server_address[1], server_context(cert, key))
    g.bind()
    g.start()
    yield {"u": f"https://127.0.0.1:{g._listeners[0].getsockname()[1]}", "k": "cvp_abc", "f": fingerprint_of_pem(cert.read_text()), "s": "Class 10B"}
    g.stop()
    up.shutdown()


def invite(d: dict) -> str:
    import base64

    return joined.MARK + base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")


def test_joining_a_server_takes_over_its_switches_and_sends_no_content(auth, central):
    post(auth, "/api/me", mode="developer")
    r = post(auth, "/api/join", invite="  " + invite(central)[:40] + "\n" + invite(central)[40:]).json()
    assert r["joined"]["server"] == "Class 10B" and r["features"]["team"] is False and r["features"]["skills"] is True
    assert post(auth, "/api/team/start", path="/", request="x").status_code == 403
    path, key, sent = _Central.got[-1]
    assert path == "/api/checkin" and key == "cvp_abc" and set(sent) == {"version", "platform", "mode", "messages"} and sent["mode"] == "developer"
    # Paused there means paused here, and its last answer holds when it does not answer.
    _Central.answer = {**_Central.answer, "open": False, "message": "Exam week"}
    joined._check(EventHub(persist=False))
    assert auth.get("/api/features").json()["message"] == "Exam week"
    _Central.status = 500
    joined._check(EventHub(persist=False))
    me = auth.get("/api/features").json()
    assert me["open"] is False and me["joined"]["trouble"]
    # Its admin removed this person: it sets no limits any more.
    _Central.status = 401
    joined._check(EventHub(persist=False))
    assert auth.get("/api/features").json()["open"] is True
    assert post(auth, "/api/join", leave=True).json()["joined"] is None and not joined._file().exists()
    _Central.answer = {**_Central.answer, "open": True, "message": ""}


def test_a_server_with_another_certificate_never_gets_the_key(auth, central):
    r = post(auth, "/api/join", invite=invite({**central, "f": "sha256/" + "A" * 43 + "="}))
    assert r.status_code == 409 or r.status_code == 400
    assert "certificate" in json.dumps(r.json()) and not _Central.got
    for bad in ("hello", "codeville:%%%", invite({"u": "ftp://x", "k": "1"}), invite({"u": "http://example.com", "k": "1"})):
        assert post(auth, "/api/join", invite=bad).status_code >= 400
    assert joined.show() is None


def test_the_invite_of_the_portal_can_be_read_and_checks_in(admin):
    post(admin, "/api/admin/app", address="https://codeville.example:4317/")
    made = post(admin, "/api/admin/add", name="Asha").json()["made"]
    j = joined.read_invite(made["invite"])
    assert j["url"] == "https://codeville.example:4317" and j["key"] == made["key"]
    c = person(made["key"])
    r = post(c, "/api/checkin", version="0.2.0", platform="Darwin", mode="vibe", messages=7, name="Somebody else").json()
    assert r["name"] == "Asha" and r["open"] is True and set(r["features"]) == set(features.FLAGS)
    post(c, "/api/checkin", messages=3)
    row = next(p for p in admin.get("/api/admin").json()["people"] if p["id"] == made["id"])
    assert row["joined"] and row["online"] and list(row["days"].values()) == [7] and row["info"]["platform"] == "Darwin"
    assert PersonDay.objects.count() == 1


def test_the_owner_uses_a_checkin_only_with_an_invite(auth):
    assert post(auth, "/api/checkin").status_code == 403
