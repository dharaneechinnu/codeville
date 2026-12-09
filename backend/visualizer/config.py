"""Codeville Server's own settings, kept in one small file that the desktop app and the Claude Code plugin also read.

port and token are what clients need. host, allowRemote and name are the server's own: by default it listens on this
computer only; with allowRemote on it listens on the network (every call still needs the token).
"""

from __future__ import annotations

import json
import os
import secrets
from pathlib import Path

DEFAULT_PORT = 4317
DEFAULTS = {"host": "127.0.0.1", "allowRemote": False, "name": "This computer"}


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
    return cfg


def load_config() -> dict:
    """Reads the config, or creates one with a fresh random token."""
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
    Path(config_dir()).mkdir(parents=True, exist_ok=True)
    path = config_path()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg, indent=2), encoding="utf8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, path)


def bind_host(cfg: dict) -> str:
    """Where the server listens: this computer only, unless remote access is on."""
    if not cfg.get("allowRemote"):
        return "127.0.0.1"
    host = cfg.get("host") or "0.0.0.0"
    return "0.0.0.0" if host in ("127.0.0.1", "localhost") else host


def update_config(port=None, host=None, allow_remote=None, name=None, new_token: bool = False) -> dict:
    """Changes the server settings. Port, host and remote access take effect when the server starts again."""
    cfg = load_config()
    if port is not None:
        if not isinstance(port, int) or not 1024 <= port <= 65535:
            raise ValueError("The port must be a number from 1024 to 65535.")
        cfg["port"] = port
    if host is not None:
        host = str(host).strip()
        if not host or any(c in host for c in " /\\:") and not host.startswith("["):
            raise ValueError("Use an address such as 0.0.0.0 or 192.168.1.20.")
        cfg["host"] = host
    if allow_remote is not None:
        cfg["allowRemote"] = bool(allow_remote)
    if name is not None:
        cfg["name"] = str(name).strip()[:60] or DEFAULTS["name"]
    if new_token:
        cfg["token"] = secrets.token_hex(24)
    save_config(cfg)
    return cfg
