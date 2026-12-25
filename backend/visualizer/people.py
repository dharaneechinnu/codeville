"""Who uses this server, and what each of them may use.

There are no accounts. Somebody is known in one of three ways:

- owner: a program on this computer that holds the server's token. That file is readable by one person only, so all
  windows here (desktop app, browser, VS Code) are one person.
- key: somebody the admin made a key for. The key works in place of the token, and it says who they are.
- shared: a program on another computer that uses the server's token. It sends a number it made up, so people who share
  the token are counted per program. The admin can switch this way in off (`keysOnly`).

A person can use the server directly, or run Codeville on their own computer and join (see joined.py).

What is kept: a name, when they were last here, which app and version, and how many messages they sent on a day. Never
what they wrote, their keys, or anything of their projects.
"""

from __future__ import annotations

import base64
import datetime
import getpass
import hashlib
import json
import re
import secrets
import threading
import time
from collections import Counter
from typing import Optional

from . import features, gateway, joined
from .config import config_dir, load_config
from .events import problem

OWNER = "owner"
KEY = "cvp_"
ONLINE_MS = 90_000
WRITE_EVERY_MS = 60_000
MAX_SHARED = 2000
_ID = re.compile(r"[A-Za-z0-9-]{8,40}")
_lock = threading.RLock()
_known: dict = {}  # id -> Person, so that a request does not read the database again
_by_key: dict = {}  # fingerprint of a key -> id
_seen: dict = {}  # id -> when, also between two writes
_streams: Counter = Counter()  # id -> open windows
_asking = threading.local()


def _now() -> int:
    return int(time.time() * 1000)


def today() -> str:
    return datetime.date.today().isoformat()


def forget() -> None:
    """After a change in the database: read it again."""
    with _lock:
        _known.clear()
        _by_key.clear()


def _digest(key: str) -> str:
    return hashlib.sha256(key.encode("utf8")).hexdigest()


# ---------------------------------------------------------------------------------------------- who is asking

def from_afar(request) -> bool:
    """The call came through the gateway from another computer."""
    try:
        return int(request.META.get("REMOTE_PORT") or 0) in gateway.from_afar
    except ValueError:
        return False


def _owner_name() -> str:
    try:
        return getpass.getuser()[:80]
    except Exception:  # noqa: BLE001 - a service account can be without a name
        return "You"


def _load(pid: str, make: Optional[dict] = None):
    from .models import Person

    with _lock:
        p = _known.get(pid)
    if p is None:
        p = Person.objects.filter(pk=pid).first()
        if p is None and make is not None:
            if make["how"] == "shared" and Person.objects.filter(how="shared").count() >= MAX_SHARED:
                return None
            p, _ = Person.objects.get_or_create(pk=pid, defaults={"created": _now(), **make})
        if p is not None:
            with _lock:
                _known[pid] = p
    return p


def with_key(key: str):
    """The person this key was made for, or None."""
    from .models import Person

    if not key.startswith(KEY):
        return None
    d = _digest(key)
    with _lock:
        pid = _by_key.get(d)
    if pid is None:
        row = Person.objects.filter(key_digest=d, how="key").first()
        if row is None:
            return None
        pid = row.pk
        with _lock:
            _by_key[d] = pid
    return _load(pid)


def with_token(request):
    """Somebody who holds the server's own token."""
    if not from_afar(request):
        return _load(OWNER, {"how": "owner", "name": _owner_name()})
    sent = str(request.META.get("HTTP_X_CV_PERSON") or request.query_params.get("person") or "")
    return _load(f"s-{sent}", {"how": "shared", "name": ""}) if _ID.fullmatch(sent) else None


def here(p, kind: str = "") -> None:
    """They are here now. Written down at most once a minute."""
    from .models import Person, PersonDay

    now = _now()
    info = {**p.info, "app": kind} if kind and p.info.get("app") != kind else None
    with _lock:
        late = now - max(_seen.get(p.pk, 0), 0) >= WRITE_EVERY_MS
        if not late and info is None:
            return
        _seen[p.pk] = now
        p.seen = now
        if info:
            p.info = info
    if not Person.objects.filter(pk=p.pk).update(seen=now, info=p.info):
        return  # removed meanwhile
    PersonDay.objects.get_or_create(person_id=p.pk, day=today())


