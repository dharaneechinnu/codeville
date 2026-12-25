"""Going back to how the project was before an agent worked.

Before every message in the Chat and every team run, the project's files are noted down: which files there are, and a
copy of each one that was not copied before. So a second checkpoint costs almost nothing, and it does not matter how a
file was changed: by an edit, by a command, or by hand. The copies are in the app's own folder. The project's git
repository is neither used for this nor changed by it.

What is left alone, and never copied, put back or removed: what git ignores, installed packages and build results, files
that hold secrets by their name, links, and Codeville's own notes. A file that is too big to copy is noticed, not restored.
Going back first makes a checkpoint of now. It only replaces or removes a file that this checkpoint has a copy of, so
going back can always be undone."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
import stat
import subprocess
import tempfile
import threading
import time
import zlib
from pathlib import Path
from typing import Optional

from . import activity
from .analysis.knowledge import IGNORE_DIRS
from .config import config_dir
from .events import new_id, problem
from .exe import git
from .sessions import key_of

log = logging.getLogger(__name__)

MAX_FILES = 20_000
MAX_FILE = 5_000_000
MAX_TOTAL = 500_000_000
KEEP = 50
KEEP_DAYS = 30
SKIP_DIRS = IGNORE_DIRS | {".codeville", ".pytest_cache", ".mypy_cache", ".ruff_cache"}
_SECRET = re.compile(r"^\.env(?!\.(?:example|sample|template|dist)$)(?:\..+)?$|\.(?:pem|key|p12|pfx|keystore)$|^id_(?:rsa|ed25519|ecdsa|dsa)$|^\.(?:npmrc|pypirc|netrc)$", re.I)
_ID = re.compile(r"^cp[a-z0-9]{4,40}$")
_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0

_locks: dict = {}
_guard = threading.Lock()
_pruned = {"at": 0.0}


class CheckpointProblem(Exception):
    def __init__(self, p: dict, status: int = 400) -> None:
        super().__init__(p["what"])
        self.problem, self.status = p, status


def _lock(root: str) -> threading.RLock:
    with _guard:
        return _locks.setdefault(key_of(root), threading.RLock())


def _store() -> Path:
    return Path(config_dir()) / "checkpoints"


def _home(root: str) -> Path:
    return _store() / hashlib.sha256(key_of(root).encode("utf8", "surrogatepass")).hexdigest()[:24]


# ---------- which files count ----------

def _git(root: str, *args: str) -> Optional[list]:
    try:
        r = subprocess.run([git(), "-c", "core.fsmonitor=false", "ls-files", "-z", *args], cwd=root, capture_output=True, timeout=60, creationflags=_FLAGS)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return [p for p in os.fsdecode(r.stdout).split("\0") if p] if r.returncode == 0 else None


def _walk(root: str) -> tuple:
    files, left = [], []

    def go(folder: str, rel: str) -> None:
        try:
            entries = sorted(os.scandir(folder), key=lambda e: e.name)
        except OSError:
            left.append(rel)
            return
        for e in entries:
            here = rel + e.name
            if e.is_symlink():
                left.append(here)
            elif e.is_dir(follow_symlinks=False):
                if e.name in SKIP_DIRS:
                    left.append(here + "/")
                else:
                    go(e.path, here + "/")
            else:
                files.append(here)
            if len(files) > MAX_FILES:
                return

    go(root, "")
    return files, left


def _listing(root: str, want: str = "") -> tuple:
    """(how it was listed, the files, what is left alone). `want` asks for one way only, and gives None when it fails."""
    if want != "walk":
        ours, others = _git(root, "-c"), _git(root, "-o", "--exclude-standard")
        ignored = _git(root, "-o", "-i", "--exclude-standard", "--directory")
        if ours is not None and others is not None and ignored is not None:
            left, files = set(ignored), set(ours)
            for p in others:
                part = next((i for i, x in enumerate(p.split("/")[:-1]) if x in SKIP_DIRS), None)
                if part is None:
                    files.add(p)
                else:
                    left.add("/".join(p.split("/")[: part + 1]) + "/")
            return "git", sorted(files), sorted(left)
        if want == "git":
            return "git", None, []
    files, left = _walk(root)
    return "walk", files, left


def _own(root: str) -> Optional[str]:
    """The app's folder, when it is inside this project: its keys and these copies are not the project's."""
    try:
        rel = os.path.relpath(key_of(str(config_dir())), key_of(root))
    except ValueError:  # another drive
        return None
    if rel == ".":
        return ""
    return None if rel.startswith("..") else rel.replace(os.sep, "/") + "/"


def _plain(root: str, want: str = "") -> tuple:
    """The listing, without what may not be copied."""
    mode, files, left = _listing(root, want)
    if files is None:
        return mode, None, []
    own, keep, left = _own(root), {}, set(left)
    for p in files:
        if _SECRET.search(p.rsplit("/", 1)[-1]) or p.startswith(".codeville/") or (own is not None and os.path.normcase(p).replace(os.sep, "/").startswith(own)):
            left.add(p)
            continue
        try:
            st = os.lstat(os.path.join(root, p))
        except (OSError, ValueError):
            continue
        if stat.S_ISREG(st.st_mode):
            keep[p] = st
        else:
            left.add(p.rstrip("/") + ("/" if stat.S_ISDIR(st.st_mode) else ""))
    return mode, keep, sorted(left)


def _is_left(path: str, left: list) -> bool:
    return any(path == x or (x.endswith("/") and path.startswith(x)) or x == "" for x in left)


# ---------- the copies ----------

def _object(home: Path, sha: str) -> Path:
    return home / "objects" / sha[:2] / sha[2:]


def _write(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=target.parent, prefix="new")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, target)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def _keep(home: Path, data: bytes) -> str:
    sha = hashlib.sha256(data).hexdigest()
    target = _object(home, sha)
    if not target.exists():
        _write(target, zlib.compress(data, 1))
    return sha


def _copy(home: Path, sha: str) -> bytes:
    data = zlib.decompress(_object(home, sha).read_bytes())
    if hashlib.sha256(data).hexdigest() != sha:
        raise OSError("the kept copy is damaged")
    return data


def _ids(home: Path) -> list:
    """Newest first."""
    try:
        found = [(p.stat().st_mtime_ns, p.name[:-5]) for p in home.glob("cp*.json")]
    except OSError:
        return []
    return [i for _, i in sorted(found, reverse=True)]


def _load(home: Path, cid: str) -> dict:
    if _ID.match(cid or ""):
        try:
            return json.loads(zlib.decompress((home / f"{cid}.json").read_bytes()))
        except (OSError, ValueError, zlib.error):
            pass
    raise CheckpointProblem(problem("That checkpoint is not here any more", [f"Codeville keeps the last {KEEP} of a project, for {KEEP_DAYS} days"], "Pick a later message, or go back with git."), 404)


def _same(entry: list, st: os.stat_result, taken: int) -> bool:
    """Not touched since: same size and times, and not so fresh that a second change could have the same time."""
    return entry[1:4] == [st.st_size, st.st_mtime_ns, st.st_ctime_ns] and st.st_mtime_ns < taken - 2_000_000_000


# ---------- making one ----------

def take(root: str, title: str, kind: str = "chat", alone: Optional[list] = None) -> dict:
    """Notes how the project is now, without what is in `alone`. Raises CheckpointProblem when that is not possible; the agent can still work."""
    home = _home(root)
    with _lock(root):
        try:
            taken = time.time_ns()
            mode, files, left = _plain(root)
            if alone:
                files, left = {p: s for p, s in files.items() if not _is_left(p, alone)}, sorted({*left, *alone})
            if len(files) > MAX_FILES:
                raise CheckpointProblem(problem("Codeville cannot take you back to here", [f"This folder has more than {MAX_FILES:,} files that git does not ignore"], "Add what is not yours to .gitignore, or open a smaller folder."))
            if sum(s.st_size for s in files.values() if s.st_size <= MAX_FILE) > MAX_TOTAL:
                raise CheckpointProblem(problem("Codeville cannot take you back to here", [f"The files here are more than {MAX_TOTAL // 1_000_000} MB together"], "Add big files to .gitignore, or open a smaller folder."))
            old: dict = {"files": {}, "ns": 0}
            for cid in _ids(home)[:1]:
                try:
                    old = _load(home, cid)
                except CheckpointProblem:
                    pass
            out = {}
            for p, st in files.items():
                was = old["files"].get(p)
                facts = [st.st_size, st.st_mtime_ns, st.st_ctime_ns, stat.S_IMODE(st.st_mode)]
                if st.st_size > MAX_FILE:
                    out[p] = [None, *facts]
                elif was and was[0] and _same(was, st, old["ns"]) and _object(home, was[0]).exists():
                    out[p] = [was[0], *facts]
                else:
                    try:
                        out[p] = [_keep(home, Path(root, p).read_bytes()), *facts]
                    except (FileNotFoundError, PermissionError):
                        if Path(root, p).exists():
                            left.append(p)
            c = {"id": new_id("cp"), "title": " ".join(title.split())[:80], "kind": kind, "ts": taken // 1_000_000, "ns": taken, "root": str(root), "mode": mode, "files": out, "left": left}
            _write(home / f"{c['id']}.json", zlib.compress(json.dumps(c).encode("utf8"), 1))
        except OSError as err:
            raise CheckpointProblem(problem("Codeville cannot take you back to here", [err.strerror or str(err)], "Check that the disk has room.")) from None
    if len(_ids(home)) > KEEP + 10 or time.time() - _pruned["at"] > 86400:
        _pruned["at"] = time.time()
        threading.Thread(target=prune, daemon=True).start()
    return c


def before(hub, root: str, title: str, kind: str = "chat", plan: bool = False) -> Optional[str]:
    """A checkpoint for work that is about to start; `plan` marks a message that only asks for a plan. The work goes on without one when it cannot be made."""
    try:
        cid, why = take(root, title, kind)["id"], ""
    except CheckpointProblem as err:
        cid, why = None, f"{err.problem['why'][0]}. {err.problem['next']}"
    except Exception:  # noqa: BLE001 - this is the safety net, not the work
        log.exception("no checkpoint")
        cid, why = None, "The log of Codeville Server says more."
    if kind == "chat":
        hub.push({"type": "checkpoint", "source": "app", "checkpoint": cid or "", "title": " ".join(title.split())[:80], **({"why": why} if why else {}), **({"plan": True} if plan else {})})
    return cid


def listing(root: str) -> list:
    home, out = _home(root), []
    for cid in _ids(home):
        try:
            c = _load(home, cid)
        except CheckpointProblem:
            continue
        out.append({k: c[k] for k in ("id", "title", "kind", "ts")})
    return out


# ---------- going back ----------

def _compare(root: str, home: Path, c: dict) -> list:
    """What is different now: [{path, op, kept}]. op says what going back does: change, bring, remove."""
    out, sure = [], c["files"]
    for p, was in sure.items():
        full = os.path.join(root, p)
        try:
            st = os.lstat(full)
        except (OSError, ValueError):
            out.append({"path": p, "op": "bring", "kept": bool(was[0])})
            continue
        if stat.S_ISREG(st.st_mode) and (_same(was, st, c["ns"]) or (was[0] is None and was[1:3] == [st.st_size, st.st_mtime_ns])):
            continue
        if stat.S_ISREG(st.st_mode) and was[0] and st.st_size == was[1]:
            try:
                if hashlib.sha256(Path(full).read_bytes()).hexdigest() == was[0]:
                    continue
            except OSError:
                pass
        out.append({"path": p, "op": "change", "kept": bool(was[0])})
    _, now, _ = _plain(root, c["mode"])
    lower = {p.casefold(): p for p in sure}
    for p in now or {}:
        if p in sure or _is_left(p, c["left"]):
            continue
        twin = lower.get(p.casefold())  # the same file under another spelling, where the system does not tell them apart
        if twin:
            try:
                if os.path.samefile(os.path.join(root, p), os.path.join(root, twin)):
                    continue
            except OSError:
                pass
        out.append({"path": p, "op": "remove", "kept": now[p].st_size <= MAX_FILE})
    return sorted(out, key=lambda f: f["path"])


def look(root: str, cid: str) -> dict:
    home = _home(root)
    with _lock(root):
        c = _load(home, cid)
        return {**{k: c[k] for k in ("id", "title", "kind", "ts")}, "files": _compare(root, home, c)}


def _inside(root: str, path: str) -> bool:
    """The folder a file goes into is really inside the project, also when an agent made a link of a folder on the way."""
    top, up = Path(root).resolve(), Path(root, path).parent
    while not up.exists() and up != up.parent:
        up = up.parent
    here = up.resolve()
    return here == top or top in here.parents


def _busy(root: str) -> bool:
    here = key_of(root)
    for r in activity.show()["running"]:
        there = key_of(r["root"])
        if there == here or there.startswith(here + os.sep) or here.startswith(there + os.sep):
            return True
    return False


def back(root: str, cid: str, only: Optional[list], hub) -> dict:
    """Puts files back. `only` names the ones to put back; None is all of them."""
    home = _home(root)
    with _lock(root):
        if _busy(root):
            raise CheckpointProblem(problem("An agent is working in this project", ["It would go on with files that change under it"], "Wait for it to finish, or stop it, then go back."), 409)
        c = _load(home, cid)
        wanted = [f for f in _compare(root, home, c) if only is None or f["path"] in set(only)]
        if not wanted:
            return {"files": [], "left": [], "undo": ""}
        now = take(root, f"Before going back to: {c['title']}", "back", c["left"])
        done, left = [], []
        for f in sorted(wanted, key=lambda f: f["op"] != "remove"):  # a new file can stand where a folder was
            p, full = f["path"], Path(root, f["path"])
            try:
                if not _inside(root, p):
                    raise OSError("its folder is a link to somewhere else now")
                there = os.path.lexists(full)
                if there and not (now["files"].get(p) or [None])[0]:
                    raise OSError("it is too big, or not a plain file, so this could not be undone")
                if f["op"] == "remove":
                    full.unlink(missing_ok=True)
                    up = full.parent
                    while up != Path(root) and up != up.parent and not any(up.iterdir()):
                        up.rmdir()
                        up = up.parent
                else:
                    sha, mode = c["files"][p][0], c["files"][p][4]
                    if not sha:
                        raise OSError("it was too big to keep a copy")
                    _write(full, _copy(home, sha))
                    os.chmod(full, mode)
                done.append(f)
            except (OSError, zlib.error) as err:
                left.append({"path": p, "why": getattr(err, "strerror", None) or str(err)})
        if done:
            _write(home / "news.json", json.dumps({"title": c["title"], "files": [f["path"] for f in done][:40], "more": max(0, len(done) - 40)}).encode("utf8"))
    for f in done[:200]:
        hub.push({"type": "file.change", "source": "app", "path": f["path"], "op": {"remove": "delete", "bring": "create"}.get(f["op"], "edit"), "quiet": True})
    if done:
        hub.push({"type": "checkpoint.back", "source": "app", "title": c["title"], "files": len(done), "undo": now["id"]})
    return {"files": done, "left": left, "undo": now["id"] if done else ""}


def news(root: str) -> str:
    """Told once to the next agent: otherwise it goes on believing that its changes are there."""
    path = _home(root) / "news.json"
    try:
        n = json.loads(path.read_text(encoding="utf8"))
        path.unlink()
    except (OSError, ValueError):
        return ""
    more = f" and {n['more']} more" if n["more"] else ""
    return f"The person put these files back to how they were at an earlier point: {', '.join(n['files'])}{more}. Read them again before you change them."


# ---------- cleaning up ----------

def prune() -> None:
    """Drops old checkpoints of every project, and the copies nothing needs any more."""
    limit = time.time() - KEEP_DAYS * 86400
    try:
        homes = [h for h in _store().iterdir() if h.is_dir()]
    except OSError:
        return
    for home in homes:
        ids, root = _ids(home), None
        try:
            for cid in ids[:1]:
                root = _load(home, cid)["root"]
        except CheckpointProblem:
            continue
        if root is None:
            continue
        with _lock(root):
            _prune(home, limit)


def _prune(home: Path, limit: float) -> None:
    keep, used = 0, set()
    drop = []
    for i, cid in enumerate(_ids(home)):
        path = home / f"{cid}.json"
        if i >= KEEP or path.stat().st_mtime < limit:
            drop.append(path)
            continue
        try:
            used |= {f[0] for f in _load(home, cid)["files"].values() if f[0]}
        except CheckpointProblem:
            return  # unreadable: better keep a copy too many
        keep += 1
    for path in drop:
        path.unlink(missing_ok=True)
    if not keep:
        shutil.rmtree(home, ignore_errors=True)
        return
    for folder in (home / "objects").glob("??"):
        for f in folder.iterdir():
            if folder.name + f.name not in used:
                f.unlink(missing_ok=True)
