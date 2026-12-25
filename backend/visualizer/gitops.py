"""Git actions the app can do for the user: see changes, stage, commit and push. Every call uses git itself,
with no shell, in the project folder. A failure comes back as a Problem: what broke, why, and what is next."""

from __future__ import annotations

import os
import re
import subprocess
import time
from typing import Optional

from .events import problem
from .exe import git

_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0


WINDOWS = os.name == "nt"


class GitProblem(Exception):
    def __init__(self, p: dict):
        super().__init__(p["what"])
        self.problem = p


_LOCKED = re.compile(r"[/\\]index\.lock'")


def _git(cwd: str, *args: str, timeout: int = 60) -> subprocess.CompletedProcess:
    # Without optional locks, reading the status never stands in the way of a commit at the same moment.
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_OPTIONAL_LOCKS": "0"}
    try:
        for wait in (0.1, 0.2, 0.4, 0.8, 1.5, 0):
            r = subprocess.run(
                [git(), "-c", "core.quotepath=false", *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                timeout=timeout, creationflags=_FLAGS, env=env,
            )
            # Another program, such as an agent or a terminal, is using git right now. Git did nothing yet, so wait and try again.
            if r.returncode == 0 or not _LOCKED.search(r.stderr or ""):
                return r
            time.sleep(wait)
        raise GitProblem(problem("Another git command is busy in this project", ["Git keeps its lock file, .git/index.lock"],
                                 "Wait until it is done, then try again. If nothing uses git, delete that file."))
    except FileNotFoundError as err:
        raise GitProblem(problem("Git is not installed", ["The app could not find git"], "Open a project, then Settings, Tools for projects, and press Set it up next to Git." if WINDOWS else "Install Git, then try again.")) from err
    except subprocess.TimeoutExpired as err:
        raise GitProblem(problem("Git took too long", [f"`git {args[0]}` did not finish in {timeout} seconds"], "Check your network or repository, then try again.")) from err


def _repo_or_raise(cwd: str) -> None:
    r = _git(cwd, "rev-parse", "--is-inside-work-tree", timeout=15)
    if r.returncode != 0:
        raise GitProblem(problem("This folder is not a git repository", ["There is no .git folder here"], "Run `git init` in the project, then try again."))


def branch_name(cwd: str) -> str:
    r = _git(cwd, "rev-parse", "--abbrev-ref", "HEAD", timeout=15)
    name = r.stdout.strip()
    if r.returncode != 0 or name == "HEAD":
        r2 = _git(cwd, "symbolic-ref", "--short", "HEAD", timeout=15)
        name = r2.stdout.strip() or "main"
    return name


def changes(cwd: str) -> dict:
    """Changed files with their staged state and added and removed lines."""
    _repo_or_raise(cwd)
    st = _git(cwd, "status", "--porcelain=v1", "-uall")
    files: dict = {}
    for line in st.stdout.splitlines():
        if len(line) < 4:
            continue
        x, y, path = line[0], line[1], line[3:]
        if " -> " in path:
            path = path.split(" -> ", 1)[1]
        path = path.strip('"').replace("\\", "/")
        staged = x not in (" ", "?")
        unstaged = y != " " or x == "?"
        status = "A" if x in ("A", "?") or y == "?" else "D" if "D" in (x, y) else "M"
        files[path] = {"path": path, "status": status, "staged": staged, "unstaged": unstaged, "add": 0, "del": 0}
    for args in (("diff", "--numstat"), ("diff", "--cached", "--numstat")):
        for line in _git(cwd, *args).stdout.splitlines():
            m = re.match(r"^(\d+|-)\t(\d+|-)\t(.+)$", line)
            if m and m.group(3).replace("\\", "/") in files:
                f = files[m.group(3).replace("\\", "/")]
                f["add"] += int(m.group(1)) if m.group(1) != "-" else 0
                f["del"] += int(m.group(2)) if m.group(2) != "-" else 0
    ahead = 0
    up = _git(cwd, "rev-list", "--count", "@{upstream}..HEAD", timeout=15)
    if up.returncode == 0 and up.stdout.strip().isdigit():
        ahead = int(up.stdout.strip())
    has_upstream = up.returncode == 0
    return {"branch": branch_name(cwd), "ahead": ahead, "hasUpstream": has_upstream, "files": sorted(files.values(), key=lambda f: f["path"])}


def stage(cwd: str, files: list, do_stage: bool) -> None:
    _repo_or_raise(cwd)
    if not files:
        raise GitProblem(problem("No file chosen", ["Nothing was selected"], "Pick the files to stage."))
    if do_stage:
        r = _git(cwd, "add", "--", *files)
    else:
        r = _git(cwd, "restore", "--staged", "--", *files)
        if r.returncode != 0:  # a repository with no commit yet has nothing to restore from
            r = _git(cwd, "rm", "--cached", "-q", "--", *files)
    if r.returncode != 0:
        raise GitProblem(problem("Could not change what is staged", [r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "git refused"], "Check the file names, then try again."))


LEFT_OUT = "node_modules/\n.venv/\n__pycache__/\ndist/\nbuild/\ntarget/\n.gradle/\n.expo/\n.env\n.env.*\n!.env.example\n*.log\n.DS_Store\n"


def begin(cwd: str) -> None:
    """Starts keeping versions. What is made by programs, and files with keys, stay out from the first version on."""
    if _git(cwd, "rev-parse", "--is-inside-work-tree").returncode == 0:
        return
    r = _git(cwd, "init", timeout=30)
    if r.returncode != 0:
        raise GitProblem(problem("Could not start keeping versions", [(r.stderr or "git refused").strip().splitlines()[-1]], "Check that git is installed."))
    ignore = os.path.join(cwd, ".gitignore")
    if not os.path.exists(ignore):
        with open(ignore, "w", encoding="utf-8", newline="\n") as f:
            f.write(LEFT_OUT)
    if not _git(cwd, "config", "user.email").stdout.strip():
        # Git wants a name for each version. This one stays in this project and says nothing about the person.
        _git(cwd, "config", "user.name", "Codeville")
        _git(cwd, "config", "user.email", "codeville@localhost")


def _who(cwd: str) -> list:
    """A name for the versions of a person who never told git theirs. Git refuses to save without one."""
    if _git(cwd, "config", "user.email").stdout.strip():
        return []
    return ["-c", "user.name=Codeville", "-c", "user.email=codeville@localhost"]


def commit(cwd: str, message: str, simple: bool = False) -> dict:
    """`simple` is "Save my work" of the vibe coder mode, where nobody is asked for a git name."""
    _repo_or_raise(cwd)
    message = message.strip()
    if not message:
        raise GitProblem(problem("Commit needs a message", ["The message is empty"], "Write what changed in one line."))
    staged = _git(cwd, "diff", "--cached", "--name-only").stdout.split()
    if not staged:
        raise GitProblem(problem("Nothing staged", ["No file is staged"], "Press + on a file, or Stage all."))
    r = _git(cwd, *(_who(cwd) if simple else []), "commit", "-m", message)
    if r.returncode != 0:
        why = (r.stderr or r.stdout).strip().splitlines()
        nxt = "Set your name and email with `git config user.name` and `git config user.email`, then try again." if "user.email" in (r.stderr + r.stdout) or "tell me who you are" in (r.stderr + r.stdout).lower() else "Read the message, fix it, then try again."
        raise GitProblem(problem("The commit failed", [why[0] if why else "git refused"], nxt))
    h = _git(cwd, "rev-parse", "--short", "HEAD").stdout.strip()
    return {"hash": h, "branch": branch_name(cwd), "files": len(staged), "message": message}


def push(cwd: str, set_upstream: bool = False) -> dict:
    _repo_or_raise(cwd)
    branch = branch_name(cwd)
    args = ["push", "-u", "origin", branch] if set_upstream else ["push"]
    r = _git(cwd, *args, timeout=120)
    if r.returncode == 0:
        return {"branch": branch, "commits": max(1, changes(cwd)["ahead"] or 1)}
    err = (r.stderr or r.stdout).strip()
    low = err.lower()
    if "no upstream branch" in low or "has no upstream" in low:
        raise GitProblem(problem("This branch is not on the server yet", [f"{branch} has no upstream branch"], f"Push and set the upstream: origin/{branch}.", file=None))
    if "protected branch" in low or "gh006" in low or "remote rejected" in low and "protected" in low:
        raise GitProblem(problem("Push blocked", [f"{branch} is protected on the server"], "Push a feature branch instead, for example feature/checkout."))
    if "does not appear to be a git repository" in low or "no configured push destination" in low or "no such remote" in low:
        raise GitProblem(problem("There is no remote to push to", ["This repository has no `origin`"], "Add one with `git remote add origin <url>`, then try again."))
    if "rejected" in low and ("non-fast-forward" in low or "fetch first" in low):
        raise GitProblem(problem("Push rejected", ["The server has commits you do not have"], "Pull first (`git pull --rebase`), then push again."))
    if "authentication" in low or "could not read username" in low or "permission denied" in low:
        raise GitProblem(problem("Git could not sign in", ["The server asked for a login"], "Sign in with Git Credential Manager or an SSH key, then try again."))
    raise GitProblem(problem("The push failed", [err.splitlines()[-1] if err else "git refused"], "Read the message, fix it, then try again."))


# ---------- what the Source control view needs beyond commit and push ----------

def _said(r: subprocess.CompletedProcess) -> str:
    lines = [x for x in (r.stderr or r.stdout).strip().splitlines() if not x.startswith("hint:")]
    return lines[-1].removeprefix("fatal: ").removeprefix("error: ") if lines else "git refused"


def _show(cwd: str, spec: str) -> Optional[str]:
    """One file as git keeps it, with its line ends. None when git has no such file there."""
    try:
        r = subprocess.run([git(), "show", "--no-textconv", spec], cwd=cwd, capture_output=True, timeout=30, creationflags=_FLAGS)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if r.returncode != 0:
        return None
    if b"\0" in r.stdout[:4096]:
        raise GitProblem(problem("That file is not text", ["Codeville shows changes of text files only"], "Open it with the program it belongs to."))
    return r.stdout.decode("utf-8", errors="replace")


def versions(cwd: str, file: str, staged: bool) -> dict:
    """The two sides of a change. Not staged: what is staged against the file on disk, which the window reads itself (`now` is None)."""
    _repo_or_raise(cwd)
    index = _show(cwd, f":./{file}")
    if staged:
        return {"was": _show(cwd, f"HEAD:./{file}") or "", "now": index or ""}
    return {"was": index if index is not None else _show(cwd, f"HEAD:./{file}") or "", "now": None}


def branches(cwd: str) -> dict:
    _repo_or_raise(cwd)
    r = _git(cwd, "for-each-ref", "--sort=-committerdate", "--format=%(refname)%09%(committerdate:relative)", "refs/heads", "refs/remotes", timeout=20)
    mine, there = [], []
    for line in r.stdout.splitlines():
        ref, _, when = line.partition("\t")
        if ref.startswith("refs/heads/"):
            mine.append({"name": ref[11:], "when": when})
        elif not ref.endswith("/HEAD"):
            there.append({"name": ref[13:], "when": when})
    have = {b["name"] for b in mine}
    return {"now": branch_name(cwd), "branches": mine, "remote": [b for b in there if b["name"].split("/", 1)[-1] not in have][:100]}


def switch(cwd: str, name: str, create: bool = False) -> dict:
    _repo_or_raise(cwd)
    name = name.strip()
    if create:
        if name.startswith("-") or _git(cwd, "check-ref-format", "--branch", name, timeout=15).returncode != 0:
            raise GitProblem(problem("That branch name cannot be used", [name[:100] or "It is empty"], "Use letters, numbers, dashes and slashes, for example feature/login."))
        r = _git(cwd, "switch", "-c", name)
    else:
        known = branches(cwd)
        if name in {b["name"] for b in known["branches"]}:
            r = _git(cwd, "switch", name)
        elif name in {b["name"] for b in known["remote"]}:
            r = _git(cwd, "switch", "--track", name)
        else:
            raise GitProblem(problem("There is no branch with that name", [name[:100]], "Pick one from the list."))
    if r.returncode != 0:
        low = r.stderr.lower()
        if "would be overwritten" in low:
            raise GitProblem(problem("Your changes are in the way", ["Some files you changed are different on that branch"], "Commit your changes first, then switch."))
        raise GitProblem(problem("Could not switch the branch", [_said(r)], "Read the message, fix it, then try again."))
    return {"branch": branch_name(cwd)}


def pull(cwd: str) -> dict:
    """Gets the server's commits, and only when nothing has to be merged by hand."""
    _repo_or_raise(cwd)
    old = _git(cwd, "rev-parse", "HEAD", timeout=15).stdout.strip()
    r = _git(cwd, "pull", "--ff-only", timeout=120)
    if r.returncode != 0:
        low = (r.stderr + r.stdout).lower()
        if "no tracking information" in low or "no such remote" in low or "no remote" in low:
            raise GitProblem(problem("This branch is not on the server yet", ["There is nothing to pull from"], "Push it first."))
        if "not possible to fast-forward" in low or "diverging" in low:
            raise GitProblem(problem("Your branch and the server's went different ways", ["Both have new commits"], "Run `git pull --rebase` in the terminal, or ask the agent in the Chat to do it."))
        if "would be overwritten" in low:
            raise GitProblem(problem("Your changes are in the way", ["The new commits change files you changed too"], "Commit your changes first, then pull."))
        if "authentication" in low or "could not read username" in low or "permission denied" in low:
            raise GitProblem(problem("Git could not sign in", ["The server asked for a login"], "Sign in with Git Credential Manager or an SSH key, then try again."))
        raise GitProblem(problem("The pull failed", [_said(r)], "Check your network, then try again."))
    n = _git(cwd, "rev-list", "--count", f"{old}..HEAD", timeout=15).stdout.strip() if old else ""
    return {"branch": branch_name(cwd), "commits": int(n) if n.isdigit() else 0}


def discard(cwd: str, files: list) -> list:
    """Puts files back to what is staged or committed, and removes new ones. The caller takes a checkpoint first."""
    _repo_or_raise(cwd)
    known = {f["path"]: f for f in changes(cwd)["files"] if f["unstaged"]}
    gone = [f for f in files if f not in known]
    if gone or not files:
        raise GitProblem(problem("That file has no changes to discard", gone[:3], "Refresh the list."))
    kept = set(_git(cwd, "ls-files", "-z", "--", *files).stdout.split("\0"))
    old = [f for f in files if f in kept]
    if old:
        r = _git(cwd, "restore", "--worktree", "--", *old)
        if r.returncode != 0:
            raise GitProblem(problem("Could not discard that", [_said(r)], "Close programs that use the file, then try again."))
    for f in files:
        if f not in kept:
            try:
                os.remove(os.path.join(cwd, f))
            except OSError as err:
                raise GitProblem(problem("Could not discard that", [err.strerror or str(err)], "Close programs that use the file, then try again.")) from None
    return files


def diff_text(cwd: str, limit: int = 24_000, leave: Optional[re.Pattern] = None) -> str:
    """The staged changes as text, or all changes when nothing is staged. Files whose name says they hold secrets stay out."""
    _repo_or_raise(cwd)
    found = changes(cwd)["files"]
    staged = [f for f in found if f["staged"]]
    names = [f["path"] for f in staged or found if not (leave and leave.search(f["path"].rsplit("/", 1)[-1]))]
    if not names:
        raise GitProblem(problem("Nothing to describe", ["There are no changes"], "Change something first."))
    text = _git(cwd, "diff", *(["--cached"] if staged else []), "--no-ext-diff", "--", *names).stdout
    new = [f["path"] for f in found if not staged and f["status"] == "A" and f["path"] in names]
    return ("\n".join(["New files: " + ", ".join(new[:50])] if new else []) + "\n" + text)[:limit]