def again(p):
    """The same person as they are now. For a call that lasts: what the admin changes meanwhile counts, and somebody who
    was removed is as good as paused."""
    if p is None:
        return None
    now = _load(p.pk)
    if now is None:
        p.paused = True
        return p
    return now


def opened(p) -> None:
    with _lock:
        _streams[p.pk] += 1


def closed(p) -> None:
    with _lock:
        _streams[p.pk] -= 1
        if _streams[p.pk] <= 0:
            del _streams[p.pk]


def sent_message(p) -> None:
    from django.db.models import F

    from .models import PersonDay

    if p is None:
        return
    row, _ = PersonDay.objects.get_or_create(person_id=p.pk, day=today())
    PersonDay.objects.filter(pk=row.pk).update(messages=F("messages") + 1)


# ---------------------------------------------------------------------------------------------- what they may use

def decide(p) -> dict:
    """What somebody may use: the switches for everybody, then their own exceptions, then those of a server this one
    has joined. `open` is false when the whole app is off for them, and `message` says what they read then."""
    app, on = features.app(), features.flags()
    own = p.features if p is not None and isinstance(p.features, dict) else {}
    on.update({k: v for k, v in own.items() if k in on and isinstance(v, bool)})
    out = {"features": on, "open": True, "message": "", "by": ""}
    far = joined.limits()
    if far:
        out["features"] = {k: v and far["features"].get(k, True) for k, v in on.items()}
    if not app["open"]:
        out.update(open=False, message=app["message"] or "The admin has switched Codeville off for everybody for now.", by="everybody")
    elif p is not None and p.paused:
        out.update(open=False, message=p.message or "The admin has paused Codeville for you.", by="you")
    elif far and not far["open"]:
        out.update(open=False, message=far["message"], by="joined")
    return out


def asked_by(p) -> None:
    """Who the request that this thread works on is from. Jobs of the server itself have nobody."""
    _asking.person = p


def allows(part: str) -> bool:
    """Whether the person behind this request may use a part, for what happens inside a call that is allowed."""
    may = decide(getattr(_asking, "person", None))
    return may["open"] and may["features"].get(part, True)


def refusal(p, method: str, path: str, kind: str = "") -> Optional[dict]:
    """Why this call is refused, in words for the person, or None."""
    may = decide(p)
    if not may["open"]:
        return {**problem("Codeville is paused", [may["message"]], "Ask the admin of this server."), "off": "app"}
    part = "vscode" if kind == "vscode" and not may["features"]["vscode"] else features.needed(method, path)
    if part and not may["features"][part]:
        return {**problem(f"{features.FLAGS[part]['label']} is switched off", ["The admin of this server has switched it off"],
                          "Ask the admin to switch it on for you."), "off": part}
    return None


def me(p) -> dict:
    """What a window needs to know about the person in front of it."""
    may = decide(p)
    return {**may, "name": p.name if p else "", "how": p.how if p else "shared", "mode": (p.info.get("mode") if p else "") or "", "server": load_config()["name"], "joined": joined.show()}


def tell_me(p, data: dict) -> None:
    """What a window says about itself."""
    from .models import Person

    if p is None:
        return
    info = dict(p.info)
    if data.get("mode") in ("developer", "vibe"):
        info["mode"] = data["mode"]
    for k in ("version", "platform"):
        if isinstance(data.get(k), str):
            info[k] = data[k][:40]
    change: dict = {}
    if info != p.info:
        change["info"] = info
    if isinstance(data.get("name"), str) and p.how != "key":  # the admin named somebody with a key
        change["name"] = " ".join(data["name"].split())[:80]
    if change:
        Person.objects.filter(pk=p.pk).update(**change)
        for k, v in change.items():
            setattr(p, k, v)


