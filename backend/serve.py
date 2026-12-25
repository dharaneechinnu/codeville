"""Codeville Server: the backend as an app of its own.

    python serve.py                 start the server (same as: python serve.py start)
    python serve.py status          is it running, where, and where its settings live
    python serve.py config          show the settings
    python serve.py config --port 4400 --remote on --host 0.0.0.0 --name "Build box"
    python serve.py token --new     make a new token (clients must use the new one)
    python serve.py database        where the history and the memory are kept
    python serve.py database --postgres    use a Postgres database (asks for its address; --no-copy starts empty)
    python serve.py database --sqlite      go back to the file on this computer
    python serve.py admin           print the admin portal's address and its key (--new makes a new key)

With remote access on, other computers connect over https and check the certificate fingerprint that `status` prints.

The desktop app starts it for you, or connects to one that is already running here or on another computer.
Open http://127.0.0.1:<port>/ in a browser for the settings page.
"""

from __future__ import annotations

import argparse
import errno
import json
import os
import socket
import sys
import urllib.request

# The Python that ships with the installer does not add this script's folder to its path. Do it here.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import django  # noqa: E402

VERSION = "0.2.0"


def _can_bind(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 0)
        try:
            s.bind((host, port))
            return True
        except OSError:
            return False


def free_port(start: int, hosts: list[str] | str = "127.0.0.1") -> int:
    """The first port from `start` that is free on every one of the hosts."""
    hosts = [hosts] if isinstance(hosts, str) else hosts
    for port in range(start, start + 20):
        if all(_can_bind(h, port) for h in hosts):
            return port
    raise SystemExit(f"No free port between {start} and {start + 19}")


def _own_socket(port: int) -> socket.socket:
    """The port, for this server only. Waitress asks to reuse the address, and on Windows that lets two programs open the
    same port at the same time: requests then reach either of them."""
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.setsockopt(socket.SOL_SOCKET, getattr(socket, "SO_EXCLUSIVEADDRUSE", socket.SO_REUSEADDR), 1)
        s.bind(("127.0.0.1", port))
    except OSError:
        s.close()
        raise
    return s


def _health(port: int) -> dict | None:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1.5) as r:
            return json.loads(r.read().decode("utf8"))
    except Exception:  # noqa: BLE001 - not running
        return None


def _is_mine(port: int, token: str) -> bool:
    """The server there is this person's: it knows their token. Someone else on this computer can have one too."""
    if not _health(port):
        return False
    try:
        with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/api/features", headers={"x-cv-token": token}), timeout=1.5) as r:
            return r.status == 200
    except Exception:  # noqa: BLE001 - refused, or gone meanwhile
        return False


def start(port_arg: int | None) -> None:
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "cv_backend.settings")
    from visualizer.config import apply_next, config_dir, config_path, listen_on, load_config, save_config

    # The database lives in this folder, and migrate runs before anything else would create it.
    os.makedirs(config_dir(), exist_ok=True)
    cfg = load_config()
    if _is_mine(cfg["port"], cfg["token"]):
        print(f"Codeville Server is already running on port {cfg['port']}.", flush=True)
        return

    # a port, host or remote setting saved while the server ran applies now
    cfg = apply_next(cfg)
    django.setup()
    from django.core.management import call_command

    call_command("migrate", verbosity=0, interactive=False)
    from visualizer import database as db
    from visualizer.hub import hub

    if db.where()["problem"]:
        print(f"Postgres did not answer, so this start uses the file on this computer: {db.where()['problem']}", flush=True)
    hub.load_from_db()
    from visualizer import handoff, joined

    joined.watch(hub)
    handoff.watch(hub)
    hosts = listen_on(cfg)
    wanted = port_arg or cfg["port"]
    port = free_port(wanted, hosts)

    from cv_backend.wsgi import application
    from waitress import create_server

    # Django has read its settings by now. Left in the environment, this name would reach every command the server
    # starts, and a Django project's own tests would load Codeville's settings instead of theirs.
    if os.environ.get("DJANGO_SETTINGS_MODULE") == "cv_backend.settings":
        del os.environ["DJANGO_SETTINGS_MODULE"]

    local = None
    while not cfg["allowRemote"] and local is None:
        try:
            local = create_server(application, sockets=[_own_socket(port)], threads=32, ident="codeville-server")
        except OSError as err:  # taken in the moment since it was free: two servers started together
            if err.errno not in (errno.EADDRINUSE, errno.EACCES):
                raise
            port = free_port(port + 1, hosts)
    if port != cfg["port"]:
        save_config({**cfg, "port": port})  # only now, so nobody looks for this server where another one is

    print(f"Codeville Server {VERSION}: http://127.0.0.1:{port}", flush=True)
    print(f"Settings page: http://127.0.0.1:{port}/", flush=True)
    print(f"Config (port and token): {config_path()}", flush=True)
    from visualizer import idle

    if local is not None:
        if idle.minutes_asked():
            import _thread

            idle.watch(hub, idle.minutes_asked(), _thread.interrupt_main)
        local.run()
        return

    # Remote access: waitress takes a private port on this computer and the gateway takes the public one, so other
    # computers can only connect over HTTPS (see visualizer/gateway.py).
    from visualizer.gateway import Gateway
    from visualizer.tls import ensure_certificate, fingerprint_of_pem, server_context

    cert, key = ensure_certificate(config_dir(), cfg["name"], hosts)
    gateway = Gateway(hosts, port, 0, server_context(cert, key))
    gateway.bind()
    inner = create_server(application, host="127.0.0.1", port=0, threads=32, ident="codeville-server")
    gateway.upstream = ("127.0.0.1", int(inner.effective_port))  # waitress gives it as text
    gateway.start()
    print(f"Remote access is ON: https on {', '.join(hosts)} port {port}. Every call needs the token.", flush=True)
    print(f"Certificate fingerprint (clients check it): {fingerprint_of_pem(cert.read_text(encoding='ascii'))}", flush=True)
    try:
        inner.run()
    finally:
        gateway.stop()


