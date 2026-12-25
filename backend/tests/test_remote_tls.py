"""Remote access over https: the self-signed certificate and the gateway in front of waitress."""
import urllib.request
import time
import http.client
import os
import re
import socket
import ssl
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from visualizer import gateway as gw
from visualizer.tls import current_fingerprint, ensure_certificate, fingerprint_of_pem, server_context

FINGERPRINT = re.compile(r"^sha256/[A-Za-z0-9+/]{43}=$")  # the form Electron's certificate.fingerprint uses


def test_certificate_made_once_with_a_stable_fingerprint(tmp_path):
    assert current_fingerprint(str(tmp_path)) is None
    cert, key = ensure_certificate(str(tmp_path), "Build box", ["0.0.0.0", "192.168.1.20"])
    fp = current_fingerprint(str(tmp_path))
    assert FINGERPRINT.match(fp)
    assert fp == fingerprint_of_pem(cert.read_text(encoding="ascii"))
    again = ensure_certificate(str(tmp_path), "Build box")
    assert again == (cert, key) and current_fingerprint(str(tmp_path)) == fp  # pinned clients keep working
    if sys.platform != "win32":
        assert oct(os.stat(key).st_mode & 0o777) == "0o600"


def test_certificate_names_the_network_address(tmp_path):
    from cryptography import x509

    cert, _ = ensure_certificate(str(tmp_path), "Box", ["192.168.1.20"])
    c = x509.load_pem_x509_certificate(cert.read_bytes())
    ips = {str(i) for i in c.extensions.get_extension_for_class(x509.SubjectAlternativeName).value.get_values_for_type(x509.IPAddress)}
    assert ips == {"127.0.0.1", "192.168.1.20"}


@pytest.mark.parametrize("addr, ok", [("127.0.0.1", True), ("127.5.6.7", True), ("::1", True), ("::ffff:127.0.0.1", True),
                                      ("192.168.1.20", False), ("10.0.0.2", False), ("nonsense", False)])
def test_is_loopback(addr, ok):
    assert gw.is_loopback(addr) is ok


class _Hello(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):  # noqa: N802
        body = f"hello {self.headers.get('x-cv-token', '')}".encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def front(tmp_path):
    upstream = ThreadingHTTPServer(("127.0.0.1", 0), _Hello)
    threading.Thread(target=upstream.serve_forever, daemon=True).start()
    cert, key = ensure_certificate(str(tmp_path), "Test", ["127.0.0.1"])
    port = _free_port()
    g = gw.Gateway(["127.0.0.1"], port, upstream.server_address[1], server_context(cert, key))
    g.start()
    yield port, cert
    g.stop()
    upstream.shutdown()


def _get(conn: http.client.HTTPConnection) -> tuple[int, str]:
    conn.request("GET", "/api/server", headers={"x-cv-token": "secret"})
    r = conn.getresponse()
    return r.status, r.read().decode()


def test_https_reaches_the_server_with_the_pinned_certificate(front):
    port, cert = front
    ctx = ssl.create_default_context(cafile=str(cert))
    conn = http.client.HTTPSConnection("127.0.0.1", port, context=ctx, timeout=5)
    assert _get(conn) == (200, "hello secret")
    assert _get(conn) == (200, "hello secret")  # keep-alive through the gateway
    conn.close()


def test_plain_http_from_this_computer_passes_through(front):
    port, _ = front
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    assert _get(conn) == (200, "hello secret")
    conn.close()


def test_plain_http_from_another_computer_is_refused(front, monkeypatch):
    port, _ = front
    monkeypatch.setattr(gw, "is_loopback", lambda _addr: False)
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    status, body = _get(conn)
    assert status == 421 and "https" in body and "secret" not in body
    conn.close()


def test_a_different_certificate_is_rejected_by_a_pinning_client(front, tmp_path):
    port, _ = front
    other, _ = ensure_certificate(str(tmp_path / "other"), "Impostor", ["127.0.0.1"])
    ctx = ssl.create_default_context(cafile=str(other))
    conn = http.client.HTTPSConnection("127.0.0.1", port, context=ctx, timeout=5)
    with pytest.raises(ssl.SSLCertVerificationError):
        _get(conn)
    conn.close()


@pytest.mark.django_db
def test_server_info_shows_the_fingerprint_once_a_certificate_exists(auth):
    from visualizer.config import config_dir
    from visualizer.tls import tls_dir

    for f in tls_dir(config_dir()).glob("*.pem"):
        f.unlink()
    assert auth.get("/api/server").json()["tlsFingerprint"] is None
    ensure_certificate(config_dir(), "Test")
    assert auth.get("/api/server").json()["tlsFingerprint"] == current_fingerprint(config_dir())


def test_the_real_server_answers_here_and_over_https(tmp_path):
    """The server as people start it with remote access on: started as its own program, with its own web server behind."""
    import json
    import os
    import subprocess
    import sys
    from pathlib import Path

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    config = tmp_path / "config.json"
    config.write_text(json.dumps({"port": port, "token": "t" * 48, "host": "127.0.0.1", "allowRemote": True, "name": "team"}), encoding="utf-8")
    p = subprocess.Popen([sys.executable, "serve.py"], cwd=Path(__file__).parents[1], env={**os.environ, "CV_HOME": str(tmp_path)}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        any_certificate = ssl.create_default_context()
        any_certificate.check_hostname = False
        any_certificate.verify_mode = ssl.CERT_NONE
        got: dict = {}
        end = time.time() + 40
        while time.time() < end and len(got) < 2 and p.poll() is None:
            for scheme in ("http", "https"):
                try:
                    at = json.loads(config.read_text(encoding="utf-8"))["port"]  # another free one when this one was taken meanwhile
                    with urllib.request.urlopen(f"{scheme}://127.0.0.1:{at}/health", timeout=5, context=any_certificate if scheme == "https" else None) as r:
                        got[scheme] = json.loads(r.read())["app"]
                except (OSError, ValueError):
                    time.sleep(0.2)
        assert got == {"http": "codeville-server", "https": "codeville-server"}
    finally:
        p.terminate()
        p.wait(timeout=20)
