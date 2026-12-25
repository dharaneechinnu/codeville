"""The parts of Codeville that the admin can switch, for everybody or for one person.

Each part has a usual state. What people already use starts on; the two visualizers start off until the admin wants them.
A part is on for somebody when their own exception says so, and otherwise when it is on for everybody. The server refuses
what is off (see `needed`), so a switch is more than a hidden button.

The switches are kept in features.json and the admin key in admin.json, both in the config folder. People who use the app
read the switches with their normal key; changing one needs the admin key, which is a separate secret.
"""

from __future__ import annotations

import json
import os
import secrets
import tempfile
import threading
import time
from pathlib import Path
from typing import Optional

from .config import config_dir

# id: (group, name, what it is, on from the start, the calls it covers)
_ALL = [
    ("developerMode", "Ways of working", "Developer mode", "The full editor: run configurations, go to definition, Java, and VS Code or IntelliJ keys.", True, ["/api/code/"]),
    ("vibeMode", "Ways of working", "Vibe coder mode", "The simple window: say what you want, see it run, go back when it is wrong.", True, []),
    ("chat", "AI", "Chat with an agent", "Asking an AI to build or explain something in the project.", True, ["/api/agent/send"]),
    ("team", "AI", "Team", "Several agents that work like an engineering team and check their own work.", True, ["/api/team/start", "/api/team/answer"]),
    ("ownAgents", "AI", "Own agents", "Making agents with their own job, commands and skills.", True, ["/api/agents/"]),
    ("skills", "AI", "Skills", "Guides that teach every AI how this project works.", True, ["/api/skills"]),
    ("memory", "AI", "Memory", "What every AI is told at the start of a conversation.", True, ["/api/memory"]),
    ("handoff", "AI", "Handoff and saved sessions", "What a finished session leaves for the next one: notes, memories and a skill.", True, ["/api/handoff"]),
    ("suggestions", "AI", "AI in the editor", "Suggestions while typing, edits in a file, and commit messages.", True, ["/api/ai/complete", "/api/ai/edit", "/api/git/message"]),
    ("keys", "AI", "Adding keys and models", "Connecting a provider's key, a local model or an account.", True, ["POST /api/ai/settings", "/api/engines/login"]),
    ("howItWorks", "Building", "How it works", "Explains each feature and each folder of the project.", True, ["/api/explain"]),
    ("terminal", "Building", "Terminal and commands", "Real terminals, tests, builds and running the app.", True, ["/api/term", "/api/run"]),
    ("sourceControl", "Building", "Source control", "Commits, branches, push and pull.", True, ["/api/git/"]),
    ("checkpoints", "Building", "Going back", "Putting files back to how they were before an AI changed them.", True, ["/api/checkpoints/back"]),
    ("phones", "Building", "Android and iPhone", "Setting up phone emulators and running the app on them.", True, ["/api/phones"]),
    ("vscode", "Building", "VS Code and Cursor", "Using Codeville as an extension inside those editors.", True, []),
    ("visualizer", "Views", "Code visualizer", "The 3D town and the user flow: one house per feature, one block per file, live while the agent works.", False, []),
    ("testVisualizer", "Views", "Test visualizer", "The test walk-through: a shopper walks the test steps and stops at the one that fails.", False, []),
]
FLAGS: dict = {i: {"group": g, "label": n, "about": a, "usual": u} for i, g, n, a, u, _ in _ALL}
_CALLS = [(call.rpartition(" ")[0], call.rpartition(" ")[2], i) for i, *_, calls in _ALL for call in calls]
_CALLS.sort(key=lambda c: -len(c[1]))  # /api/git/message is its own thing before /api/git/ takes it
_lock = threading.Lock()


def needed(method: str, path: str) -> Optional[str]:
    """The part that a call belongs to, or nothing when it is always there."""
    for verb, start, flag in _CALLS:
        if path.startswith(start) and (not verb or verb == method):
            return flag
    return None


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


def _part(data: dict, key: str) -> dict:
    return data[key] if isinstance(data.get(key), dict) else {}


def flags() -> dict:
    """{part: on} for everybody. Anything but a saved true or false is the usual state."""
    saved = _part(_load(_file()), "flags")
    return {k: saved[k] if isinstance(saved.get(k), bool) else v["usual"] for k, v in FLAGS.items()}


def describe() -> list:
    """The parts as the admin portal shows them."""
    now, changed = flags(), _part(_load(_file()), "changed")
    return [{"id": k, **v, "on": now[k], "changed": changed.get(k)} for k, v in FLAGS.items()]


def _change(edit) -> None:
    with _lock:
        data = _load(_file())
        edit(data)
        _save(_file(), data)


def set_flag(flag: str, on: bool) -> dict:
    if flag not in FLAGS:
        raise ValueError(f"There is no feature called {flag!r}.")
    if not isinstance(on, bool):
        raise ValueError("Send `on` as true or false.")

    def edit(data: dict) -> None:
        data["flags"] = {**_part(data, "flags"), flag: on}
        data["changed"] = {**_part(data, "changed"), flag: int(time.time() * 1000)}

    _change(edit)
    return flags()


def app() -> dict:
    """The switches for the whole app. keysOnly: from another computer, only somebody with their own key gets in."""
    a = _part(_load(_file()), "app")
    return {"open": a.get("open") is not False, "message": str(a.get("message") or "")[:300], "keysOnly": a.get("keysOnly") is True,
            "address": str(a.get("address") or "")[:200]}


def set_app(**change) -> dict:
    keep = {k: v for k, v in change.items() if (k in ("open", "keysOnly") and isinstance(v, bool)) or (k in ("message", "address") and isinstance(v, str))}
    if "message" in keep:
        keep["message"] = " ".join(keep["message"].split())[:300]
    if "address" in keep:
        keep["address"] = keep["address"].strip().rstrip("/")[:200]
        if keep["address"] and not keep["address"].startswith(("https://", "http://")):
            raise ValueError("Write the address with https:// in front, for example https://192.168.1.20:4317.")
    _change(lambda data: data.update(app={**_part(data, "app"), **keep}))
    return app()


def admin_key(new: bool = False) -> str:
    """The key that opens the admin portal. Made the first time it is asked for."""
    with _lock:
        key = _load(_admin_file()).get("key")
        if new or not isinstance(key, str) or len(key) < 16:
            key = secrets.token_hex(24)
            _save(_admin_file(), {"key": key})
        return key
