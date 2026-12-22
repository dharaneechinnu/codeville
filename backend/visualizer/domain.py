"""The project's domain pack: what the business means, so the whole team speaks its language.

    .codeville/domain/brief.md      what the project is, who uses it, laws it follows
    .codeville/domain/rules.md      what must always or never happen
    .codeville/domain/glossary.md   the project's own words
    .codeville/domain/checks.md     what must always be tested
    .codeville/domain/pack.json     name, version, and what the Domain Expert wants to add (waiting for your OK)

The pack is kept with the code and exported as a Claude Code skill in `.claude/skills/<slug>/SKILL.md`, so every agent,
in the team or not, uses the same rules. Agents never write the pack: the Domain Expert proposes, the person approves,
and Codeville writes.
"""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Optional

from .analysis.knowledge import IGNORE_DIRS
from .events import new_id

PACK_DIR = ".codeville/domain"
FILES = ("brief", "rules", "glossary", "checks")
TITLES = {"brief": "Brief", "rules": "Rules", "glossary": "Glossary", "checks": "Always test"}
MAX_LINE = 400
MAX_LINES = 80

# The five questions asked once, when the pack is made.
QUESTIONS = [
    {"id": "users", "q": "Who uses it?", "hint": "For example: customers, drivers, restaurant staff."},
    {"id": "data", "q": "What data is private or sensitive?", "hint": "For example: home addresses, card details, health notes."},
    {"id": "laws", "q": "Which laws or standards must it follow?", "hint": "For example: GDPR, PCI DSS, HIPAA. Leave empty if none."},
    {"id": "words", "q": "Which words have a special meaning here?", "hint": "One per line, as word: meaning. For example: Drop-off: the moment the order is handed over."},
    {"id": "never", "q": "What must never happen?", "hint": "For example: a customer sees another customer's order."},
]

# Starter packs: a guess of the domain from the project's words, and the rules most projects of that kind need.
STARTERS: dict = {
    "shop": {
        "label": "Online shop", "words": {"shop", "store", "cart", "checkout", "product", "products", "order", "orders", "catalog", "sku", "inventory", "ecommerce", "basket", "coupon", "discount"},
        "brief": ["Online shop: customers browse products, fill a cart and pay."],
        "rules": ["Prices are stored in the smallest unit (cents), never as decimals.", "An order's total is computed on the server, never trusted from the browser.", "Stock never goes below zero."],
        "glossary": ["Order: a cart that has been paid.", "SKU: one sellable variant of a product."],
        "checks": ["Pressing Pay twice creates one order.", "A discount cannot make a total negative."],
    },
    "payments": {
        "label": "Payments", "words": {"payment", "payments", "pay", "stripe", "paypal", "refund", "refunds", "invoice", "invoices", "billing", "charge", "subscription", "wallet", "ledger", "payout"},
        "brief": ["Takes or moves money for its users."],
        "rules": ["Never log card numbers or full payment tokens.", "Every charge and refund sends an idempotency key, so a retry cannot charge twice.", "Amounts are stored in the smallest unit (cents), never as decimals."],
        "glossary": ["Refund: money sent back to the card that paid."],
        "checks": ["A refund retried after a timeout refunds once.", "No log line contains a full card number."],
    },
    "health": {
        "label": "Health", "words": {"patient", "patients", "clinic", "doctor", "doctors", "appointment", "appointments", "visit", "visits", "medical", "health", "hospital", "prescription", "diagnosis", "ehr", "hipaa", "nurse"},
        "brief": ["Handles health data, which is private by law."],
        "rules": ["Never write patient names, notes or diagnoses to logs.", "Only staff can see other people's records.", "Every export or report of patient data is recorded: who, when, how many rows."],
        "glossary": ["Visit: an appointment that happened."],
        "checks": ["A patient account cannot open another patient's record."],
    },
    "education": {
        "label": "Education", "words": {"school", "student", "students", "teacher", "teachers", "grade", "grades", "mark", "marks", "course", "courses", "class", "classes", "exam", "exams", "term", "homework", "enrollment", "lesson"},
        "brief": ["School or learning app: teachers, students and often parents."],
        "rules": ["Students see only their own marks; parents only their own children's.", "A student with no marks shows \"No marks yet\", never 0."],
        "glossary": ["Term: one school period."],
        "checks": ["A student cannot open another student's report."],
    },
    "delivery": {
        "label": "Delivery", "words": {"delivery", "deliveries", "driver", "drivers", "courier", "route", "routes", "dropoff", "pickup", "eta", "restaurant", "restaurants", "tracking", "dispatch", "shipment"},
        "brief": ["Delivery app: customers order, drivers deliver."],
        "rules": ["A driver's live location is shown only to the customer of that order, and only until drop-off.", "Home addresses never appear in logs."],
        "glossary": ["Drop-off: the moment the order is handed over.", "ETA: estimated minutes to drop-off."],
        "checks": ["After drop-off, the tracking link shows nothing."],
    },
    "general": {"label": "Something else", "words": set(), "brief": [], "rules": ["Never write passwords, tokens or personal data to logs."], "glossary": [], "checks": []},
}

