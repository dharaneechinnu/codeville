"""Joining a Codeville Server of a team, a class or a company, from a Codeville on one's own computer.

Codeville runs on people's own computers, so nobody can see who uses it. Somebody who wants to be part of a group pastes
the invite they got. From then on this Codeville says every half minute that it is there, and hears what the admin of that
server lets it use. It sends a name, the version, the kind of computer, the way of working and how many messages were sent
today. It never sends what was written, code, file names or keys, and leaving is one click.
"""

from __future__ import annotations

import base64
import binascii
import http.client
import json
import logging
import platform
import ssl
import threading
import time
from pathlib import Path
from typing import Optional
from urllib.parse import urlsplit

from .config import config_dir
from .events import problem

log = logging.getLogger(__name__)
MARK = "codeville:"
EVERY = 30
_lock = threading.Lock()
_wake = threading.Event()
_running = False
_cache: Optional[dict] = None


class JoinProblem(Exception):
    def __init__(self, what: str, why: str, nxt: str):
        super().__init__(what)
        self.problem = problem(what, [why], nxt)


def _file() -> Path:
    return Path(config_dir()) / "joined.json"


def _read() -> dict:
    global _cache
    if _cache is None:
        try:
            data = json.loads(_file().read_text(encoding="utf8"))
            _cache = data if isinstance(data, dict) and data.get("url") else {}
        except (OSError, ValueError):
            _cache = {}
    return _cache


def _write(data: dict) -> None:
    from .features import _save

    global _cache
    if data:
        _save(_file(), data)
    else:
        _file().unlink(missing_ok=True)
    _cache = data


def limits() -> Optional[dict]:
    """What the joined server lets this one use: its last answer, or None when there is none."""
    a = _read().get("answer")
    return a if isinstance(a, dict) and isinstance(a.get("features"), dict) else None


def show() -> Optional[dict]:
    j = _read()
    return {"server": j.get("server") or j["url"], "name": j.get("name") or "", "url": j["url"], "at": j.get("at") or 0, "trouble": j.get("trouble") or ""} if j else None


def read_invite(text: str) -> dict:
    wrong = JoinProblem("That is not an invite", "It starts with codeville: and is one long line", "Copy the whole line again, or ask the admin for a new one.")
    text = "".join(str(text or "").split())
    if not text.startswith(MARK):
        raise wrong
    raw = text[len(MARK):]
    try:
        d = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
        url, key, mark = str(d["u"]), str(d["k"]), str(d.get("f") or "")
    except (ValueError, KeyError, TypeError, binascii.Error):
        raise wrong from None
    at = urlsplit(url)
    if at.scheme not in ("http", "https") or not at.hostname:
        raise wrong
    if at.scheme == "http" and at.hostname not in ("127.0.0.1", "localhost"):
        raise JoinProblem("That invite is not safe to use", "Its address has no encryption, so others could read the key", "Ask the admin to put the https address in the admin portal.")
    return {"url": url.rstrip("/"), "key": key, "fingerprint": mark, "server": str(d.get("s") or "")[:60]}


def _ask(j: dict, body: dict) -> dict:
    """One question to the joined server. A self-signed certificate is trusted by its fingerprint and by nothing else."""
    from .tls import fingerprint_of_pem

    at = urlsplit(j["url"])
    if at.scheme == "https":
        ctx = ssl.create_default_context()
        if j.get("fingerprint"):
            ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
        con: http.client.HTTPConnection = http.client.HTTPSConnection(at.hostname, at.port or 443, timeout=10, context=ctx)
    else:
        con = http.client.HTTPConnection(at.hostname, at.port or 80, timeout=10)
    try:
        con.connect()
        if at.scheme == "https" and j.get("fingerprint"):
            der = con.sock.getpeercert(True)
            if fingerprint_of_pem(ssl.DER_cert_to_PEM_cert(der)) != j["fingerprint"]:  # before the key is sent
                raise JoinProblem("That is not the server of the invite", "Its certificate is a different one", "Ask the admin for a new invite.")
        con.request("POST", at.path.rstrip("/") + "/api/checkin", json.dumps(body), {"content-type": "application/json", "x-cv-token": j["key"]})
        r = con.getresponse()
        data = json.loads(r.read(200_000) or b"{}")
    except (OSError, ValueError, http.client.HTTPException) as err:
        raise JoinProblem("That server did not answer", str(err)[:200] or "No connection", "Check that it runs and that this computer can reach it.") from None
    finally:
        con.close()
    if r.status in (401, 403):
        raise Refused()
    if r.status != 200 or not isinstance(data.get("features"), dict):
        raise JoinProblem("That server gave an answer this Codeville does not know", f"It said {r.status}", "Update both to the same version.")
    return data


class Refused(JoinProblem):
    def __init__(self):
        super().__init__("That server does not know this key any more", "The admin removed it or made a new one", "Ask the admin for a new invite.")


def _about() -> dict:
    from . import people
    from .models import PersonDay

    p = people._load(people.OWNER)
    row = PersonDay.objects.filter(person_id=people.OWNER, day=people.today()).first()
    from .views import VERSION

    return {"version": VERSION, "platform": platform.system(), "mode": (p.info.get("mode") if p else "") or "", "messages": row.messages if row else 0}


def _check(hub) -> None:
    j = dict(_read())
    if not j:
        return
    before = (j.get("answer"), j.get("trouble"))
    try:
        a = _ask(j, _about())
        j.update(answer={"features": {k: v is not False for k, v in a["features"].items()}, "open": a.get("open") is not False, "message": str(a.get("message") or "")[:300]},
                 name=str(a.get("name") or "")[:80], server=str(a.get("server") or j.get("server") or "")[:60], at=int(time.time() * 1000), trouble="")
    except Refused as err:
        j.update(answer=None, trouble=err.problem["what"])  # its admin let go of this computer, so it sets no limits any more
    except JoinProblem as err:
        j["trouble"] = err.problem["what"]  # what it said last still holds
    with _lock:
        if _read().get("key") != j["key"]:
            return  # left, or joined another one meanwhile
        _write(j)
    if before != (j.get("answer"), j.get("trouble")):
        tell(hub)


def tell(hub) -> None:
    from .features import flags

    hub.push({"type": "features", "source": "app", "features": flags()})


def join(text: str, hub) -> dict:
    j = read_invite(text)
    a = _ask(j, _about())  # wrong invites are said now
    with _lock:
        _write({**j, "answer": None})
    del a
    _check(hub)
    watch(hub)
    return show() or {}


def leave(hub) -> None:
    with _lock:
        _write({})
    tell(hub)


def watch(hub) -> None:
    """Checks in from time to time, for as long as this Codeville is joined."""
    global _running
    with _lock:
        if _running or not _read():
            return
        _running = True

    def go() -> None:
        global _running
        from . import database

        while _read():
            try:
                _check(hub)
            except Exception:  # noqa: BLE001 - tried again in half a minute
                log.exception("could not check in")
            finally:
                database.release()
            _wake.wait(EVERY)
            _wake.clear()
        _running = False

    threading.Thread(target=go, name="Thread-joined", daemon=True).start()
