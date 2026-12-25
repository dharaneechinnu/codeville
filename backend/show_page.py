"""Shows a folder with an index.html in the browser: `python show_page.py`, started in that folder.

It is what "Run" uses for a plain web page. It runs on the Python that Codeville itself runs on, so the person needs none.
Only this computer can open it, files that start with a dot are not given out, and the browser asks for every file again,
so a change shows at once."""

from __future__ import annotations

import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

FIRST_PORT = 8000


class Page(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
                      ".svg": "image/svg+xml", ".json": "application/json", ".wasm": "application/wasm", ".webp": "image/webp"}

    def send_head(self):
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        if host not in ("localhost", "127.0.0.1"):  # another site's name that leads here
            self.send_error(403)
            return None
        # Backslashes split folders on Windows, so they count as slashes here.
        path = unquote(urlsplit(self.path).path).replace("\\", "/")
        if any(part.startswith(".") for part in path.split("/")):
            self.send_error(404)
            return None
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows this option would let two programs share one port.
    allow_reuse_address = sys.platform != "win32"


def serve(first: int = FIRST_PORT) -> Server:
    for port in [*range(first, first + 50), 0]:
        try:
            return Server(("127.0.0.1", port), Page)
        except OSError:  # taken, for example by another project's page
            continue
    raise OSError("no free port")


if __name__ == "__main__":
    s = serve()
    print(f"Your page is at http://localhost:{s.server_port}", flush=True)
    try:
        s.serve_forever()
    except KeyboardInterrupt:
        pass
