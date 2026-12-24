"""Feature flags, and the admin who switches them.

A flag is a part of the app that can be shown or hidden for everyone who uses this Codeville Server. Every flag is off
until the admin turns it on. People who use the app can read the flags with the normal token; changing one needs the
admin key, which is a separate secret, so sharing a server does not share its admin portal.

The flags are kept in features.json and the admin key in admin.json, both in the config folder.
"""

from __future__ import annotations

import json
import os
import secrets
import tempfile
import threading
import time
from pathlib import Path

from .config import config_dir

FLAGS: dict = {
    "visualizer": {
        "label": "Code visualizer",
        "about": "The 3D town and the user flow: one house per feature, one block per file, live while the agent works.",
    },
    "testVisualizer": {
        "label": "Test visualizer",
        "about": "The test walk-through: a shopper walks the test steps and stops at the one that fails.",
    },
}
_lock = threading.Lock()


def _file() -> Path:
    return Path(config_dir()) / "features.json"


def _admin_file() -> Path:
    return Path(config_dir()) / "admin.json"


def _load(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.stem, suffix=".tmp")  # readable only by this user
    with os.fdopen(fd, "w", encoding="utf8") as f:
        json.dump(data, f, indent=2)
    os.replace(tmp, path)


def flags() -> dict:
    """{flag: on}. Anything but a saved `true` is off."""
    saved = _load(_file()).get("flags")
    saved = saved if isinstance(saved, dict) else {}
    return {k: saved.get(k) is True for k in FLAGS}


def describe() -> list:
    """The flags as the admin portal shows them."""
    now = flags()
    changed = _load(_file()).get("changed")
    changed = changed if isinstance(changed, dict) else {}
    return [{"id": k, **v, "on": now[k], "changed": changed.get(k)} for k, v in FLAGS.items()]


def set_flag(flag: str, on: bool) -> dict:
    if flag not in FLAGS:
        raise ValueError(f"There is no feature called {flag!r}.")
    if not isinstance(on, bool):
        raise ValueError("Send `on` as true or false.")
    with _lock:
        data = _load(_file())
        now = {**flags(), flag: on}
        changed = data.get("changed") if isinstance(data.get("changed"), dict) else {}
        _save(_file(), {"flags": now, "changed": {**changed, flag: int(time.time() * 1000)}})
    return now


def admin_key(new: bool = False) -> str:
    """The key that opens the admin portal. Made the first time it is asked for."""
    with _lock:
        key = _load(_admin_file()).get("key")
        if new or not isinstance(key, str) or len(key) < 16:
            key = secrets.token_hex(24)
            _save(_admin_file(), {"key": key})
        return key
