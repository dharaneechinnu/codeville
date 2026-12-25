"""Stops the server when nobody uses it any more. Only the extension of VS Code and Cursor asks for this: several editor
windows share one server, so none of them can stop it when it closes."""

from __future__ import annotations

import os
import threading
import time
from typing import Callable

from . import activity, runner, term
from .hub import EventHub


def in_use(hub: EventHub) -> bool:
    """A window follows the events, an agent works or waits, a command runs or a terminal is open."""
    return hub.followers > 0 or activity.busy() or term.busy() or any(not h.done.is_set() for h in list(runner._handles.values()))


def watch(hub: EventHub, minutes: float, stop: Callable[[], None]) -> threading.Thread:
    tick = asked("CV_IDLE_TICK", 15) or 15

    def loop() -> None:
        since, last = time.monotonic(), hub.last_id
        while True:
            time.sleep(tick)
            if in_use(hub) or hub.last_id != last:  # Claude Code in a terminal also counts: its events still arrive
                since, last = time.monotonic(), hub.last_id
            elif time.monotonic() - since >= minutes * 60:
                stop()
                return

    t = threading.Thread(target=loop, daemon=True, name="idle")
    t.start()
    return t


def asked(name: str, usual: float) -> float:
    try:
        return max(0.0, float(os.environ.get(name, usual)))
    except ValueError:
        return usual


def minutes_asked() -> float:
    return asked("CV_IDLE_EXIT", 0)
