"""The files of a project for the Explorer: list, make, rename and delete them, and search in them. Nothing outside the
project folder is ever touched, and what is deleted waits in Codeville's bin, so it can be put back."""

from __future__ import annotations

import json
import os
import re
import shutil
import stat
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Optional

from . import checkpoints
from .config import config_dir
from .events import new_id, problem
from .exe import git

MAX_LIST = 5000
BIN_DAYS = 30
_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
_ID = re.compile(r"^bin[A-Za-z0-9]+$")


class FileProblem(Exception):
    def __init__(self, p: dict, status: int = 400):
        super().__init__(p["what"])
        self.problem, self.status = p, status


def _failed(what: str, err: OSError) -> FileProblem:
    return FileProblem(problem(what, [err.strerror or str(err)], "Check that no other program has it open, then try again."))


def place(root: str, rel: str) -> Path:
    """Where `rel` is. The last name is not followed when it is a link, so an action on a link stays with the link."""
    base = Path(root).resolve()
    rel = rel.replace("\\", "/") if os.name == "nt" else rel
    parts = [p for p in rel.split("/") if p not in ("", ".")]
    if not parts or "\0" in rel or ".." in parts or (os.name == "nt" and any(":" in p for p in parts)):
        raise FileProblem(problem("That name cannot be used", [rel[:200] or "It is empty"], "Use a name inside the project folder."))
    if parts[0].lower() == ".git":
        raise FileProblem(problem("Git's own folder is left alone", [".git holds the project's history"], "Use Source control for git."))
    parent = base.joinpath(*parts[:-1]).resolve()
    if parent != base and base not in parent.parents:
        raise FileProblem(problem("That is outside the project folder", [rel[:200]], "Pick a place inside the project."))
    return parent / parts[-1]


def _ignored(root: Path, names: list) -> set:
    if not names:
        return set()
    try:
        r = subprocess.run([git(), "check-ignore", "-z", "--stdin"], cwd=root, input=b"\0".join(os.fsencode(n) for n in names), capture_output=True, timeout=15, creationflags=_FLAGS)
    except (OSError, subprocess.TimeoutExpired):
        return set()
    return {os.fsdecode(p) for p in r.stdout.split(b"\0") if p}


def children(root: str, rel: str = "") -> dict:
    """What is in one folder: folders first, then files, by name. Git's own folder is not shown."""
    base = Path(root).resolve()
    folder = base if not rel.strip("/") else place(root, rel).resolve()
    if folder != base and base not in folder.parents:
        raise FileProblem(problem("That is outside the project folder", [rel], "Pick a folder inside the project."))
    try:
        found = [(e.name, e.is_dir()) for e in os.scandir(folder) if e.name != ".git"]
    except OSError as err:
        raise _failed("Could not open that folder", err) from None
    found.sort(key=lambda e: (not e[1], e[0].lower()))
    lead = "" if folder == base else rel.strip("/").replace("\\", "/") + "/"
    paths = [(lead + n, n, d) for n, d in found[:MAX_LIST]]
    dim = _ignored(base, [p for p, _, _ in paths])
    return {"folder": rel, "entries": [{"path": p, "name": n, "folder": d, "ignored": p in dim} for p, n, d in paths], "more": max(0, len(found) - MAX_LIST)}


def every(root: str) -> list:
    """All files of the project, without what git ignores and installed packages."""
    return checkpoints._listing(root)[1]


def make(root: str, rel: str, folder: bool) -> None:
    p = place(root, rel)
    if os.path.lexists(p):
        raise FileProblem(problem("That name is taken", [rel], "Pick another name."), 409)
    try:
        if folder:
            p.mkdir(parents=True)
        else:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.open("x").close()
    except OSError as err:
        raise _failed("Could not make that", err) from None


def rename(root: str, rel: str, to: str) -> None:
    a, b = place(root, rel), place(root, to)
    if not os.path.lexists(a):
        raise FileProblem(problem("That file is not there any more", [rel], "Refresh the list."), 404)
    if str(a) == str(b):  # as text: two paths that differ only in case are equal on Windows
        return
    # Only the case can change on a disk that ignores case: then the new name "exists", and is this very file.
    same = os.path.lexists(b) and a.parent == b.parent and a.name.lower() == b.name.lower() and os.path.samestat(os.lstat(a), os.lstat(b))
    if os.path.lexists(b) and not same:
        raise FileProblem(problem("That name is taken", [to], "Pick another name."), 409)
    if a in b.parents:
        raise FileProblem(problem("A folder cannot go into itself", [to], "Pick another place."))
    try:
        b.parent.mkdir(parents=True, exist_ok=True)
        os.rename(a, b)
    except OSError as err:
        raise _failed("Could not rename that", err) from None