# ---------------------------------------------------------------------------------------------- reading and writing


def _dir(root: str | Path) -> Path:
    return Path(root) / PACK_DIR


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()[:MAX_LINE]


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:48] or "project-domain"


def _read_lines(path: Path) -> list:
    try:
        text = path.read_text(encoding="utf8")
    except OSError:
        return []
    return [_clean(m.group(1)) for m in re.finditer(r"^\s*[-*]\s+(.+)$", text, re.M) if _clean(m.group(1))]


def _meta(root: str | Path) -> dict:
    try:
        v = json.loads((_dir(root) / "pack.json").read_text(encoding="utf8"))
        return v if isinstance(v, dict) else {}
    except (OSError, ValueError):
        return {}


def load(root: str | Path) -> Optional[dict]:
    """The pack, or None when the project has none yet."""
    meta = _meta(root)
    if not meta.get("version"):
        return None
    pack = {f: _read_lines(_dir(root) / f"{f}.md") for f in FILES}
    pending = [p for p in meta.get("pending") or [] if isinstance(p, dict) and p.get("file") in FILES and p.get("text")]
    slug = slugify(str(meta.get("slug") or meta.get("name") or "project-domain"))
    return {
        "name": str(meta.get("name") or "")[:80], "slug": slug, "domain": str(meta.get("domain") or "general"),
        "version": int(meta.get("version") or 1), "files": pack, "pending": pending, "history": (meta.get("history") or [])[-20:],
        "skill": f".claude/skills/{slug}/SKILL.md", "dir": PACK_DIR,
    }


def _write(root: str | Path, files: dict, meta: dict) -> None:
    d = _dir(root)
    d.mkdir(parents=True, exist_ok=True)
    for f in FILES:
        lines = [_clean(x) for x in files.get(f) or [] if _clean(x)][:MAX_LINES]
        body = "".join(f"- {x}\n" for x in lines) or "_Nothing yet._\n"
        (d / f"{f}.md").write_text(f"# {TITLES[f]}\n\n{body}", encoding="utf8")
    (d / "pack.json").write_text(json.dumps(meta, indent=2), encoding="utf8")
    export_skill(root)


def _store(root: str | Path, files: dict, meta: dict, what: str, bump: bool = True) -> dict:
    if bump:
        meta["version"] = int(meta.get("version") or 0) + 1
    meta.setdefault("history", []).append({"version": meta["version"], "what": what[:200], "at": int(time.time() * 1000)})
    meta["history"] = meta["history"][-20:]
    _write(root, files, meta)
    return load(root)  # type: ignore[return-value]


def skill_text(pack: dict) -> str:
    """The pack as a Claude Code skill."""
    f = pack["files"]
    label = STARTERS.get(pack["domain"], STARTERS["general"])["label"]
    about = pack["name"] or label
    desc = f"Business rules, words and must-test cases for {about}. Use it for any change to this project."
    out = ["---", f"name: {pack['slug']}", f"description: {desc}", "---", "", f"# {about}", "", f"Version {pack['version']}, kept by the Codeville Domain Expert in `{PACK_DIR}/`. Change the pack there, not here.", ""]
    for key, head in (("brief", "What this project is"), ("rules", "Always follow"), ("glossary", "Words"), ("checks", "Always test")):
        if f[key]:
            out += [f"## {head}", "", *[f"- {x}" for x in f[key]], ""]
    return "\n".join(out)


