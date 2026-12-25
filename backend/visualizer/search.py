"""Search and replace across the project's files. It runs as a program of its own, because a pattern that never ends would
otherwise stop the whole server: python -I search.py < {"root", "files", "query", ...} > {"files", "total", "more"}.

Only the standard library is used here, and nothing of Codeville is imported."""

from __future__ import annotations

import json
import os
import re
import sys
import time

MAX_MATCHES = 2000
MAX_BYTES = 2_000_000
SECONDS = 12
BEFORE, AROUND = 40, 160


def pattern(q: dict) -> re.Pattern:
    text = q["query"] if q.get("regex") else re.escape(q["query"])
    if q.get("word"):
        text = rf"(?<!\w)(?:{text})(?!\w)"
    return re.compile(text, 0 if q.get("case") else re.IGNORECASE)


def _glob(one: str) -> re.Pattern:
    """`src`, `*.ts`, `src/**/*.test.ts`: a name matches at any depth, a path from the project folder."""
    out, i, one = "", 0, one.strip().strip("/")
    while i < len(one):
        if one.startswith("**/", i):
            out, i = out + "(?:.*/)?", i + 3
        elif one.startswith("**", i):
            out, i = out + ".*", i + 2
        elif one[i] == "*":
            out, i = out + "[^/]*", i + 1
        elif one[i] == "?":
            out, i = out + "[^/]", i + 1
        else:
            out, i = out + re.escape(one[i]), i + 1
    return re.compile(("" if "/" in one else "(?:.*/)?") + out + "(?:/.*)?$", re.IGNORECASE)


def wanted(files: list, include: str, exclude: str) -> list:
    yes, no = ([_glob(g) for g in part.split(",") if g.strip()] for part in (include or "", exclude or ""))
    return [f for f in files if (not yes or any(g.match(f) for g in yes)) and not any(g.match(f) for g in no)]


def _lines(root: str, rel: str):
    """The file's lines with their ends, or None: too big, not text, or gone."""
    full = os.path.join(root, rel)
    try:
        if os.path.islink(full) or os.path.getsize(full) > MAX_BYTES:
            return None
        with open(full, "rb") as f:
            data = f.read()
        if b"\0" in data[:4096]:
            return None
        return re.findall(r"[^\n]*\n|[^\n]+", data.decode("utf-8"))
    except (OSError, UnicodeDecodeError):
        return None


def find(q: dict) -> dict:
    want, out, total, more, end = pattern(q), [], 0, False, time.monotonic() + SECONDS
    for rel in wanted(q["files"], q.get("include", ""), q.get("exclude", "")):
        if time.monotonic() > end or total >= MAX_MATCHES:
            more = True
            break
        hits = []
        for n, line in enumerate(_lines(q["root"], rel) or [], 1):
            line = line.rstrip("\r\n")
            for m in want.finditer(line):
                if m.end() == m.start():
                    continue
                a = max(0, m.start() - BEFORE)
                lead = line[a:m.start()]
                hits.append({"line": n, "col": m.start() + 1, "len": m.end() - m.start(),
                             "before": ("…" + lead) if a else lead.lstrip(), "hit": m.group()[:AROUND], "after": line[m.end():m.end() + AROUND]})
                total += 1
                if total >= MAX_MATCHES:
                    break
            if total >= MAX_MATCHES:
                break
        if hits:
            out.append({"path": rel, "matches": hits})
    return {"files": out, "total": total, "more": more}


def _with(text: str, regex: bool):
    """The replacement as a function. In a pattern search, $1 and $& stand for what was found, as in VS Code."""
    if not regex:
        return lambda m: text

    def put(m: re.Match) -> str:
        def one(g: re.Match) -> str:
            if g.group() == "$$":
                return "$"
            n = 0 if g.group() == "$&" else int(g.group()[1:])
            return (m.group(n) or "") if n <= (m.re.groups or 0) else g.group()

        return re.sub(r"\$(?:\$|&|\d{1,2})", one, text)

    return put


def replace(q: dict) -> dict:
    want, put, done, total = pattern(q), _with(q["replace"], bool(q.get("regex"))), [], 0
    for rel in wanted(q["files"], q.get("include", ""), q.get("exclude", "")):
        lines, here = _lines(q["root"], rel), 0
        if lines is None:
            continue
        for i, line in enumerate(lines):
            body = line.rstrip("\r\n")
            new, n = want.subn(lambda m: put(m) if m.end() > m.start() else "", body)
            if n and new != body:
                lines[i], here = new + line[len(body):], here + n
        if here:
            with open(os.path.join(q["root"], rel), "r+b") as f:  # the file keeps its rights
                f.write("".join(lines).encode("utf-8"))
                f.truncate()
            done.append(rel)
            total += here
    return {"files": done, "total": total}


def main() -> None:
    q = json.loads(sys.stdin.buffer.read())
    try:
        out = replace(q) if "replace" in q else find(q)
    except re.error as err:
        out = {"error": str(err)}
    sys.stdout.buffer.write(json.dumps(out).encode())


if __name__ == "__main__":
    main()
