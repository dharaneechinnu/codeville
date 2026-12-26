"""The to-do list an agent keeps while it works, read from the tools it writes it with.

There are two kinds. `TodoWrite` (older Claude Code) and `todowrite` (OpenCode) send the whole list each time. Newer
Claude Code changes one task at a time (`TaskCreate`, `TaskUpdate`), and a task gets its number only in the answer. Both
become the same list here: [{"id", "text", "state"}], with the state "todo", "doing" or "done"."""

from __future__ import annotations

import re
from typing import Any, Optional

# Claude Code offers these to its newer models only when they are named, so the chat names them.
CLAUDE_TOOLS = ("TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet")
_WHOLE = frozenset({"TodoWrite", "todowrite"})
WRITES = _WHOLE | {"TaskCreate", "TaskUpdate"}
_STATES = {"pending": "todo", "in_progress": "doing", "completed": "done"}
_GONE = frozenset({"deleted", "cancelled"})
_NUMBER = re.compile(r"Task #(\w+)")
MAX_ITEMS = 60
MAX_TEXT = 300


def _text(value: Any) -> str:
    return " ".join(value.split())[:MAX_TEXT] if isinstance(value, str) else ""


def _state(value: Any) -> str:
    return _STATES.get(value, "todo") if isinstance(value, str) else "todo"


def change(items: list, tool: str, inp: dict, answer: str = "") -> Optional[list]:
    """The list after one use of a to-do tool, or None when that did not change it. `answer` is what the tool said."""
    if tool in _WHOLE:
        if not isinstance(inp.get("todos"), list):
            return None
        rows = [t for t in inp["todos"] if isinstance(t, dict) and _text(t.get("content")) and t.get("status") not in _GONE]
        new = [{"id": str(i + 1), "text": _text(t["content"]), "state": _state(t.get("status"))} for i, t in enumerate(rows)]
    elif tool == "TaskCreate":
        number, text = _NUMBER.search(answer), _text(inp.get("subject"))
        if not number or not text:
            return None
        new = [*(t for t in items if t["id"] != number.group(1)), {"id": number.group(1), "text": text, "state": "todo"}]
    elif tool == "TaskUpdate":
        tid, status = str(inp.get("taskId") or ""), inp.get("status")
        new = [t if t["id"] != tid else {**t, "text": _text(inp.get("subject")) or t["text"], "state": _state(status) if status else t["state"]}
               for t in items if not (t["id"] == tid and status in _GONE)]
    else:
        return None
    new = new[:MAX_ITEMS]
    return None if new == items else new
