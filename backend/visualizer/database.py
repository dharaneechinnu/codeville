"""Where everything is kept. SQLite, one file in the config folder, unless the person points Codeville at a Postgres
database: then several computers of one person, or one server for a team, can share the same history and memory.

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


def config() -> dict:
    value = url()
    return postgres(value) if value else sqlite()


def where() -> dict:
    """What a window may know: the kind and the place, never the name or password it signs in with."""
    from django.conf import settings

    db = settings.DATABASES["default"]
    if db["ENGINE"].endswith("sqlite3"):
        return {"kind": "sqlite", "label": "On this computer", "place": str(db["NAME"])}
    return {"kind": "postgres", "label": "Postgres", "place": f"{db['NAME']} on {db['HOST'] or 'this computer'}"}
