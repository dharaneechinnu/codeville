"""Where everything is kept. SQLite, one file in the config folder, unless the person points Codeville at a Postgres
database, for example the one their team backs up anyway. One Codeville Server uses it at a time; other computers connect
to that server, not to the database.

The address of a Postgres database holds a password. It is saved in database.json, which only this user can read, and is
never shown again, printed or sent to a window."""

from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlsplit

from .config import config_dir
from .features import _load, _save

_OPTIONS = {"sslmode", "sslrootcert", "sslcert", "sslkey", "connect_timeout", "options", "target_session_attrs", "channel_binding"}


def _file() -> Path:
    return Path(config_dir()) / "database.json"


def url() -> str:
    """CV_DATABASE_URL, else the saved one, else empty: SQLite."""
    return os.environ.get("CV_DATABASE_URL") or str(_load(_file()).get("url") or "")


def save_url(value: str) -> None:
    if value:
        postgres(value)
        _save(_file(), {"url": value})
    else:
        _file().unlink(missing_ok=True)


def sqlite_path() -> str:
    return os.environ.get("CV_DB", str(Path(config_dir()) / "visualizer.sqlite3"))


def sqlite() -> dict:
    return {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": sqlite_path(),
        # Several requests write at once (events, projects). Write-ahead mode and a longer wait stop "database is locked".
        "OPTIONS": {"timeout": 20, "transaction_mode": "IMMEDIATE", "init_command": "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;"},
    }


def postgres(value: str) -> dict:
    """postgres://user:password@host:5432/name?sslmode=require as Django settings. Raises ValueError without repeating the address."""
    try:
        u = urlsplit(value.strip())
        port = u.port
    except ValueError:
        raise ValueError("That is not a database address. It looks like postgres://user:password@host:5432/name") from None
    name = unquote(u.path.lstrip("/"))
    if u.scheme not in ("postgres", "postgresql") or not name:
        raise ValueError("That is not a Postgres address. It looks like postgres://user:password@host:5432/name")
    more = dict(parse_qsl(u.query))
    odd = sorted(set(more) - _OPTIONS)
    if odd:
        raise ValueError(f"The address has options Codeville does not know: {', '.join(odd)}")
    options = {"connect_timeout": 10, **more, "pool": {"min_size": 1, "max_size": 16, "timeout": 15}}
    return {"ENGINE": "django.db.backends.postgresql", "NAME": name, "USER": unquote(u.username or ""), "PASSWORD": unquote(u.password or ""),
            "HOST": unquote(u.hostname or ""), "PORT": str(port or ""), "CONN_HEALTH_CHECKS": True, "OPTIONS": options}


_why_local = ""  # Postgres was chosen and did not answer when the server started: this says why


def reachable(value: str) -> str:
    """Empty when the database answers, else why not, without the address or its password."""
    import psycopg

    db = postgres(value)
    options = {k: v for k, v in db["OPTIONS"].items() if k != "pool"}
    options["connect_timeout"] = 5
    try:
        with psycopg.connect(dbname=db["NAME"], user=db["USER"] or None, password=db["PASSWORD"] or None, host=db["HOST"] or None, port=db["PORT"] or None, **options):
            return ""
    except psycopg.Error as err:
        text = " ".join(str(err).split())
        for secret in {db["PASSWORD"], value} - {""}:
            text = text.replace(secret, "…")
        return text[:300] or "It did not answer"


def config() -> dict:
    """Read once, when Django starts. When Postgres does not answer, the work goes on with the file on this computer."""
    global _why_local
    value = url()
    if not value:
        return sqlite()
    try:
        _why_local = reachable(value)
        return sqlite() if _why_local else postgres(value)
    except (ValueError, ImportError) as err:
        _why_local = str(err)
        return sqlite()


def where() -> dict:
    """What a window may know: the kind and the place, never the name or password it signs in with."""
    from django.conf import settings

    db = settings.DATABASES["default"]
    if db["ENGINE"].endswith("sqlite3"):
        return {"kind": "sqlite", "label": "On this computer", "place": str(db["NAME"]), "problem": _why_local}
    return {"kind": "postgres", "label": "Postgres", "place": f"{db['NAME']} on {db['HOST'] or 'this computer'}", "problem": ""}


def _plain(value):
    """Postgres refuses a zero character and half of a character pair, and the output of a command can hold both."""
    if isinstance(value, str):
        return value.replace("\0", "").encode("utf8", "replace").decode("utf8")
    if isinstance(value, dict):
        return {_plain(k): _plain(v) for k, v in value.items()}
    return [_plain(v) for v in value] if isinstance(value, list) else value


def for_storage(event: dict) -> dict:
    from django.db import connection

    return _plain(event) if connection.vendor == "postgresql" else event


def release() -> None:
    """Gives the connection back. A thread that is not answering a request has nobody else to do that for it."""
    from django.db import connection

    if connection.vendor == "postgresql" and not connection.in_atomic_block:
        connection.close()


def move(value: str, copy: bool) -> dict:
    """Makes a Postgres database ready, copies what is here into it when asked, and saves it as the one to use from the next
    start. What is on this computer stays where it is. Raises ValueError in plain words; then nothing has been saved."""
    from django.core.management import call_command
    from django.db import DatabaseError, connections

    from .models import AdminLog, Event, Kit, Memory, Person, PersonDay, Project, Session

    target = {**connections["default"].settings_dict, **postgres(value), "CONN_MAX_AGE": 0, "ATOMIC_REQUESTS": False, "AUTOCOMMIT": True}
    target["OPTIONS"] = {k: v for k, v in target["OPTIONS"].items() if k != "pool"}
    why = reachable(value)
    if why:
        raise ValueError(f"That database does not answer: {why}")
    copied = {}
    connections.databases["target"] = target
    try:
        call_command("migrate", database="target", verbosity=0, interactive=False)
        if copy:
            for model, name in ((Project, "projects"), (Session, "conversations"), (Memory, "memories"), (Kit, "handoffs"), (Person, "people"), (PersonDay, "days"), (AdminLog, "changes"),
                                (Event, "events")):
                limits = {f.name: f.max_length for f in model._meta.fields if getattr(f, "max_length", None)}
                texts = [f.name for f in model._meta.fields if f.get_internal_type() in ("CharField", "TextField", "JSONField")]
                before, batch = model.objects.using("target").count(), []

                def flush() -> None:
                    model.objects.using("target").bulk_create(batch, ignore_conflicts=True)
                    batch.clear()

                for row in model.objects.using("default").iterator(chunk_size=500):
                    if any(len(getattr(row, f) or "") > n for f, n in limits.items()):
                        continue  # SQLite let it in, but it was never a proper row
                    if model in (Project, Memory, PersonDay, AdminLog):
                        row.pk = None  # the target numbers its own rows
                    for f in texts:
                        setattr(row, f, _plain(getattr(row, f)))
                    row._state.db = "target"
                    batch.append(row)
                    if len(batch) >= 500:
                        flush()
                flush()
                copied[name] = model.objects.using("target").count() - before
    except DatabaseError as err:
        raise ValueError(f"The database is reachable, but could not be prepared: {' '.join(str(err).split())[:300]}") from None
    finally:
        connections["target"].close()
        del connections["target"]
        connections.databases.pop("target", None)
    save_url(value)
    return copied
