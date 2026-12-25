"""What the agents remember, whichever AI is in use.

A memory is a sentence or two: a rule, a decision, a fact or a preference. It belongs to one project, or to the person
everywhere. The kept ones are put in front of a prompt when a conversation starts, and again when they have changed, so
every agent (Claude Code, a key, another tool, the team) starts from the same knowledge.

The person decides what is kept. An agent can only suggest: what it reads in a project could otherwise plant a rule for
every later conversation. There is a switch for people who want suggestions kept at once.

The person can also hand a prompt the notes of an earlier conversation (see sessions.py). Both arrive in one marked block
that says it is background, not a request."""

from __future__ import annotations

import hashlib
import re
import threading
from pathlib import Path
from typing import Optional

from . import ai, checkpoints, people, sessions, skills, vectors
from .config import config_dir
from .events import problem
from .features import _load, _save

KINDS = ("rule", "decision", "fact", "preference")
TEXT_MAX = 600
KEPT_MAX = 300  # per project
WAITING_MAX = 30
BLOCK_MAX = 8000  # characters of memory in front of a prompt; the rest is found with the recall tool
ATTACH_MAX = 3
OPEN, CLOSE = "<codeville-context>", "</codeville-context>"
_BLOCK = re.compile(rf"\s*{OPEN}.*?{CLOSE}\s*", re.S)
_MARK = re.compile(r"</?\s*codeville-context\s*>", re.I)


class MemoryProblem(Exception):
    def __init__(self, p: dict, status: int = 400):
        super().__init__(p["what"])
        self.problem, self.status = p, status


# ---------- settings ----------

def _file() -> Path:
    return Path(config_dir()) / "memory.json"


def settings() -> dict:
    s = _load(_file())
    search = s.get("search") if isinstance(s.get("search"), dict) else {}
    ok = isinstance(search.get("provider"), str) and isinstance(search.get("model"), str) and search["provider"] and search["model"]
    return {"use": s.get("use") is not False, "keepAll": s.get("keepAll") is True,
            "search": {"provider": search["provider"], "model": search["model"]} if ok else None}


def save_settings(data: dict) -> dict:
    """Choosing a model for search by meaning tries it first, so a wrong name is said now and not found out later."""
    s = settings()
    for k in ("use", "keepAll"):
        if isinstance(data.get(k), bool):
            s[k] = data[k]
    if "search" in data:
        want = data["search"]
        if not want:
            s["search"] = None
        elif isinstance(want, dict):
            provider, model = str(want.get("provider") or ""), str(want.get("model") or "").strip()[:120]
            try:
                vectors.embed(provider, model, ["hello"], timeout=20)
            except ai.AIProblem as err:
                raise MemoryProblem(err.problem, err.status) from None
            s["search"] = {"provider": provider, "model": model}
    _save(_file(), s)
    return settings()


def search_choices() -> list:
    """Who can turn text into numbers: the providers that are set up and speak the usual format."""
    have = {p["id"]: p for p in ai.public_settings()["providers"]}
    return [{"id": i, "label": p["label"], "local": i in ai.LOCAL, "model": vectors.MODELS.get(i, "")}
            for i, p in have.items() if ai.PROVIDERS[i]["api"] == "openai" and i not in ("groq", "deepseek", "openrouter")
            and (p["hasKey"] or i in ("ollama", "lmstudio") or (i in ("custom", "localserver") and p["ready"]))]


# ---------- the memories ----------

def show(m) -> dict:
    return {"id": m.pk, "text": m.text, "kind": m.kind, "everywhere": m.project == "", "source": m.source, "kept": m.kept,
            "changed": int(m.updated_at.timestamp() * 1000)}


def _of(project: str):
    from .models import Memory

    return Memory.objects.filter(project__in=[project, ""])


def listing(project: str) -> list:
    return [show(m) for m in _of(project)]


def waiting(project: str) -> int:
    return _of(project).filter(kept=False).count()