def checked_in(p, data: dict) -> dict:
    """A Codeville on somebody's own computer says that it is there, and hears what it may use."""
    from .models import PersonDay

    tell_me(p, data)
    here(p, "own")
    try:
        n = min(100_000, max(0, int(data.get("messages") or 0)))
    except (TypeError, ValueError):
        n = 0
    row, _ = PersonDay.objects.get_or_create(person_id=p.pk, day=today())
    if n > row.messages:
        PersonDay.objects.filter(pk=row.pk).update(messages=n)
    may = decide(p)
    return {"features": may["features"], "open": may["open"], "message": may["message"], "name": p.name, "server": load_config()["name"]}


# ---------------------------------------------------------------------------------------------- the admin portal

class PeopleProblem(ValueError):
    pass


def log(text: str) -> None:
    from .models import AdminLog

    AdminLog.objects.create(ts=_now(), text=text[:400])
    old = AdminLog.objects.values_list("pk", flat=True)[1000:]
    if old:
        AdminLog.objects.filter(pk__in=list(old)).delete()


def _online(pid: str, seen: int) -> bool:
    return _streams.get(pid, 0) > 0 or _now() - max(seen, _seen.get(pid, 0)) < ONLINE_MS


def show(p, days: Optional[dict] = None) -> dict:
    may = decide(p)
    return {
        "id": p.pk, "name": p.name or "Without a name", "how": p.how, "note": p.note, "paused": p.paused, "message": p.message, "own": p.features, "features": may["features"],
        "online": _online(p.pk, p.seen), "seen": max(p.seen, _seen.get(p.pk, 0)), "created": p.created, "joined": p.info.get("app") == "own",
        "info": {k: p.info.get(k) or "" for k in ("app", "version", "platform", "mode")}, "days": days or {},
    }


def everybody() -> list:
    from .models import Person, PersonDay

    since = (datetime.date.today() - datetime.timedelta(days=29)).isoformat()
    days: dict = {}
    for d in PersonDay.objects.filter(day__gte=since):
        days.setdefault(d.person_id, {})[d.day] = d.messages
    rows = [show(p, days.get(p.pk)) for p in Person.objects.all()]
    return sorted(rows, key=lambda r: (not r["online"], -r["seen"], r["name"].casefold()))


def overview() -> dict:
    from .tls import current_fingerprint

    rows, cfg, app = everybody(), load_config(), features.app()
    day0 = datetime.date.today()
    span = [(day0 - datetime.timedelta(days=i)).isoformat() for i in range(29, -1, -1)]
    week = set(span[-7:])
    exceptions: dict = {k: {"on": 0, "off": 0} for k in features.FLAGS}
    for r in rows:
        for k, v in r["own"].items():
            if k in exceptions:
                exceptions[k]["on" if v else "off"] += 1
    return {
        "server": {"name": cfg["name"], "port": cfg["port"], "remote": cfg["allowRemote"], "fingerprint": current_fingerprint(config_dir()) or "", "address": app["address"]},
        "app": {k: app[k] for k in ("open", "message", "keysOnly")},
        "counts": {
            "people": len(rows), "online": sum(r["online"] for r in rows), "paused": sum(r["paused"] for r in rows),
            "today": sum(span[-1] in r["days"] for r in rows), "week": sum(bool(week & set(r["days"])) for r in rows), "month": sum(bool(r["days"]) for r in rows),
            "messages": sum(r["days"].get(span[-1], 0) for r in rows),
            "developer": sum(r["info"]["mode"] == "developer" for r in rows), "vibe": sum(r["info"]["mode"] == "vibe" for r in rows),
        },
        "days": [{"day": d, "people": sum(d in r["days"] for r in rows), "messages": sum(r["days"].get(d, 0) for r in rows)} for d in span],
        "features": [{**f, "exceptions": exceptions[f["id"]]} for f in features.describe()],
        "people": rows,
    }


def _pick(ids) -> list:
    from .models import Person

    ids = [str(i) for i in ids][:MAX_SHARED] if isinstance(ids, list) else []
    rows = list(Person.objects.filter(pk__in=ids))
    if not rows:
        raise PeopleProblem("Nobody was chosen, or they are gone already.")
    return rows