# ---------- the bin ----------

def _bin() -> Path:
    return Path(config_dir()) / "bin"


def delete(root: str, rel: str) -> dict:
    p = place(root, rel)
    if not os.path.lexists(p):
        raise FileProblem(problem("That file is not there any more", [rel], "Refresh the list."), 404)
    home = _bin() / new_id("bin")
    try:
        home.mkdir(parents=True)
        (home / "from.json").write_text(json.dumps({"root": str(Path(root).resolve()), "path": rel, "at": time.time()}), encoding="utf8")
        folder = p.is_dir() and not p.is_symlink()
        shutil.move(str(p), str(home / "item"))
    except (OSError, shutil.Error) as err:
        if os.path.lexists(p):  # it is still where it was, so nothing is lost
            _remove(home)
        raise _failed("Could not delete that", err if isinstance(err, OSError) else OSError(str(err))) from None
    threading.Thread(target=prune, daemon=True).start()
    return {"undo": home.name, "folder": folder}


def undo(root: str, bid: str) -> str:
    home = _bin() / bid
    try:
        if not _ID.match(bid):
            raise OSError
        was = json.loads((home / "from.json").read_text(encoding="utf8"))
    except (OSError, ValueError):
        raise FileProblem(problem("That is not in the bin any more", [f"Deleted files are kept for {BIN_DAYS} days"], "Look in git's history."), 404) from None
    if was["root"] != str(Path(root).resolve()):
        raise FileProblem(problem("That belongs to another project", [was["root"]], "Open that project first."))
    p = place(root, was["path"])
    if os.path.lexists(p):
        raise FileProblem(problem("There is a new file with that name", [was["path"]], "Rename the new one first."), 409)
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(home / "item"), str(p))
    except (OSError, shutil.Error) as err:
        raise _failed("Could not put that back", err if isinstance(err, OSError) else OSError(str(err))) from None
    _remove(home)
    return was["path"]


def _remove(home: Path) -> None:
    def force(fn, path, _):  # git's own files are read-only, which stops Windows
        try:
            os.chmod(path, stat.S_IWRITE)
            fn(path)
        except OSError:
            pass

    shutil.rmtree(home, onerror=force)


def prune() -> None:
    try:
        for home in _bin().glob("bin*"):
            if time.time() - home.stat().st_mtime > BIN_DAYS * 86400:
                _remove(home)
    except OSError:
        pass


# ---------- search ----------

def _search(q: dict) -> dict:
    try:
        r = subprocess.run([sys.executable, "-I", str(Path(__file__).with_name("search.py"))], input=json.dumps(q).encode(), capture_output=True, timeout=20, creationflags=_FLAGS)
        out = json.loads(r.stdout)
    except subprocess.TimeoutExpired:
        raise FileProblem(problem("That search took too long", ["The pattern needs too many tries on one of the files"], "Use a simpler pattern, or name the files to look in."), 504) from None
    except (OSError, ValueError):
        raise FileProblem(problem("The search stopped", ["Its program ended early"], "Try again."), 500) from None
    if "error" in out:
        raise FileProblem(problem("That pattern is not complete", [out["error"]], "Fix the pattern, or switch off the pattern button (.*)."))
    return out


def search(root: str, q: dict) -> dict:
    return _search({**q, "root": str(Path(root).resolve()), "files": every(root)})


def replace(root: str, q: dict, only: Optional[list]) -> dict:
    """Replaces in all files, or only in `only`. A checkpoint comes first, and a file that is not in it is left alone."""
    try:
        point = checkpoints.take(root, f"Replace {q['query']} with {q['replace']}", "replace")
    except checkpoints.CheckpointProblem as err:
        raise FileProblem(err.problem, err.status) from None
    files = [p for p in every(root) if only is None or p in set(only)]
    safe = [p for p in files if (point["files"].get(p) or [None])[0]]
    out = _search({**q, "root": str(Path(root).resolve()), "files": safe})
    return {**out, "undo": point["id"] if out["files"] else "", "left": len(files) - len(safe)}