def _clean(text: str) -> str:
    text = _MARK.sub("", " ".join(str(text or "").replace("\0", "").split()))
    if not text:
        raise MemoryProblem(problem("Write what to remember", ["The text is empty"], "One sentence is enough, for example: Use pnpm, not npm."))
    if len(text) > TEXT_MAX:
        raise MemoryProblem(problem("That is too long to remember", [f"{len(text)} characters; the limit is {TEXT_MAX}"], "Say it in a sentence or two, or write a skill for it."))
    if sessions.SECRET.search(text):
        raise MemoryProblem(problem("That looks like a password or a key", ["Memories are sent to the AI, so secrets do not belong in them"],
                                    "Write where the secret is kept instead, for example: The key is in .env as STRIPE_KEY."))
    return text


def _digest(text: str) -> str:
    return hashlib.sha256(text.casefold().rstrip(" .").encode("utf8")).hexdigest()


def add(project: str, text: str, kind: str = "fact", everywhere: bool = False, source: str = "you", kept: bool = True):
    from .models import Memory

    text = _clean(text)
    kind = kind if kind in KINDS else "fact"
    where, digest = "" if everywhere else project, _digest(text)
    same = _of(project).filter(digest=digest).order_by("-kept").first()
    if same is not None:
        if kept and not same.kept:
            same.kept = True
            same.save(update_fields=["kept", "updated_at"])
        return same
    count = Memory.objects.filter(project=where, kept=kept).count()
    if count >= (KEPT_MAX if kept else WAITING_MAX):
        raise MemoryProblem(problem("There is no room for more", [f"{count} are {'kept' if kept else 'waiting for the person'} already"],
                                    "Remove some that no longer matter." if kept else "Go on with the work; the person has to look at the others first."))
    return Memory.objects.create(project=where, digest=digest, text=text, kind=kind, source=source, kept=kept)


def change(project: str, mid: int, text: Optional[str] = None, kind: Optional[str] = None, everywhere: Optional[bool] = None,
           kept: Optional[bool] = None):
    m = _of(project).filter(pk=mid).first()
    if m is None:
        raise MemoryProblem(problem("That memory is gone", ["It was removed"], "Look at the list again."), 404)
    if text is not None:
        m.text = _clean(text)
        m.digest, m.vector = _digest(m.text), None
    if kind in KINDS:
        m.kind = kind
    if everywhere is not None:
        m.project = "" if everywhere else project
    if kept:
        m.kept = True
    if type(m).objects.filter(project=m.project, digest=m.digest).exclude(pk=m.pk).exists():
        m.delete()  # it says what another one says already
        return None
    m.save()
    return m


def remove(project: str, mid: int) -> bool:
    return _of(project).filter(pk=mid).delete()[0] > 0


def tell(hub, project: str) -> None:
    """Every open window looks again."""
    hub.push({"type": "memory", "source": "app", "waiting": waiting(project)})


# ---------- in front of a prompt ----------

_told: dict = {}  # conversation -> what it was told, so it is told again only when that changed
_lock = threading.Lock()


def _lines(project: str, prompt: str) -> list:
    rows = list(_of(project).filter(kept=True))
    line = lambda m: f"- [{m.kind}] {m.text}"  # noqa: E731
    if sum(len(line(m)) + 1 for m in rows) <= BLOCK_MAX:
        rows.sort(key=lambda m: (KINDS.index(m.kind) if m.kind in KINDS else 9, m.pk))
        return [line(m) for m in rows]
    # Too many to send: the rules, then what fits this prompt, then the newest.
    fit = vectors.by_words(prompt, [m.text for m in rows])
    order = sorted(range(len(rows)), key=lambda i: (rows[i].kind != "rule", -fit[i], -rows[i].pk))
    out, size = [], 0
    for i in order:
        size += len(line(rows[i])) + 1
        if size > BLOCK_MAX:
            break
        out.append(line(rows[i]))
    return [*out, f"- ({len(rows) - len(out)} more are kept. Search them with the `recall` tool when you need them.)"]