def _names(rows: list) -> str:
    names = [r.name or "somebody without a name" for r in rows]
    return ", ".join(names[:3]) + (f" and {len(names) - 3} more" if len(names) > 3 else "")


def add(name: str) -> dict:
    """A new person with a key of their own. The key is shown now and never again."""
    from .models import Person

    name = " ".join(str(name or "").split())[:80]
    if not name:
        raise PeopleProblem("Write a name, so you know whose key it is.")
    key = KEY + secrets.token_urlsafe(24)
    p = Person.objects.create(pk="k-" + secrets.token_hex(8), name=name, how="key", key_digest=_digest(key), created=_now())
    log(f"Added {name} with a key of their own")
    return {"id": p.pk, "name": name, **invite(key, name)}


def new_key(pid: str) -> dict:
    p = _pick([pid])[0]
    if p.how != "key":
        raise PeopleProblem("Only somebody with a key of their own can get a new one. Add them as a new person.")
    key = KEY + secrets.token_urlsafe(24)
    p.key_digest = _digest(key)
    p.save(update_fields=["key_digest"])
    forget()
    log(f"Made a new key for {p.name}. The old one stopped working")
    return {"id": p.pk, "name": p.name, **invite(key, p.name)}


def invite(key: str, name: str) -> dict:
    """One line that holds everything a Codeville needs to join: the address, the certificate to trust and the key."""
    from .tls import current_fingerprint

    cfg, app = load_config(), features.app()
    address = app["address"] or f"http://127.0.0.1:{cfg['port']}"
    text = json.dumps({"u": address, "k": key, "f": (current_fingerprint(config_dir()) or "") if address.startswith("https") else "", "s": cfg["name"]}, separators=(",", ":"))
    return {"key": key, "invite": joined.MARK + base64.urlsafe_b64encode(text.encode("utf8")).decode("ascii").rstrip("="), "address": address, "reachable": bool(app["address"]) and cfg["allowRemote"]}


def change(ids, data: dict) -> int:
    """Changes one or more people at once. A part set to null follows everybody again."""
    rows = _pick(ids)
    said = []
    parts = data.get("features") if isinstance(data.get("features"), dict) else {}
    for k, v in parts.items():
        if k not in features.FLAGS or v not in (True, False, None):
            raise PeopleProblem(f"There is no feature called {k!r}." if k not in features.FLAGS else "Send true, false or null.")
        said.append(f"{features.FLAGS[k]['label']} {'follows everybody again' if v is None else 'on' if v else 'off'}")
    for p in rows:
        if parts:
            p.features = {k: v for k, v in {**p.features, **parts}.items() if v is not None}
        if isinstance(data.get("paused"), bool):
            p.paused = data["paused"]
        for k, n in (("message", 300), ("note", 300), ("name", 80)):
            if isinstance(data.get(k), str) and (k != "name" or data[k].strip()):
                setattr(p, k, " ".join(data[k].split())[:n])
        p.save(update_fields=["features", "paused", "message", "note", "name"])
    if isinstance(data.get("paused"), bool):
        said.append("paused" if data["paused"] else "let back in")
    if isinstance(data.get("name"), str):
        said.append("new name")
    if said:
        log(f"{_names(rows)}: {', '.join(said)}")
    forget()
    return len(rows)


def remove(ids) -> int:
    rows = _pick(ids)
    if any(p.how == "owner" for p in rows):
        raise PeopleProblem("The owner of this computer cannot be removed. Pause them instead.")
    names = _names(rows)
    for p in rows:
        p.delete()
    forget()
    log(f"Removed {names}. Their key stopped working")
    return len(rows)


def follow_everybody(flag: str) -> int:
    """Takes away the exceptions people have for one part."""
    from .models import Person

    n = 0
    for p in Person.objects.all():
        if flag in p.features:
            Person.objects.filter(pk=p.pk).update(features={k: v for k, v in p.features.items() if k != flag})
            n += 1
    forget()
    return n


def history(limit: int = 200) -> list:
    from .models import AdminLog

    return [{"ts": r.ts, "text": r.text} for r in AdminLog.objects.all()[:limit]]