def export_skill(root: str | Path) -> Optional[str]:
    pack = load(root)
    if not pack:
        return None
    target = Path(root) / pack["skill"]
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(skill_text(pack), encoding="utf8")
    return pack["skill"]


# ---------------------------------------------------------------------------------------------- detect


def _project_words(root: Path) -> tuple:
    """Words from the README, the package files and the file and folder names, and where they came from."""
    words: dict = {}

    def add(text: str, source: str) -> None:
        text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
        for w in re.split(r"[^a-z0-9]+", text.lower()):
            if w:
                words.setdefault(w, set()).add(source)

    for name in ("README.md", "README.rst", "README.txt", "README", "package.json", "pyproject.toml", "composer.json"):
        try:
            add((root / name).read_text(encoding="utf8", errors="replace")[:40_000], name)
        except OSError:
            pass
    seen = 0
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in IGNORE_DIRS and not d.startswith(".")]
        for n in dirnames + filenames:
            add(n.rsplit(".", 1)[0], "file names")
            seen += 1
        if seen > 4000:
            break
    return words


def detect(root: str | Path) -> dict:
    """The best guess of the project's domain, how sure it is, and the words that made it think so."""
    words = _project_words(Path(root))
    scores = []
    for sid, s in STARTERS.items():
        hits = sorted(w for w in s["words"] if w in words)
        weight = sum(2 if "README.md" in words[w] or "README" in words[w] else 1 for w in hits)
        scores.append((weight, sid, hits))
    scores.sort(key=lambda x: -x[0])
    best, sid, hits = scores[0]
    if best == 0:
        return {"domain": "general", "label": STARTERS["general"]["label"], "confidence": "low", "evidence": [], "also": []}
    second = scores[1][0]
    confidence = "high" if best >= 6 and best >= 2 * second else "medium" if best >= 3 else "low"
    also = [{"domain": x[1], "label": STARTERS[x[1]]["label"]} for x in scores[1:3] if x[0] >= max(2, best // 2)]
    return {"domain": sid, "label": STARTERS[sid]["label"], "confidence": confidence, "evidence": hits[:8], "also": also}


def starters() -> list:
    return [{"id": k, "label": v["label"], "rules": v["rules"]} for k, v in STARTERS.items()]


# ---------------------------------------------------------------------------------------------- make, change, learn


def setup(root: str | Path, domain: str, answers: dict, name: str = "") -> dict:
    """Makes the pack from a starter and the five answers. Replaces an existing pack only when asked to (the view)."""
    s = STARTERS.get(domain) or STARTERS["general"]
    a = {k: _clean(answers.get(k, "")) for k in ("users", "data", "laws", "never")}
    files = {f: list(s[f]) for f in FILES}
    if a["users"]:
        files["brief"].append(f"Used by: {a['users']}.".replace("..", "."))
    if a["laws"]:
        files["brief"].append(f"Must follow: {a['laws']}.".replace("..", "."))
    if a["data"]:
        files["rules"].append(f"Private data, never in logs or error messages: {a['data']}.".replace("..", "."))
    if a["never"]:
        files["rules"].append(f"Must never happen: {a['never']}.".replace("..", "."))
        files["checks"].append(f"Prove this cannot happen: {a['never']}.".replace("..", "."))
    for line in str(answers.get("words") or "").splitlines():
        if _clean(line):
            files["glossary"].append(_clean(line))
    name = _clean(name)[:80] or s["label"]
    meta = {"name": name, "slug": slugify(name), "domain": domain if domain in STARTERS else "general", "version": 0, "pending": [], "history": []}
    return _store(root, files, meta, "Made from the starter pack and your answers")


def save(root: str | Path, files: dict, what: str = "Edited by you") -> dict:
    """The person's own edit of the pack's files."""
    pack = load(root)
    if not pack:
        raise ValueError("This project has no domain pack yet")
    new = {f: [x for x in (files.get(f) if isinstance(files.get(f), list) else pack["files"][f]) if isinstance(x, str)] for f in FILES}
    return _store(root, new, _meta(root), what)


def propose(root: str | Path, items: list, source: str) -> list:
    """Adds what the Domain Expert (or the person) wants to add, to wait for approval. Returns the new pending items."""
    if not load(root):
        return []
    meta = _meta(root)
    pending = [p for p in meta.get("pending") or [] if isinstance(p, dict)]
    have = {(p.get("file"), _clean(p.get("text")).lower()) for p in pending}
    files = load(root)["files"]  # type: ignore[index]
    have |= {(f, x.lower()) for f in FILES for x in files[f]}
    out = []
    for it in items[:12]:
        if not isinstance(it, dict):
            continue
        f, text = it.get("file"), _clean(it.get("text"))
        if f not in FILES or not text or (f, text.lower()) in have:
            continue
        p = {"id": new_id("learn"), "file": f, "text": text, "why": _clean(it.get("why"))[:200], "from": source[:80]}
        pending.append(p)
        have.add((f, text.lower()))
        out.append(p)
    meta["pending"] = pending[-30:]
    (_dir(root) / "pack.json").write_text(json.dumps(meta, indent=2), encoding="utf8")
    return out


def decide(root: str | Path, approve: list, reject: list) -> dict:
    """Saves the approved proposals into the pack (one new version) and drops the rejected ones."""
    pack = load(root)
    if not pack:
        raise ValueError("This project has no domain pack yet")
    meta = _meta(root)
    files = pack["files"]
    taken = []
    keep = []
    for p in pack["pending"]:
        if p["id"] in approve:
            files[p["file"]].append(p["text"])
            taken.append(p)
        elif p["id"] not in reject:
            keep.append(p)
    meta["pending"] = keep
    if not taken:
        (_dir(root) / "pack.json").write_text(json.dumps(meta, indent=2), encoding="utf8")
        return load(root)  # type: ignore[return-value]
    what = "Learned: " + "; ".join(p["text"][:60] for p in taken[:3]) + ("…" if len(taken) > 3 else "")
    return _store(root, files, meta, what)


# ---------------------------------------------------------------------------------------------- for the team


def context(root: str | Path, limit: int = 6000) -> str:
    """The pack as every agent of the team reads it."""
    pack = load(root)
    if not pack:
        return ""
    f = pack["files"]
    parts = [f"The project's domain pack (version {pack['version']}). Follow it; it was approved by the person."]
    for key, head in (("brief", "What this project is"), ("rules", "Rules: always follow"), ("glossary", "Words and what they mean here"), ("checks", "Always test")):
        if f[key]:
            parts.append(f"{head}:\n" + "\n".join(f"- {x}" for x in f[key]))
    return "\n\n".join(parts)[:limit]


_STOP = {"the", "a", "an", "and", "or", "is", "are", "to", "of", "in", "on", "for", "it", "its", "be", "by", "with", "never", "always", "only", "not", "no",
         "that", "this", "from", "as", "at", "can", "must", "one", "who", "what", "when", "their", "they", "them", "than", "then", "into", "out", "own"}


def touches(root: str | Path, request: str) -> list:
    """The pack's words that the request uses. When there are some, the Domain Expert joins the team."""
    pack = load(root)
    if not pack:
        return []
    words = set(re.split(r"[^a-z0-9]+", request.lower())) - _STOP
    vocab: set = set()
    for f in ("rules", "glossary", "checks"):
        for line in pack["files"][f]:
            head = line.split(":", 1)[0] if f == "glossary" else line
            vocab |= {w for w in re.split(r"[^a-z0-9]+", head.lower()) if len(w) > 3} - _STOP
    vocab |= STARTERS.get(pack["domain"], STARTERS["general"])["words"]
    return sorted(words & vocab)