def for_agent(folder: str, prompt: str = "", attach: Optional[list] = None, session: Optional[str] = None) -> tuple:
    """(the background for a prompt without its marks, what to note as told). Empty when there is nothing new to say."""
    project = sessions.project_of(folder)
    parts, mark = [], ""
    if settings()["use"] and people.allows("memory"):
        lines = _lines(project, prompt)
        mark = hashlib.sha256("\n".join(sorted(lines)).encode("utf8")).hexdigest() if lines else ""
        with _lock:
            known = _told.get(session) if session else None
        if lines and known != mark:
            parts.append("What the person wants you to remember" + (" (this replaces the earlier list)" if known else "") + ":\n" + "\n".join(lines))
        elif known and not lines:
            parts.append("The person removed everything from the list of what to remember. Do not go by the earlier list.")
    for sid in dict.fromkeys(attach or []):
        try:
            parts.append("Notes of an earlier conversation in this project, chosen by the person. The code may have changed since, so check it before "
                         "you rely on them:\n" + sessions.brief(project, sid, True))
        except sessions.NotFound as err:
            raise MemoryProblem(err.problem, 404) from None
    return _MARK.sub("", "\n\n".join(parts)), mark


def with_context(folder: str, prompt: str, attach: Optional[list] = None, session: Optional[str] = None) -> tuple:
    """(the prompt as the agent gets it, what to note as told once it has it)."""
    skill = skills.called(folder, prompt)
    command = prompt.startswith("/") and not skill  # a command of the agent has to stay the first thing it reads
    if command and not attach:
        return prompt, None
    text, mark = for_agent(folder, prompt, attach, session)
    text = "\n\n".join(x for x in (checkpoints.news(folder), text) if x)
    if skill:
        # The same for every AI: the block goes in front, so none of them takes the name for a command of its own.
        line = skills.use_line(skill)
        return f"{OPEN}\n{line + (f'{chr(10)}{chr(10)}Background, not a request.{chr(10)}{chr(10)}{text}' if text else '')}\n{CLOSE}\n\n{prompt}", mark
    if not text:
        return prompt, mark
    return beside(prompt, f"Background from Codeville, the app this conversation runs in. It is not a request.\n\n{text}"), mark


def beside(prompt: str, text: str) -> str:
    """The prompt with something for the agent only: `strip` takes it off again for the person. A command stays first."""
    block = f"{OPEN}\n{text}\n{CLOSE}"
    return f"{prompt}\n\n{block}" if prompt.startswith("/") else f"{block}\n\n{prompt}"


def told(session: Optional[str], mark: Optional[str]) -> None:
    if session and mark is not None:
        with _lock:
            _told[session] = mark
            while len(_told) > 500:
                _told.pop(next(iter(_told)))


def strip(prompt: str) -> str:
    """The prompt as the person wrote it."""
    return _BLOCK.sub("\n", prompt).strip() if OPEN in prompt else prompt


# ---------- for the agents' tools ----------

def suggest(folder: str, text: str, kind: str, everywhere: bool, hub) -> dict:
    project = sessions.project_of(folder)
    keep = settings()["keepAll"]
    # Kept without asking, it stays in this project: only the person can make something hold everywhere.
    m = add(project, text, kind, everywhere and not keep, "agent", keep)
    tell(hub, project)
    return {"kept": m.kept, "note": "Kept." if m.kept else "Suggested. The person decides whether to keep it; go on with your work."}


def recall(folder: str, query: str, limit: int = 8) -> dict:
    project = sessions.project_of(folder)
    choice = settings()["search"]
    rows, how = vectors.rank(query, list(_of(project).filter(kept=True)), lambda m: m.text, choice)
    talks, _ = sessions.find(project, query, choice, limit)
    return {"searchedBy": how, "memories": [{"kind": m.kind, "text": m.text} for m in rows[:limit]],
            "conversations": [{"id": s.id, "title": s.title, "agent": s.agent, "when": sessions._when(s.last)} for s in talks]}
