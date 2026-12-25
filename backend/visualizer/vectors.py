"""Finding things again: by the words they use, and by what they mean when a model for that is chosen.

Meaning needs an embedding model: it turns a text into a list of numbers, and texts that mean the same get close numbers.
It can run on this computer (Ollama, LM Studio) or at a provider the person has a key for. Nobody has to have one: without
it, or when it does not answer, the search goes by words.

The numbers live in the app's own database next to the text, and are compared here. For the few thousand rows one person
collects, that takes milliseconds and needs no extra database."""

from __future__ import annotations

import json
import logging
import math
import re
import urllib.error
import urllib.request
from array import array
from collections import Counter
from typing import Callable, Optional

from . import ai
from .events import problem

log = logging.getLogger(__name__)

# A good first choice per provider. Any other name can be typed.
MODELS = {"ollama": "nomic-embed-text", "lmstudio": "text-embedding-nomic-embed-text-v1.5", "openai": "text-embedding-3-small",
          "gemini": "gemini-embedding-001", "mistral": "mistral-embed"}
BATCH = 64
MAX_FILL = 256  # how many rows one search may turn into numbers; the rest follow with the next searches
TEXT_KEPT = 2000

_STOP = frozenset("a an and are as at be by can did do does for from has have how i if in into is it its me my not of on or our so that the "
                  "their them then there these they this to us use was we what when where which who why will with you your".split())
_WORD = re.compile(r"[^\W_]+", re.U)
_CAMEL = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")


def words(text: str) -> list:
    """The words that say something, in lower case. `taxRate` and `tax_rate` both give tax and rate."""
    out = []
    for w in _WORD.findall(_CAMEL.sub(" ", text)):
        w = w.lower()
        if w in _STOP:
            continue
        out.append(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w)
    return out


def by_words(query: str, texts: list) -> list:
    """A score per text (BM25): rare words count more, long texts count less."""
    wanted = set(words(query))
    docs = [Counter(words(t)) for t in texts]
    if not wanted or not docs:
        return [0.0] * len(texts)
    n = len(docs)
    length = [sum(d.values()) for d in docs]
    mean = (sum(length) / n) or 1.0
    idf = {w: math.log(1 + (n - c + 0.5) / (c + 0.5)) for w in wanted for c in [sum(1 for d in docs if w in d)]}
    return [sum(idf[w] * d[w] * 2.2 / (d[w] + 1.2 * (0.25 + 0.75 * size / mean)) for w in wanted if w in d) for d, size in zip(docs, length)]


def _pack(numbers: list) -> bytes:
    size = math.sqrt(sum(x * x for x in numbers)) or 1.0
    return array("f", [x / size for x in numbers]).tobytes()


def _close(a: array, raw: bytes) -> Optional[float]:
    b = array("f")
    b.frombytes(bytes(raw))
    return sum(x * y for x, y in zip(a, b)) if len(a) == len(b) else None


def embed(provider: str, model: str, texts: list, timeout: float = 30) -> list:
    """The packed numbers of each text, all of length 1. Raises AIProblem in plain words."""
    p = ai.PROVIDERS.get(provider)
    if not p or p["api"] != "openai":
        raise ai.AIProblem(problem("That provider cannot search by meaning", [f"Got {provider!r}"], "Pick Ollama, or a provider with embedding models."))
    if not model:
        raise ai.AIProblem(problem("Name the embedding model", ["None is chosen"], "For Ollama, `nomic-embed-text` is a good one."))
    mine = ai.load_settings()["providers"].get(provider, {})
    key, base = mine.get("key") or "", (mine.get("baseUrl") or p["base"]).rstrip("/")
    if not base or (not key and not p.get("noKey") and not p.get("optionalKey")):
        raise ai.AIProblem(problem(f"{p['label']} is not set up", ["It has no key or address yet"], "Add it in the AI Hub first."))
    headers = {"content-type": "application/json", "user-agent": "Codeville", **({"authorization": f"Bearer {key}"} if key else {})}
    out: list = []
    for i in range(0, len(texts), BATCH):
        part = [t[:TEXT_KEPT] or " " for t in texts[i:i + BATCH]]
        req = urllib.request.Request(f"{base}/embeddings", data=json.dumps({"model": model, "input": part}).encode(), headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                rows = json.loads(r.read().decode("utf8"))["data"]
            rows = sorted(rows, key=lambda d: d.get("index", 0))
            got = [_pack([float(x) for x in d["embedding"]]) for d in rows]
            if len(got) != len(part) or not all(got):
                raise ValueError("a different number of answers")
        except urllib.error.HTTPError as e:
            raise ai.AIProblem(ai._http_problem(e.code, p["label"], model, ai._error_text(e)), 502) from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            nxt = f"Start {p['label']} on this computer, then try again." if provider in ai.LOCAL else "Check your connection, then try again."
            raise ai.AIProblem(problem(f"{p['label']} is not answering", [str(getattr(e, "reason", e))], nxt), 502) from None
        except (ValueError, KeyError, TypeError, AttributeError):
            raise ai.AIProblem(problem(f"{model} did not send back numbers", ["It may not be an embedding model"], "Pick an embedding model."), 502) from None
        out += got
    return out


def rank(query: str, rows: list, text_of: Callable, choice: Optional[dict] = None) -> tuple:
    """(rows that fit the query, best first, and "meaning" or "words"). `choice` is {"provider", "model"} or None."""
    if not rows:
        return [], "words"
    texts = [text_of(r) for r in rows]
    score = by_words(query, texts)
    how = "words"
    if choice and query.strip():
        name = f"{choice['provider']}/{choice['model']}"
        try:
            missing = [i for i, r in enumerate(rows) if r.vector is None or r.vector_model != name][:MAX_FILL]
            made = embed(choice["provider"], choice["model"], [query, *(texts[i] for i in missing)])
            for i, v in zip(missing, made[1:]):
                rows[i].vector, rows[i].vector_model = v, name
                type(rows[i]).objects.filter(pk=rows[i].pk).update(vector=v, vector_model=name)
            q = array("f")
            q.frombytes(made[0])
            top = max(score) or 1.0
            close = [_close(q, r.vector) if r.vector_model == name and r.vector is not None else None for r in rows]
            # Meaning decides; the same words push a row up, so an exact name is not lost among things that are only alike.
            best = max([c for c in close if c is not None] or [0.0])
            score = [(0.75 * c if c is not None and c > 0.6 * best else 0.0) + 0.25 * s / top for c, s in zip(close, score)]
            how = "meaning"
        except ai.AIProblem as err:
            log.warning("searching by words: %s", err.problem["what"])
    order = sorted((i for i in range(len(rows)) if score[i] > 0), key=lambda i: -score[i])
    return [rows[i] for i in order], how
