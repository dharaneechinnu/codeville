"""Codeville Server as its own app: settings, the settings page, remote access, and local model discovery."""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from visualizer import ai
from visualizer.config import apply_next, config_path, listen_on, load_config, save_config, update_config


@pytest.fixture
def restore_config():
    before = config_path().read_text()
    yield
    config_path().write_text(before)


def test_health_names_the_server(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["app"] == "codeville-server"


def test_settings_page_needs_no_token_and_holds_no_secret(client, token):
    r = client.get("/")
    assert r.status_code == 200
    body = r.content.decode()
    assert "Codeville Server" in body and token not in body
    assert "default-src 'self'" in r["Content-Security-Policy"]


def test_server_settings_need_the_token(client):
    assert client.get("/api/server").status_code in (401, 403)


def test_server_settings_round_trip(auth, restore_config):
    s = auth.get("/api/server").json()
    assert s["port"] == 4317 and s["allowRemote"] is False and "…" in s["tokenHint"]
    r = auth.post("/api/server", {"name": "Build box", "port": 4400, "allowRemote": True, "host": "0.0.0.0"}, format="json")
    assert r.status_code == 200
    d = r.json()
    assert d["name"] == "Build box" and d["port"] == 4400 and d["allowRemote"] is True and d["restartNeeded"] is True
    # Until the server starts again, "port" still says where it listens, so clients reading config.json find it.
    cfg = load_config()
    assert cfg["port"] == 4317 and cfg["allowRemote"] is False and cfg["name"] == "Build box"
    assert d["listening"] == {"port": 4317, "host": "127.0.0.1"}
    # At the next start the waiting settings become the real ones.
    started = apply_next(cfg)
    assert started["port"] == 4400 and started["allowRemote"] is True and "next" not in load_config()


def test_saving_the_current_values_needs_no_restart(auth, restore_config):
    d = auth.post("/api/server", {"port": 4317, "allowRemote": False}, format="json").json()
    assert d["restartNeeded"] is False and "next" not in load_config()


def test_new_token_works_at_once_and_is_returned(auth, token, restore_config):
    r = auth.post("/api/server", {"newToken": True}, format="json")
    assert r.status_code == 200
    new = r.json()["token"]
    assert new != token and load_config()["token"] == new
    # the old token no longer works; the new one does
    assert auth.get("/api/server").status_code in (401, 403)
    auth.credentials(HTTP_X_CV_TOKEN=new)
    assert auth.get("/api/server").status_code == 200
    assert "token" not in auth.get("/api/server").json()


def test_only_ipv4_hosts_are_accepted(restore_config):
    for bad in ("[::]", "::", "my host", "10.0.0.300"):
        with pytest.raises(ValueError):
            update_config(host=bad)
    update_config(host="192.168.1.20")


def test_one_network_address_also_listens_on_this_computer():
    base = {"port": 4317, "token": "x" * 24, "name": "n"}
    assert listen_on({**base, "allowRemote": False, "host": "192.168.1.20"}) == ["127.0.0.1"]
    assert listen_on({**base, "allowRemote": True, "host": "0.0.0.0"}) == ["0.0.0.0"]
    assert listen_on({**base, "allowRemote": True, "host": "192.168.1.20"}) == ["127.0.0.1", "192.168.1.20"]


def test_embedding_models_are_never_the_default():
    assert ai._model_ids({"data": [{"id": "all-minilm"}, {"id": "text-embedding-nomic-embed-text-v1.5"}, {"id": "qwen2.5-coder-7b"}]})[0] == "qwen2.5-coder-7b"


def test_bad_port_is_refused(auth, restore_config):
    r = auth.post("/api/server", {"port": 80}, format="json")
    assert r.status_code == 400
    assert "1024" in r.json()["error"]


def test_foreign_host_is_refused_unless_remote_is_on(token, restore_config):
    from rest_framework.test import APIClient

    c = APIClient(HTTP_HOST="192.168.1.20:4317")
    c.credentials(HTTP_X_CV_TOKEN=token)
    assert c.get("/api/server").status_code == 403
    save_config({**load_config(), "allowRemote": True})
    assert c.get("/api/server").status_code == 200
    # The token is still needed from the network.
    assert APIClient(HTTP_HOST="192.168.1.20:4317").get("/api/server").status_code in (401, 403)


def test_settings_page_origin_is_allowed(auth):
    r = auth.get("/api/server", HTTP_ORIGIN="http://127.0.0.1")
    assert r.status_code == 200


class FakeLocal(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        if self.path == "/v1/models":
            body = {"data": [{"id": "qwen2.5-coder:7b"}, {"id": "llama3.1:8b"}]}
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, *args):
        pass


@pytest.fixture
def local_server():
    srv = HTTPServer(("127.0.0.1", 0), FakeLocal)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield f"http://127.0.0.1:{srv.server_port}/v1"
    srv.shutdown()


@pytest.fixture
def clean_ai():
    path = ai.settings_path()
    before = path.read_text() if path.exists() else None
    yield
    if before is None:
        path.unlink(missing_ok=True)
    else:
        path.write_text(before)


def test_local_servers_are_detected_with_their_models(auth, local_server, clean_ai):
    ai.update_settings("lmstudio", base_url=local_server)
    r = auth.get("/api/ai/local")
    servers = {s["id"]: s for s in r.json()["servers"]}
    assert set(servers) == {"ollama", "lmstudio", "localserver"}
    assert servers["lmstudio"]["running"] is True
    assert servers["lmstudio"]["models"] == ["llama3.1:8b", "qwen2.5-coder:7b"]


def test_model_list_comes_from_the_provider(auth, local_server, clean_ai):
    ai.update_settings("localserver", base_url=local_server)
    r = auth.get("/api/ai/models?provider=localserver")
    assert r.status_code == 200
    assert r.json() == {"provider": "localserver", "models": ["llama3.1:8b", "qwen2.5-coder:7b"], "live": True}


def test_a_stopped_local_server_says_what_to_do(auth, clean_ai):
    ai.update_settings("lmstudio", base_url="http://127.0.0.1:9/v1")
    r = auth.get("/api/ai/models?provider=lmstudio")
    assert r.status_code == 502
    assert "Start LM Studio" in json.dumps(r.json())


def test_local_providers_are_listed_and_editable(auth):
    providers = {p["id"]: p for p in auth.get("/api/ai/settings").json()["providers"]}
    for pid in ("ollama", "lmstudio", "localserver"):
        assert providers[pid]["tier"] == "local" and providers[pid]["editableUrl"] is True
    assert providers["codex-cli"]["cli"] is True and providers["claude-cli"]["cli"] is True
