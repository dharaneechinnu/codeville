"""The front door when remote access is on.

Waitress has no TLS, so with remote access on it listens on a private 127.0.0.1 port and this gateway takes the
public port. Each connection is looked at before anything is read:

- a TLS handshake (from anywhere) is decrypted here and passed to waitress;
- plain HTTP from this computer (the app, the Claude Code plugin, the CLI) is passed through unchanged;
- plain HTTP from another computer gets a short 421 answer and is closed, so the token never travels unencrypted.

With remote access off none of this runs: waitress listens on 127.0.0.1 directly, as before.
"""

from __future__ import annotations

import ipaddress
import logging
import socket
import ssl
import threading

log = logging.getLogger(__name__)

# The ports of the connections that this gateway makes for somebody on another computer. The server behind it sees every
# call come from 127.0.0.1; this is how it knows the difference.
from_afar: set = set()
TLS_HANDSHAKE = 0x16
HANDSHAKE_TIMEOUT = 10.0
CHUNK = 64 * 1024

PLAIN_REFUSED = (
    b"HTTP/1.1 421 Misdirected Request\r\n"
    b"Content-Type: application/json\r\n"
    b"Connection: close\r\n"
    b"Content-Length: %d\r\n\r\n%s"
)
_REFUSED_BODY = b'{"error": "Remote access uses https. Connect with https:// and the server\'s fingerprint."}'


def is_loopback(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address.split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_loopback


def _pipe(src: socket.socket, dst: socket.socket) -> None:
    try:
        while True:
            data = src.recv(CHUNK)
            if not data:
                break
            dst.sendall(data)
    except (OSError, ssl.SSLError):
        pass
    finally:
        try:
            if isinstance(dst, ssl.SSLSocket):
                # SSLSocket.shutdown drops the TLS state that the other direction is still reading with, so shut the
                # raw socket instead. The other direction then sees the end too, and the connection closes.
                socket.socket.shutdown(dst, socket.SHUT_RDWR)
            else:
                dst.shutdown(socket.SHUT_WR)
        except (OSError, ssl.SSLError):
            pass


class Gateway:
    def __init__(self, hosts: list[str], port: int, upstream_port: int, context: ssl.SSLContext):
        self.hosts = hosts
        self.port = port
        self.upstream = ("127.0.0.1", upstream_port)
        self.context = context
        self._listeners: list[socket.socket] = []
        self._stopped = threading.Event()

    def bind(self) -> None:
        for host in self.hosts:
            s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 0)
            s.bind((host, self.port))
            s.listen(128)
            self._listeners.append(s)

    def start(self) -> None:
        if not self._listeners:
            self.bind()
        for s in self._listeners:
            threading.Thread(target=self._accept_loop, args=(s,), name="cv-gateway", daemon=True).start()

    def stop(self) -> None:
        self._stopped.set()
        for s in self._listeners:
            try:
                s.close()
            except OSError:
                pass

    def _accept_loop(self, listener: socket.socket) -> None:
        while not self._stopped.is_set():
            try:
                conn, addr = listener.accept()
            except OSError:
                return
            threading.Thread(target=self._handle, args=(conn, addr[0]), name="cv-gateway-conn", daemon=True).start()

    def _handle(self, conn: socket.socket, peer: str) -> None:
        client: socket.socket = conn
        upstream: socket.socket | None = None
        port = 0
        try:
            conn.settimeout(HANDSHAKE_TIMEOUT)
            first = conn.recv(1, socket.MSG_PEEK)
            if not first:
                return
            if first[0] == TLS_HANDSHAKE:
                client = self.context.wrap_socket(conn, server_side=True, do_handshake_on_connect=False)
                client.do_handshake()
            elif not is_loopback(peer):
                conn.sendall(PLAIN_REFUSED % (len(_REFUSED_BODY), _REFUSED_BODY))
                return
            client.settimeout(None)
            upstream = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            upstream.settimeout(HANDSHAKE_TIMEOUT)
            upstream.bind(("127.0.0.1", 0))
            if not is_loopback(peer):
                port = upstream.getsockname()[1]  # noted before it connects, so no call can come first
                from_afar.add(port)
            upstream.connect(self.upstream)
            upstream.settimeout(None)
            back = threading.Thread(target=_pipe, args=(upstream, client), daemon=True)
            back.start()
            _pipe(client, upstream)
            back.join()
        except (OSError, ssl.SSLError) as e:
            log.debug("gateway connection from %s ended: %s", peer, e)
        finally:
            from_afar.discard(port)
            for s in (client, upstream):
                if s is not None:
                    try:
                        s.close()
                    except OSError:
                        pass
