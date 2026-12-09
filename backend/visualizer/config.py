"""Codeville Server's own settings, kept in one small file that the desktop app and the Claude Code plugin also read.

port and token are what clients need. host, allowRemote and name are the server's own: by default it listens on this
computer only; with allowRemote on it listens on the network as well (every call still needs the token).

A new port, host or remote setting is kept under "next" until the server starts again, so that "port" always says
where the running server listens: clients that read this file find it there.
"""

from __future__ import annotations

import ipaddress
import json
import os
import secrets
import tempfile
import threading
from pathlib import Path

DEFAULT_PORT = 4317
DEFAULTS = {"host": "127.0.0.1", "allowRemote": False, "name": "This computer"}
NEXT_KEYS = ("port", "host", "allowRemote")
_lock = threading.RLock()


def config_dir() -> str:
    return os.environ.get("CV_HOME") or str(Path.home() / ".code-visualizer")


def config_path() -> Path:
    return Path(config_dir()) / "config.json"


def _clean(raw: dict) -> dict:
    cfg = {"port": raw["port"], "token": raw["token"]}
    host = raw.get("host")
    cfg["host"] = host if isinstance(host, str) and host.strip() else DEFAULTS["host"]
    cfg["allowRemote"] = raw.get("allowRemote") is True
    name = raw.get("name")
    cfg["name"] = name.strip()[:60] if isinstance(name, str) and name.strip() else DEFAULTS["name"]
    nxt = raw.get("next")
    if isinstance(nxt, dict):
        nxt = {k: v for k, v in nxt.items() if k in NEXT_KEYS and v != cfg[k]}
        if nxt:
            cfg["next"] = nxt
    return cfg


def load_config() -> dict:
    """Reads the config, or creates one with a fresh random token."""
    with _lock:
        return _load()


def _load() -> dict:
    file = config_path()
    if file.exists():
        try:
            raw = json.loads(file.read_text(encoding="utf8"))
            if isinstance(raw.get("port"), int) and isinstance(raw.get("token"), str) and len(raw["token"]) >= 16:
                return _clean(raw)
        except (OSError, ValueError):
            pass
    cfg = {"port": DEFAULT_PORT, "token": secrets.token_hex(24), **DEFAULTS}
    save_config(cfg)
    return cfg


def save_config(cfg: dict) -> None:
    with _lock:
        Path(config_dir()).mkdir(parents=True, exist_ok=True)
        path = config_path()
        # a temp file of its own for each write, so two writers never trip over one another
        fd, tmp = tempfile.mkstemp(dir=config_dir(), prefix="config.", suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf8") as f:
                f.write(json.dumps(cfg, indent=2))
            try:
                os.chmod(tmp, 0o600)
            except OSError:
                pass
            os.replace(tmp, path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise


def effective(cfg: dict) -> dict:
    """The settings as they will be after the next start: the saved ones with the waiting changes applied."""
    return {**{k: v for k, v in cfg.items() if k != "next"}, **cfg.get("next", {})}


def apply_next(cfg: dict) -> dict:
    """At start: the waiting port, host and remote settings become the real ones."""
    if not cfg.get("next"):
        return cfg
    cfg = effective(cfg)
    save_config(cfg)
    return cfg


def bind_host(cfg: dict) -> str:
    """Where the server listens: this computer only, unless remote access is on. With remote access on a single
    network address, the server listens on 127.0.0.1 as well (see `listen_on`), so this computer always reaches it."""
    if not cfg.get("allowRemote"):
        return "127.0.0.1"
    host = cfg.get("host") or "0.0.0.0"
    return "0.0.0.0" if host in ("127.0.0.1", "localhost") else host


def listen_on(cfg: dict) -> list[str]:
    """Every address the server listens on. 127.0.0.1 is always one of them: the app, the plugin and the CLI use it."""
    host = bind_host(cfg)
    return [host] if host in ("127.0.0.1", "0.0.0.0") else ["127.0.0.1", host]


def update_config(port=None, host=None, allow_remote=None, name=None, new_token: bool = False) -> dict:
    """Changes the server settings. Port, host and remote access wait under "next" until the server starts again;
    the name changes now, and so does a new token: the old token stops working at once."""
    with _lock:
        cfg = load_config()
        nxt = dict(cfg.get("next", {}))
        if port is not None:
            if not isinstance(port, int) or not 1024 <= port <= 65535:
                raise ValueError("The port must be a number from 1024 to 65535.")
            nxt["port"] = port
        if host is not None:
            host = str(host).strip()
            if host != "localhost":
                try:
                    ipaddress.IPv4Address(host)
                except ValueError:
                    raise ValueError("Use an IPv4 address such as 0.0.0.0 (every network) or 192.168.1.20.") from None
            nxt["host"] = host
        if allow_remote is not None:
            nxt["allowRemote"] = bool(allow_remote)
        nxt = {k: v for k, v in nxt.items() if v != cfg[k]}
        cfg.pop("next", None)
        if nxt:
            cfg["next"] = nxt
        if name is not None:
            cfg["name"] = str(name).strip()[:60] or DEFAULTS["name"]
        if new_token:
            cfg["token"] = secrets.token_hex(24)
        save_config(cfg)
        return cfg
