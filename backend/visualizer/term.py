"""Real terminals: a shell on a pseudo terminal, so programs that draw, ask or need Ctrl+C work as they do in any other
terminal. What a shell prints goes to the windows that follow the stream; the last part is kept for a window that opens later."""

from __future__ import annotations

import codecs
import os
import shutil
import signal
import subprocess
import threading
import time
from pathlib import Path
from typing import Optional

from .events import new_id, problem

KEEP = 200_000  # characters a new window gets to see
MAX_OPEN = 12

_terms: dict = {}
_lock = threading.Lock()


class TermProblem(Exception):
    def __init__(self, p: dict, status: int = 400):
        super().__init__(p["what"])
        self.problem, self.status = p, status


def shell() -> list:
    if os.name == "nt":
        return [shutil.which("pwsh") or shutil.which("powershell") or os.environ.get("COMSPEC") or "cmd.exe"]
    mine = os.environ.get("SHELL") or ""
    return [mine if mine and os.access(mine, os.X_OK) else shutil.which("bash") or "/bin/sh"]


def _env() -> dict:
    from . import toolbox

    env = {k: v for k, v in os.environ.items() if not k.startswith("CV_")}
    return {**toolbox.env(env), "TERM": "xterm-256color", "COLORTERM": "truecolor", "TERM_PROGRAM": "Codeville"}


class _Posix:
    def __init__(self, cwd: str, cols: int, rows: int):
        import pty

        self.fd, slave = pty.openpty()
        name = os.ttyname(slave)
        self.resize(cols, rows)
        # The first program in a new session that opens a terminal owns it. Ctrl+C and job control need that.
        self.proc = subprocess.Popen(["/bin/sh", "-c", 'exec "$0" -i <"$1" >"$1" 2>&1', *shell(), name], cwd=cwd, env=_env(), start_new_session=True,
                                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self._slave: Optional[int] = slave
        self._text = codecs.getincrementaldecoder("utf-8")("replace")

    def read(self) -> str:
        import select

        while True:
            ready, _, _ = select.select([self.fd], [], [], 0.2)
            if ready:
                try:
                    data = os.read(self.fd, 65536)
                except OSError:
                    data = b""
                if not data:
                    raise EOFError
                return self._text.decode(data)
            if self.proc.poll() is not None:
                raise EOFError

    def write(self, text: str) -> None:
        data = text.encode("utf-8")
        while data:
            data = data[os.write(self.fd, data):]

    def resize(self, cols: int, rows: int) -> None:
        import fcntl
        import struct
        import termios

        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

    def busy(self) -> Optional[bool]:
        """A program runs in the shell. The shell itself has the terminal again when it is over."""
        try:
            return os.tcgetpgrp(self.fd) != self.proc.pid
        except OSError:
            return None

    def close(self) -> None:
        if self.proc.poll() is None:
            for sig in (signal.SIGHUP, signal.SIGKILL):
                try:
                    os.killpg(self.proc.pid, sig)
                except OSError:
                    break
                try:
                    self.proc.wait(1.5)
                    break
                except subprocess.TimeoutExpired:
                    pass

    def end(self) -> Optional[int]:
        try:
            code = self.proc.wait(2)
        except subprocess.TimeoutExpired:
            code = None
        for fd in (self.fd, self._slave):
            if fd is not None:
                os.close(fd)
        return code


class _Windows:
    def __init__(self, cwd: str, cols: int, rows: int):
        from winpty import PtyProcess

        self.proc = PtyProcess.spawn(shell(), cwd=cwd, env=_env(), dimensions=(rows, cols))

    def read(self) -> str:
        return self.proc.read(65536)

    def write(self, text: str) -> None:
        self.proc.write(text)

    def resize(self, cols: int, rows: int) -> None:
        self.proc.setwinsize(rows, cols)

    def busy(self) -> Optional[bool]:
        return None  # Windows does not say

    def close(self) -> None:
        self.proc.terminate(force=True)

    def end(self) -> Optional[int]:
        return self.proc.exitstatus


class Term:
    def __init__(self, cwd: str, cols: int, rows: int, hub):
        self.id, self.cwd, self.name, self.hub = new_id("term"), cwd, Path(shell()[0]).stem, hub
        self.text, self.n, self.ended = "", 0, False
        self._io = threading.Lock()
        try:
            self.pty = (_Windows if os.name == "nt" else _Posix)(cwd, cols, rows)
        except ImportError:
            raise TermProblem(problem("The terminal needs one more package", ["pywinpty is not installed for the Codeville Server"], "Run: pip install pywinpty")) from None
        except OSError as err:
            raise TermProblem(problem("Could not start a terminal", [err.strerror or str(err)], "Check that your shell is installed.")) from None
        threading.Thread(target=self._follow, daemon=True, name=self.id).start()

    def _say(self, data: str, **more) -> None:
        with self._io:
            self.n += 1
            self.text = (self.text + data)[-KEEP:]
            self.hub.terminal({"term": self.id, "n": self.n, "data": data, **more})

    def _follow(self) -> None:
        while True:
            try:
                data = self.pty.read()
            except (EOFError, OSError, ValueError):
                break
            if data:
                self._say(data)
                # A program that prints without end must not fill the memory faster than the windows can draw.
                late = time.monotonic() + 2
                while self.hub.behind > 400 and time.monotonic() < late:
                    time.sleep(0.02)
        code = self.pty.end()
        self.ended = True
        with _lock:
            _terms.pop(self.id, None)
        self._say("", ended=True, code=code)

    def show(self) -> dict:
        with self._io:
            return {"id": self.id, "name": self.name, "cwd": self.cwd, "n": self.n, "text": self.text}


def open_one(cwd: str, cols: int, rows: int, hub) -> dict:
    with _lock:
        if len(_terms) >= MAX_OPEN:
            raise TermProblem(problem("That is a lot of terminals", [f"{MAX_OPEN} are open"], "Close one first."))
        t = Term(cwd, cols, rows, hub)
        _terms[t.id] = t
    return t.show()


def every(cwd: str) -> list:
    with _lock:
        mine = [t for t in _terms.values() if t.cwd == cwd]
    return [t.show() for t in mine]


def _get(tid: str) -> Term:
    t = _terms.get(tid)
    if not t:
        raise TermProblem(problem("That terminal has ended", [], "Open a new one."), 404)
    return t


def write(tid: str, data: str) -> None:
    t = _get(tid)
    try:
        t.pty.write(data)
    except (OSError, EOFError):
        raise TermProblem(problem("That terminal has ended", [], "Open a new one."), 404) from None


def working(tid: str) -> Optional[bool]:
    """Whether a program still runs in it. None when the system does not say."""
    return _get(tid).pty.busy()


def resize(tid: str, cols: int, rows: int) -> None:
    try:
        _get(tid).pty.resize(cols, rows)
    except OSError:
        pass


def close(tid: str) -> None:
    t = _terms.get(tid)
    if t:
        t.pty.close()


def close_all() -> None:
    for tid in list(_terms):
        close(tid)


def busy() -> bool:
    return bool(_terms)