def status() -> int:
    from visualizer.config import config_path, load_config

    cfg = load_config()
    h = _health(cfg["port"])
    print(f"Codeville Server: {'running' if h else 'stopped'}")
    print(f"  port         {cfg['port']}")
    print(f"  remote       {'on (https), ' + cfg['host'] if cfg['allowRemote'] else 'off (this computer only)'}")
    from visualizer.config import config_dir
    from visualizer.tls import current_fingerprint

    fp = current_fingerprint(config_dir())
    if fp:
        print(f"  fingerprint  {fp}")
    print(f"  name         {cfg['name']}")
    if cfg.get("next"):
        print(f"  next start   {json.dumps(cfg['next'])}")
    print(f"  config       {config_path()}")
    if h:
        print(f"  version      {h.get('version', '?')}")
        print(f"  settings     http://127.0.0.1:{cfg['port']}/")
    return 0 if h else 1


def show_config(args) -> int:
    from visualizer.config import config_path, load_config, update_config

    onoff = {"on": True, "off": False, None: None}
    try:
        cfg = load_config()
        if any(v is not None for v in (args.port, args.host, args.remote, args.name)):
            cfg = update_config(port=args.port, host=args.host, allow_remote=onoff[args.remote], name=args.name)
            print("Saved. Restart the server for port, host and remote access to take effect.")
    except ValueError as e:
        print(f"Not saved: {e}", file=sys.stderr)
        return 2
    shown = {**cfg, "token": cfg["token"][:4] + "…" + cfg["token"][-4:]}
    print(json.dumps(shown, indent=2))
    print(f"File: {config_path()}")
    return 0


def token(args) -> int:
    from visualizer.config import load_config, update_config

    cfg = update_config(new_token=True) if args.new else load_config()
    print(cfg["token"])
    if args.new:
        print("New token saved. The old token stopped working now: give clients the new one.", file=sys.stderr)
    return 0


def admin(args) -> int:
    from visualizer.config import load_config
    from visualizer.features import admin_key

    print(f"Admin portal: http://127.0.0.1:{load_config()['port']}/admin")
    print(f"Admin key:    {admin_key(new=args.new)}")
    if args.new:
        print("New key saved. The old one stopped working now.", file=sys.stderr)
    return 0


def database(args) -> int:
    import getpass

    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "cv_backend.settings")
    from visualizer import database as db
    from visualizer.config import config_dir

    os.makedirs(config_dir(), exist_ok=True)
    django.setup()
    if args.sqlite:
        db.save_url("")
        print("Saved. From the next start everything is kept in the file on this computer again.")
        print("What was added to Postgres meanwhile stays there.")
        return 0
    if args.postgres:
        # Asked for here, so the password is not left in the shell's history or the list of processes.
        value = getpass.getpass("Address (postgres://user:password@host:5432/name), not shown: ") if sys.stdin.isatty() else sys.stdin.readline()
        from django.core.management import call_command

        call_command("migrate", verbosity=0, interactive=False)
        try:
            copied = db.move(value.strip(), not args.no_copy)
        except ValueError as err:
            print(f"Nothing was changed. {err}", file=sys.stderr)
            return 2
        new = ", ".join(f"{n} {name}" for name, n in (copied or {}).items() if n)
        if copied:
            print(f"Copied: {new}." if new else "Nothing to copy: Postgres has everything already.")
        print("Saved. Restart Codeville Server to use it.")
        return 0
    now = db.where()
    print(f"{now['label']}: {now['place']}")
    if now["problem"]:
        print(f"Postgres is chosen but did not answer: {now['problem']}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="codeville-server", description="Codeville Server: the backend of the Codeville app.")
    parser.add_argument("--port", type=int, help="start on this port (start only)")
    sub = parser.add_subparsers(dest="cmd")
    p_start = sub.add_parser("start", help="start the server")
    p_start.add_argument("--port", type=int, dest="start_port")
    sub.add_parser("status", help="is it running, and where")
    p_cfg = sub.add_parser("config", help="show or change the settings")
    p_cfg.add_argument("--port", type=int, dest="port")
    p_cfg.add_argument("--host")
    p_cfg.add_argument("--remote", choices=["on", "off"])
    p_cfg.add_argument("--name")
    p_tok = sub.add_parser("token", help="print the token, or make a new one")
    p_tok.add_argument("--new", action="store_true")
    p_adm = sub.add_parser("admin", help="print the admin portal's address and key")
    p_adm.add_argument("--new", action="store_true")
    p_db = sub.add_parser("database", help="where the history and the memory are kept")
    which = p_db.add_mutually_exclusive_group()
    which.add_argument("--postgres", action="store_true", help="use a Postgres database; it asks for the address")
    which.add_argument("--sqlite", action="store_true", help="use the file on this computer")
    p_db.add_argument("--no-copy", action="store_true", help="do not copy what is here into Postgres")
    args = parser.parse_args()

    if args.cmd in (None, "start"):
        start(getattr(args, "start_port", None) or args.port)
        return 0
    if args.cmd == "status":
        return status()
    if args.cmd == "config":
        return show_config(args)
    if args.cmd == "database":
        return database(args)
    if args.cmd == "admin":
        return admin(args)
    return token(args)


if __name__ == "__main__":
    sys.exit(main())
