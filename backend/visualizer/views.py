from __future__ import annotations

import json
import os
import platform
import queue
import sys
import time
from pathlib import Path
from urllib.parse import unquote

from django.http import StreamingHttpResponse
from rest_framework import status
from rest_framework.negotiation import BaseContentNegotiation
from rest_framework.response import Response
from rest_framework.views import APIView

from . import state
from .claude_hooks import from_claude_hook
from .config import bind_host, config_dir, config_path, effective, load_config, update_config
from .idle import asked
from .events import parse_new_event, problem
from .git import NotARepo, git_status
from .hub import hub
from .models import Project
from .runner import _handles, run_command, stop_run
from . import activity, agent, ai, checkpoints, code, connector, database, doctor, engines, explain, features, files, gitops, handoff, joined, keyagent, memory, myagents, people, phones, projects, sessions, skills, team, term, toolbox
from .analysis import agentmap, steps as analysis_steps
from .serializers import (
    ExplainSerializer, HandoffSerializer, HandoffSettingsSerializer, HandoffSkillSerializer, NameSerializer, PhoneSerializer, PhoneSetupSerializer, SetupSerializer,
    BranchSerializer, CompleteSerializer, FileMakeSerializer, FileRenameSerializer, FolderListSerializer, ReplaceSerializer, SearchSerializer, TermOpenSerializer, TermSerializer, VersionsSerializer,
    AgentSerializer, AIEditSerializer, AISettingsSerializer, CheckpointSerializer, CloneSerializer, CommitSerializer, EngineSerializer, FileSerializer, FileWriteSerializer, NewProjectSerializer,
    AgentAllowSerializer, AgentDraftSerializer, AgentFileSerializer, AgentTellSerializer, AgentTrySerializer, SkillDraftSerializer, SkillSaveSerializer, SkillTrySerializer, AgentSaveSerializer, FolderSerializer, MemoryIdSerializer, MemorySerializer, PushSerializer, RunSerializer, SessionFindSerializer, SessionIdSerializer, SkillSerializer, SkillsFromSerializer, StageSerializer, TeamAnswerSerializer, TeamStartSerializer,
)
from .analyzer import analyze_project
from .tools import ToolError, call_tool, list_tools
from .security import AdminAuthentication
from .tls import current_fingerprint


STARTED = time.time()
VERSION = "0.2.0"


def server_info() -> dict:
    # port, host and allowRemote as saved (what the form shows); "listening" is where this process really is
    cfg = load_config()
    nxt = effective(cfg)
    return {
        "name": cfg["name"], "version": VERSION, "port": nxt["port"], "host": nxt["host"], "allowRemote": nxt["allowRemote"],
        "bindHost": bind_host(nxt), "restartNeeded": bool(cfg.get("next")), "configPath": str(config_path()), "uptime": int(time.time() - STARTED), "pid": os.getpid(),
        "python": sys.version.split()[0], "platform": platform.system(), "listening": {"port": cfg["port"], "host": bind_host(cfg)},
        "tokenHint": cfg["token"][:4] + "…" + cfg["token"][-4:],
        # remote access is served over https with a self-signed certificate; clients pin this fingerprint
        "tlsFingerprint": current_fingerprint(config_dir()),
    }




class HealthView(APIView):
    authentication_classes: list = []
    permission_classes: list = []

    def get(self, request):
        return Response({"ok": True, "app": "codeville-server", "version": VERSION, "events": hub.size, "name": load_config()["name"]})


class EventsView(APIView):
    def get(self, request):
        try:
            n = int(request.query_params.get("n", 200))
        except ValueError:
            n = 200
        return Response(hub.recent(max(1, min(1000, n))))

    def post(self, request):
        items = request.data if isinstance(request.data, list) else [request.data]
        accepted = 0
        for item in items:
            event = parse_new_event(item)
            if event:
                hub.push(event)
                accepted += 1
        body = {"accepted": accepted, "rejected": len(items) - accepted}
        return Response(body, status=status.HTTP_202_ACCEPTED if accepted else status.HTTP_400_BAD_REQUEST)


class HookClaudeView(APIView):
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        events = from_claude_hook(data)
        if data.get("hook_event_name") == "SessionStart" and data.get("cwd"):
            state.set_root(data["cwd"])
        hub.push_many(events)
        return Response({"accepted": len(events)}, status=status.HTTP_202_ACCEPTED)


class _AnyAccept(BaseContentNegotiation):
    """An event stream asks for text/event-stream, which the JSON renderer does not offer. Serve it anyway."""

    def select_parser(self, request, parsers):
        return parsers[0]

    def select_renderer(self, request, renderers, format_suffix=None):
        return renderers[0], renderers[0].media_type


class StreamView(APIView):
    content_negotiation_class = _AnyAccept

    def get(self, request):
        person = request.user.person
        kind = str(request.query_params.get("app") or "")
        q = hub.subscribe(terms=request.query_params.get("terms") == "1")
        ping = asked("CV_STREAM_PING", 5) or 5  # writing is how the server notices that a window is gone
        backlog = hub.recent(100)
        seen = {e["id"] for e in backlog}

        # Somebody the admin has paused hears nothing but that the switches changed.
        may = lambda e=None: (e or {}).get("type") == "features" or people.refusal(people.again(person), "GET", "", kind) is None  # noqa: E731

        def gen():
            if person is not None:
                people.opened(person)
            try:
                yield ": connected\n\n"
                for e in backlog:
                    if may(e):
                        yield f"data: {json.dumps(e)}\n\n"
                while True:
                    try:
                        what, payload = q.get(timeout=ping)
                    except queue.Empty:
                        if person is not None:
                            people.here(people.again(person))
                        yield ": ping\n\n"
                        continue
                    if not may(payload if what == "message" else None):
                        continue
                    if what == "message":
                        if payload["id"] in seen:
                            continue
                        yield f"data: {json.dumps(payload)}\n\n"
                    else:
                        yield f"event: {what}\ndata: {json.dumps(payload)}\n\n"
            finally:
                hub.unsubscribe(q)
                if person is not None:
                    people.closed(person)

        response = StreamingHttpResponse(gen(), content_type="text/event-stream")
        response["Cache-Control"] = "no-cache"
        response["X-Accel-Buffering"] = "no"
        return response


class AnalyzeView(APIView):
    def post(self, request):
        s = FolderSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        analysis = analyze_project(s.validated_data["path"], hub.push)
        state.set_root(analysis["root"])
        Project.objects.update_or_create(root=analysis["root"], defaults={"name": analysis["name"], "kind": analysis["kind"]})
        return Response(analysis)


class RunView(APIView):
    def post(self, request):
        s = RunSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        cwd = s.validated_data["cwd"]
        root = s.validated_data.get("root") or cwd
        state.set_root(root)
        handle = run_command(
            s.validated_data["command"], cwd, hub,
            on_output=lambda line, stream, run_id: hub.output({"runId": run_id, "line": line, "stream": stream}),
            root=root,
        )
        return Response({"runId": handle.run_id}, status=status.HTTP_202_ACCEPTED)


class GitView(APIView):
    def post(self, request):
        s = FolderSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            result = git_status(s.validated_data["path"])
        except NotARepo as err:
            return Response({"error": str(err)}, status=status.HTTP_400_BAD_REQUEST)
        hub.push({"type": "git.status", "source": "git", **result})
        return Response(result)


class ToolsView(APIView):
    def get(self, request):
        return Response({"tools": list_tools()})


class ToolCallView(APIView):
    def post(self, request, name: str):
        args = request.data if request.data else {}
        try:
            return Response(call_tool(name, args, hub, unquote(request.headers.get("x-cv-folder", ""))))
        except ToolError as err:
            return Response({"error": str(err)}, status=status.HTTP_400_BAD_REQUEST)


MAX_FILE_BYTES = 1_500_000


def _problem_response(p: dict) -> Response:
    return Response({"error": p["what"], "problem": p}, status=status.HTTP_400_BAD_REQUEST)


def _project_file(root_str: str, rel: str):
    """The file inside the project folder, or an error response. Never anything outside the folder."""
    root = Path(root_str).resolve()
    target = (root / rel).resolve()
    if target == root or root not in target.parents:
        return None, None, Response({"error": "That file is outside the project folder"}, status=status.HTTP_400_BAD_REQUEST)
    if not target.is_file():
        return None, None, Response({"error": f"That file does not exist: {rel}"}, status=status.HTTP_400_BAD_REQUEST)
    return root, target, None


def _read_text(target: Path):
    size = target.stat().st_size
    data = target.read_bytes()[:MAX_FILE_BYTES]
    if b"\x00" in data[:4096]:
        return None, size, Response({"error": "That file is not text"}, status=status.HTTP_400_BAD_REQUEST)
    return data.decode("utf-8", errors="replace"), size, None


def _keeps(target: Path) -> bool:
    """Saving this file as text gives back the same bytes for what was not touched. An old encoding does not."""
    try:
        target.read_bytes().decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


class FileView(APIView):
    """Shows one file of the open project. It never reads outside that folder."""

    def post(self, request):
        s = FileSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        root, target, err = _project_file(s.validated_data["path"], s.validated_data["file"])
        if err:
            return err
        text, size, err = _read_text(target)
        if err:
            return err
        lines = len(text.splitlines()) or 1
        return Response({"file": target.relative_to(root).as_posix(), "text": text, "lines": lines, "truncated": size > MAX_FILE_BYTES, "readonly": not _keeps(target)})


class FileWriteView(APIView):
    """Saves an accepted AI edit. Refuses when the file changed since the edit was made, so nothing is overwritten."""

    def post(self, request):
        s = FileWriteSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        root, target, err = _project_file(s.validated_data["path"], s.validated_data["file"])
        if err:
            return err
        current, size, err = _read_text(target)
        if err:
            return err
        if size > MAX_FILE_BYTES or current != s.validated_data["base"]:
            p = {"what": "The file changed since this edit was made", "why": ["Saving now would overwrite those changes"],
                 "file": s.validated_data["file"], "line": None, "next": "Ask again so the edit starts from the file as it is now."}
            return Response({"error": p["what"], "problem": p}, status=status.HTTP_409_CONFLICT)
        if not _keeps(target):
            return _problem_response(problem("This file cannot be saved here", ["It is not in the UTF-8 encoding, so saving would damage some of its letters"], "Change it with the agent, or save it as UTF-8 in another editor first."))
        target.write_text(s.validated_data["content"], encoding="utf-8", newline="")
        rel = target.relative_to(root).as_posix()
        hub.push({"type": "file.change", "source": "app", "path": rel, "op": "edit", **({"quiet": True} if s.validated_data["mine"] else {})})
        return Response({"file": rel, "saved": True})


def _ai_error(err: "ai.AIProblem") -> Response:
    return Response({"error": err.problem["what"], "problem": err.problem}, status=err.status)


class AISettingsView(APIView):
    """The AI providers and which one is in use. Keys are write-only: the window gets only a hint of each key."""

    def get(self, request):
        return Response(ai.public_settings())

    def post(self, request):
        s = AISettingsSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        try:
            return Response(ai.update_settings(d["provider"], d.get("apiKey"), d.get("model"), d.get("baseUrl"), d.get("clearKey", False), d.get("makeActive", False)))
        except ai.AIProblem as err:
            return _ai_error(err)


class AITestView(APIView):
    def post(self, request):
        try:
            return Response(ai.test(request.data.get("provider") or None))
        except ai.AIProblem as err:
            return _ai_error(err)
        finally:
            engines.forget()  # a test is the real answer to "is it signed in", so the next status is asked afresh


class DatabaseView(APIView):
    """Where the history and the memory are kept. A new address is tried, prepared and used from the next start."""

    def get(self, request):
        return Response(database.where())

    def post(self, request):
        if not request.user.shared:
            return Response({"error": "Only somebody with the server's own token can change where things are kept."}, status=status.HTTP_403_FORBIDDEN)
        data = request.data if isinstance(request.data, dict) else {}
        value = data.get("url") if isinstance(data.get("url"), str) else ""
        try:
            copied = database.move(value.strip(), data.get("copy") is not False) if value.strip() else (database.save_url("") or {})
        except ValueError as err:
            return _problem_response(problem("The database was not changed", [str(err)], "Check the address, then try again."))
        return Response({**database.where(), "restartNeeded": True, "copied": copied})


class AIModelsView(APIView):
    """The models a provider offers, asked from the provider itself (local servers, OpenRouter, Groq and so on)."""

    def get(self, request):
        try:
            return Response(ai.list_models(request.query_params.get("provider", "")))
        except ai.AIProblem as err:
            return _ai_error(err)


class AILocalView(APIView):
    """Which local model servers (Ollama, LM Studio, llama.cpp, vLLM) are running, with their models."""

    def get(self, request):
        return Response({"servers": ai.detect_local()})


class ServerView(APIView):
    """Codeville Server's own settings. Port, host and remote access apply when the server starts again."""

    def get(self, request):
        return Response(server_info())

    def post(self, request):
        if not request.user.shared:
            return Response({"error": "Only somebody with the server's own token can change its settings."}, status=status.HTTP_403_FORBIDDEN)
        d = request.data
        port = d.get("port")
        try:
            update_config(
                port=int(port) if port not in (None, "") else None,
                host=d.get("host") if d.get("host") not in (None, "") else None,
                allow_remote=d.get("allowRemote") if isinstance(d.get("allowRemote"), bool) else None,
                name=d.get("name"),
                new_token=d.get("newToken") is True,
            )
        except (ValueError, TypeError) as e:
            return Response({"error": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        info = server_info()
        if d.get("newToken") is True:
            # The new token works now and the old one no longer does. The caller proved it held the old one,
            # so it gets the new one back and can carry on.
            info["token"] = load_config()["token"]
        return Response(info)


class ServerPageView(APIView):
    """The settings page of Codeville Server, opened in a browser at the server's address. The page itself holds no
    secret: it asks for the token and uses the same API as the desktop app."""

    authentication_classes: list = []
    permission_classes: list = []

    def get(self, request):
        return _page("server_page.html")


class AdminPageView(APIView):
    """The admin portal. Like the settings page it holds no secret: it asks for the admin key."""

    authentication_classes: list = []
    permission_classes: list = []

    def get(self, request):
        return _page("admin_page.html")


def _page(name: str):
    from django.http import HttpResponse

    r = HttpResponse((Path(__file__).parent / name).read_text(encoding="utf8"), content_type="text/html; charset=utf-8")
    r["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:"
    r["X-Frame-Options"] = "DENY"
    return r


class FeaturesView(APIView):
    """What the person may use. The window asks this when it opens, and hears of changes as `features` events."""

    def get(self, request):
        return Response(people.me(request.user.person))


class MeView(APIView):
    """What a window says about the person in front of it: a name for the admin, and the way of working."""

    def post(self, request):
        people.tell_me(request.user.person, request.data if isinstance(request.data, dict) else {})
        return Response(people.me(request.user.person))


class JoinView(APIView):
    """Joins the server of an invite, or leaves it. Only for the owner of this computer."""

    def post(self, request):
        p = request.user.person
        if p is None or p.how != "owner":
            return Response({"error": "Only the owner of this computer can do that."}, status=status.HTTP_403_FORBIDDEN)
        try:
            if request.data.get("leave") is True:
                joined.leave(hub)
            else:
                joined.join(str(request.data.get("invite") or ""), hub)
        except joined.JoinProblem as err:
            return _problem_response(err.problem)
        return Response(people.me(p))


class CheckinView(APIView):
    """A Codeville on somebody's own computer that joined this server."""

    def post(self, request):
        p = request.user.person
        if p is None or p.how != "key":
            return Response({"error": "Join with the invite the admin made for you."}, status=status.HTTP_403_FORBIDDEN)
        return Response(people.checked_in(p, request.data if isinstance(request.data, dict) else {}))


class PortalView(APIView):
    """Gives the owner of this computer the way into the admin portal. Not over the network: there the key is needed."""

    def post(self, request):
        if not request.user.shared or people.from_afar(request):
            return Response({"error": "Open the admin portal on the computer the server runs on, or use the admin key."}, status=status.HTTP_403_FORBIDDEN)
        return Response({"path": f"/admin#key={features.admin_key()}"})


class AdminFeaturesView(APIView):
    """The switches for everybody."""

    authentication_classes = [AdminAuthentication]

    def get(self, request):
        return Response({"features": features.describe(), "server": load_config()["name"]})

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        flag = str(data.get("id") or "")
        try:
            now = features.set_flag(flag, data.get("on"))
        except ValueError as err:
            return Response({"error": str(err)}, status=status.HTTP_400_BAD_REQUEST)
        n = people.follow_everybody(flag) if data.get("all") is True else 0
        people.log(f"{features.FLAGS[flag]['label']} {'on' if data['on'] else 'off'} for everybody" + (f", and {n} exceptions taken away" if n else ""))
        hub.push({"type": "features", "source": "app", "features": now})
        return Response({"features": features.describe(), "server": load_config()["name"]})


class AdminView(APIView):
    """The admin portal: who uses the server, and what each of them may use."""

    authentication_classes = [AdminAuthentication]

    def get(self, request, what: str = "overview"):
        if what == "overview":
            return Response(people.overview())
        if what == "log":
            return Response({"log": people.history()})
        return Response({"error": "There is nothing here"}, status=status.HTTP_404_NOT_FOUND)

    def post(self, request, what: str):
        d = request.data if isinstance(request.data, dict) else {}
        more: dict = {}
        try:
            if what == "add":
                more = {"made": people.add(d.get("name"))}
            elif what == "key":
                more = {"made": people.new_key(str(d.get("id") or ""))}
            elif what == "change":
                people.change(d.get("ids"), d)
            elif what == "remove":
                people.remove(d.get("ids"))
            elif what == "app":
                before, now = features.app(), features.set_app(**{k: d.get(k) for k in ("open", "message", "keysOnly", "address")})
                if before["open"] != now["open"]:
                    people.log("Codeville is open for everybody again" if now["open"] else "Codeville switched off for everybody")
                if before["keysOnly"] != now["keysOnly"]:
                    people.log("From another computer, only people with their own key get in" if now["keysOnly"] else "The server's token works from other computers again")
                if not now["open"] and d.get("stop") is True:
                    more = {"stopped": _stop_everything()}
            else:
                return Response({"error": "There is nothing here"}, status=status.HTTP_404_NOT_FOUND)
        except ValueError as err:
            return Response({"error": str(err)}, status=status.HTTP_400_BAD_REQUEST)
        hub.push({"type": "features", "source": "app", "features": features.flags()})
        return Response({**people.overview(), **more})


def _stop_everything() -> int:
    """Stops every agent, the team and every command that runs."""
    run, n = team.current(), 0
    if run and run.state not in activity.ENDED:
        try:
            team.Team(hub).stop(run.id)
            n += 1
        except team.TeamProblem:
            pass
    for r in activity.show()["running"]:
        n += bool(agent.stop(r["id"]))
    n += sum(stop_run(i) for i in list(_handles))
    term.close_all()
    return n


def _skill_error(err: "skills.SkillProblem") -> Response:
    return Response({"error": err.problem["what"], "problem": err.problem}, status=err.status)


def _skills_of(root: str, **more) -> Response:
    return Response({"skills": skills.list_skills(root), "writing": skills.writing(root), "engine": team.engine_label(team.pick_engine()), **more})


class _SkillsAction(APIView):
    """What every skills call shares: a project folder in, the project's skills out, and problems in plain words."""

    serializer = FolderSerializer

    def post(self, request):
        s = self.serializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        try:
            return _skills_of(d["path"], **self.act(d))
        except skills.SkillProblem as err:
            return _skill_error(err)
        except team.TeamProblem as err:
            return _team_error(err)

    def act(self, d: dict) -> dict:
        return {}


class SkillsView(_SkillsAction):
    """The project's skills."""


class SkillsBuildView(_SkillsAction):
    """Makes the skills that come from facts: commands, layout, tests. No AI."""

    def act(self, d: dict) -> dict:
        return skills.build(d["path"])


class SkillsWriteView(_SkillsAction):
    """Asks an agent that may only read to write skills for this project. It works on; ask SkillsView how it goes."""

    def act(self, d: dict) -> dict:
        skills.write_with_ai(d["path"], hub)
        return {}


class SkillRemoveView(_SkillsAction):
    serializer = SkillSerializer

    def act(self, d: dict) -> dict:
        skills.remove(d["path"], d["name"])
        return {}


class SkillSaveView(_SkillsAction):
    """Adds a skill the person wrote, or changes the one called `replaces`."""

    serializer = SkillSaveSerializer

    def act(self, d: dict) -> dict:
        return {"saved": skills.save(d["path"], d["name"], d["description"], d["body"], d["replaces"])}


class SkillDraftView(_SkillsAction):
    """AI writes one skill from a sentence. The answer fills the form; nothing is saved."""

    serializer = SkillDraftSerializer

    def act(self, d: dict) -> dict:
        return {"draft": skills.draft(d["path"], d["idea"], hub)}


class SkillTryView(_SkillsAction):
    """Shows how a skill will work on one request, before it is saved."""

    serializer = SkillTrySerializer

    def act(self, d: dict) -> dict:
        return {"trial": skills.try_out(d["path"], d["name"], d["description"], d["body"], d["task"], hub, d["replaces"])}


class SkillsFromView(_SkillsAction):
    """Skills from a git repository: what it offers, or a copy of the ones that were picked."""

    serializer = SkillsFromSerializer

    def act(self, d: dict) -> dict:
        return skills.from_repository(d["path"], d["url"], d.get("names"))


class AIEditView(APIView):
    """Asks the chosen model to apply an instruction to one file. Returns the proposed file; nothing is saved here."""

    def post(self, request):
        s = AIEditSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        root, target, err = _project_file(d["path"], d["file"])
        if err:
            return err
        text, size, err = _read_text(target)
        if err:
            return err
        if size > MAX_FILE_BYTES:
            return _ai_error(ai.AIProblem(ai.problem("This file is too long to edit with AI here", [f"{size:,} bytes"], "Ask Claude Code in the Chat instead.")))
        try:
            return Response(ai.edit(d.get("provider") or None, target.relative_to(root).as_posix(), d.get("content", text), d["instruction"], d.get("lines")))
        except ai.AIProblem as err:
            return _ai_error(err)


class EnginesView(APIView):
    """The command-line AI engines on this computer: installed or not, and the account each is signed in to."""

    def get(self, request):
        return Response({"engines": engines.status(refresh=request.query_params.get("refresh") == "1"),
                         "keys": keyagent.ready_engines(), "keyAgent": bool(keyagent.opencode_path())})


class EngineLoginView(APIView):
    """Opens the engine's own sign-in in a terminal. Codeville never sees the account's password or token."""

    def post(self, request):
        s = EngineSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            return Response(engines.login(s.validated_data["engine"]))
        except engines.EngineProblem as err:
            return Response({"error": err.problem["what"], "problem": err.problem}, status=err.status)


class GitChangesView(APIView):
    def post(self, request):
        s = FolderSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            return Response(gitops.changes(s.validated_data["path"]))
        except gitops.GitProblem as err:
            return _problem_response(err.problem)


class GitStageView(APIView):
    def post(self, request):
        s = StageSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            gitops.stage(s.validated_data["path"], s.validated_data["files"], s.validated_data["stage"])
            return Response(gitops.changes(s.validated_data["path"]))
        except gitops.GitProblem as err:
            return _problem_response(err.problem)


class GitStartView(APIView):
    """Starts keeping versions of a project that has none."""

    def post(self, request):
        s = FolderSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            gitops.begin(s.validated_data["path"])
        except gitops.GitProblem as err:
            return _problem_response(err.problem)
        return Response({"started": True})


class GitCommitView(APIView):
    def post(self, request):
        s = CommitSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            result = gitops.commit(s.validated_data["path"], s.validated_data["message"], s.validated_data["simple"])
        except gitops.GitProblem as err:
            return _problem_response(err.problem)
        hub.push({"type": "git.commit", "source": "git", **result})
        return Response(result)


class GitPushView(APIView):
    def post(self, request):
        s = PushSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            result = gitops.push(s.validated_data["path"], s.validated_data["setUpstream"])
        except gitops.GitProblem as err:
            return _problem_response(err.problem)
        hub.push({"type": "git.push", "source": "git", **result})
        return Response(result)


class AgentSendView(APIView):
    def post(self, request):
        s = AgentSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        state.set_root(d["path"])
        people.sent_message(request.user.person)
        checkpoints.before(hub, d["path"], d["prompt"], plan=d["plan"])
        try:
            run_id = agent.send_prompt(
                d["prompt"], d["path"], hub, model=d["model"] or None, accept_edits=d["acceptEdits"],
                session_id=d["sessionId"] or None, fresh=d["fresh"], engine=d["engine"] or "claude", allow_denied=d["allowDenied"],
                attach=d["attach"], plan=d["plan"],
                on_output=lambda line, stream, rid: hub.output({"runId": rid, "line": line, "stream": stream}),
            )
        except agent.AgentProblem as err:
            return _problem_response(err.problem)
        return Response({"runId": run_id}, status=status.HTTP_202_ACCEPTED)


def _classified_files(root: Path) -> list:
    files = analysis_steps.scan_files(root)["files"]
    analysis_steps.classify_layers(files, analysis_steps.detect_stack(root, files))
    return files


class MapPromptView(APIView):
    """The prompt that asks the connected agent to read the code and write the project map."""

    def post(self, request):
        s = FolderSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        root = Path(s.validated_data["path"]).resolve()
        return Response({"prompt": agentmap.map_prompt(_classified_files(root)), "file": agentmap.MAP_FILE})


class MapClearView(APIView):
    """Forgets the agent's map, so the town goes back to what the file names say."""

    def post(self, request):
        s = FolderSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        target = Path(s.validated_data["path"]).resolve() / agentmap.MAP_FILE
        existed = target.is_file()
        if existed:
            target.unlink()
        return Response({"cleared": existed})


class StopView(APIView):
    def post(self, request):
        run_id = str((request.data or {}).get("runId", ""))
        stopped = agent.stop(run_id) or stop_run(run_id)
        return Response({"stopped": stopped})


def _open_project(path: str) -> Response:
    analysis = analyze_project(path, hub.push)
    state.set_root(analysis["root"])
    Project.objects.update_or_create(root=analysis["root"], defaults={"name": analysis["name"], "kind": analysis["kind"]})
    return Response(analysis, status=status.HTTP_201_CREATED)


class TemplatesView(APIView):
    def get(self, request):
        return Response({"templates": projects.list_templates(), "parent": projects.usual_place()})


class NewProjectView(APIView):
    def post(self, request):
        s = NewProjectSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            path = projects.create(s.validated_data["parent"], s.validated_data["name"], s.validated_data["template"])
        except gitops.GitProblem as err:
            return _problem_response(err.problem)
        return _open_project(path)


class CloneView(APIView):
    def post(self, request):
        s = CloneSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            path = projects.clone(s.validated_data["parent"], s.validated_data["url"])
        except gitops.GitProblem as err:
            return _problem_response(err.problem)
        return _open_project(path)


class DoctorView(APIView):
    def get(self, request):
        return Response({"checks": doctor.check()})


class AgentStatusView(APIView):
    def get(self, request):
        return Response(connector.status())


class AgentDisconnectView(APIView):
    def post(self, request):
        try:
            return Response(connector.disconnect())
        except gitops.GitProblem as err:
            return _problem_response(err.problem)


class AgentConnectView(APIView):
    def post(self, request):
        try:
            return Response(connector.connect())
        except gitops.GitProblem as err:
            return _problem_response(err.problem)


def _team_error(err: "team.TeamProblem") -> Response:
    return Response({"error": err.problem["what"], "problem": err.problem}, status=err.status)


class TeamView(APIView):
    """The development team: its roles, this computer's settings for them, and the current run."""

    def get(self, request):
        run = team.current()
        return Response({**team.describe(request.query_params.get("path") or None), "run": run.public() if run else None})


class TeamSettingsView(APIView):
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        team.save_settings(data)
        return Response(team.describe(data["path"] if isinstance(data.get("path"), str) else None))


class _AgentsAction(APIView):
    """The person's own agents: a project folder in, the agents out, and problems in plain words."""

    serializer = FolderSerializer

    def post(self, request):
        s = self.serializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        try:
            more = self.act(d) or {}
        except myagents.AgentFileProblem as err:
            return Response({"error": err.problem["what"], "problem": err.problem}, status=err.status)
        except team.TeamProblem as err:
            return _team_error(err)
        return Response({"agents": myagents.list_agents(d["path"]), "starters": myagents.STARTERS, "scripts": myagents.scripts(d["path"]), **more})

    def act(self, d: dict) -> dict:
        return {}


class AgentsView(_AgentsAction):
    """The agents in the project and the person's own."""


class AgentSaveView(_AgentsAction):
    """Adds an agent, or changes the one called `name`."""

    serializer = AgentSaveSerializer

    def act(self, d: dict) -> dict:
        return {"saved": myagents.save(d["path"], d["scope"], d["agent"], d["name"] or None)}


class AgentRemoveView(_AgentsAction):
    serializer = AgentFileSerializer

    def act(self, d: dict) -> dict:
        myagents.remove(d["path"], d["scope"], d["name"])
        return {}


class AgentDraftView(_AgentsAction):
    """AI writes an agent from one sentence. The answer fills the form; nothing is saved."""

    serializer = AgentDraftSerializer

    def act(self, d: dict) -> dict:
        return {"draft": myagents.draft(d["path"], d["idea"], hub)}


class AgentAllowView(_AgentsAction):
    """The person allows the commands of an agent whose file they did not write here."""

    serializer = AgentAllowSerializer

    def act(self, d: dict) -> dict:
        myagents.allow(d["path"], d["scope"], d["name"], d["commands"])
        return {}


class AgentTellView(_AgentsAction):
    """What the agent will be told, word for word."""

    serializer = AgentTellSerializer

    def act(self, d: dict) -> dict:
        return {"told": myagents.told(d["path"], d["agent"])}


class AgentTryView(_AgentsAction):
    """The agent shows how it works on one request. It can only read, and nothing is saved."""

    serializer = AgentTrySerializer

    def act(self, d: dict) -> dict:
        return {"answer": myagents.try_out(d["path"], d["agent"], d["task"], hub)}


class ActivityView(APIView):
    """Every agent that is working or waiting now, the last ones that ended, and when to notify."""

    def get(self, request):
        return Response({**activity.show(), "notify": activity.notify_settings()})


class NotifyView(APIView):
    def post(self, request):
        return Response({"notify": activity.save_notify(request.data if isinstance(request.data, dict) else {})})


class TeamStartView(APIView):
    """Gives a request to the Lead. The Lead picks the team, and the run waits for the person to agree."""

    def post(self, request):
        s = TeamStartSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        state.set_root(s.validated_data["path"])
        try:
            run = team.Team(hub).start(s.validated_data["path"], s.validated_data["request"], s.validated_data["attach"])
        except team.TeamProblem as err:
            return _team_error(err)
        return Response(run.public(), status=status.HTTP_202_ACCEPTED)


class TeamAnswerView(APIView):
    """The person's answer at a gate: the team pick, the design, or a high security finding."""

    def post(self, request):
        s = TeamAnswerSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        try:
            run = team.Team(hub).answer(d["runId"], d["gate"], roles=d.get("roles"), approve=d["approve"], proceed=d["proceed"])
        except team.TeamProblem as err:
            return _team_error(err)
        return Response(run.public())


class TeamStopView(APIView):
    def post(self, request):
        try:
            run = team.Team(hub).stop(str((request.data or {}).get("runId", "")))
        except team.TeamProblem as err:
            return _team_error(err)
        return Response(run.public())


class _MemoryAction(APIView):
    """A project folder in, what is remembered there out."""

    serializer = FolderSerializer

    def post(self, request):
        s = self.serializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        project = sessions.project_of(d["path"])
        try:
            changed = self.act(project, d, request.data)
        except (memory.MemoryProblem, sessions.NotFound) as err:
            return Response({"error": err.problem["what"], "problem": err.problem}, status=getattr(err, "status", 404))
        if changed:
            memory.tell(hub, project)
        return Response({"memories": memory.listing(project), "settings": memory.settings(), "searchChoices": memory.search_choices(), "store": database.where()})

    def act(self, project: str, d: dict, raw: dict) -> bool:
        return False


class MemoryView(_MemoryAction):
    """Everything that is kept or suggested for this project, and the person's own."""


class MemorySaveView(_MemoryAction):
    serializer = MemorySerializer

    def act(self, project: str, d: dict, raw: dict) -> bool:
        if d["id"] is None:
            memory.add(project, d["text"] or "", d["kind"] or "rule", bool(d["everywhere"]))
        else:
            memory.change(project, d["id"], d["text"], d["kind"], d["everywhere"], d["kept"])
        return True


class MemoryRemoveView(_MemoryAction):
    serializer = MemoryIdSerializer

    def act(self, project: str, d: dict, raw: dict) -> bool:
        return memory.remove(project, d["id"])


class MemorySettingsView(_MemoryAction):
    def act(self, project: str, d: dict, raw: dict) -> bool:
        memory.save_settings(raw)
        return False


class CheckpointsView(APIView):
    """The points this project can go back to, newest first."""

    def post(self, request):
        s = FolderSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        return Response({"checkpoints": checkpoints.listing(s.validated_data["path"])})


class CheckpointLookView(APIView):
    """Which files going back would change. Changes nothing."""

    def post(self, request):
        s = CheckpointSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        try:
            return Response(self.act(d))
        except checkpoints.CheckpointProblem as err:
            return Response({"error": err.problem["what"], "problem": err.problem}, status=err.status)

    def act(self, d: dict) -> dict:
        return checkpoints.look(d["path"], d["id"])


class CheckpointBackView(CheckpointLookView):
    def act(self, d: dict) -> dict:
        return checkpoints.back(d["path"], d["id"], d["files"], hub)


class SessionsView(APIView):
    """The project's earlier conversations, newest first, or the ones that fit `q`."""

    def post(self, request):
        s = SessionFindSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        rows, how = sessions.find(sessions.project_of(s.validated_data["path"]), s.validated_data["q"], memory.settings()["search"])
        return Response({"sessions": [sessions.show(x) for x in rows], "searchedBy": how})


class SessionBriefView(APIView):
    """What another conversation would be told about this one."""

    def post(self, request):
        s = SessionIdSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            return Response({"brief": sessions.brief(sessions.project_of(s.validated_data["path"]), s.validated_data["id"], True)})
        except sessions.NotFound as err:
            return Response({"error": err.problem["what"], "problem": err.problem}, status=404)


class SessionRemoveView(APIView):
    def post(self, request):
        s = SessionIdSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            sessions.remove(sessions.project_of(s.validated_data["path"]), s.validated_data["id"], hub)
        except sessions.NotFound as err:
            return Response({"error": err.problem["what"], "problem": err.problem}, status=404)
        return Response({"removed": True})


# ---------- the Explorer, search, git beyond commit and push, suggestions and terminals ----------

class _Act(APIView):
    """Checks what was sent, does one thing, and turns a problem into an answer."""

    takes = FolderSerializer

    def post(self, request):
        s = self.takes(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            return Response(self.act(s.validated_data) or {"ok": True})
        except (files.FileProblem, checkpoints.CheckpointProblem, term.TermProblem, ai.AIProblem, toolbox.ToolProblem, handoff.HandoffProblem, explain.ExplainProblem, skills.SkillProblem) as err:
            return Response({"error": err.problem["what"], "problem": err.problem}, status=err.status)
        except sessions.NotFound as err:
            return Response({"error": err.problem["what"], "problem": err.problem}, status=404)
        except gitops.GitProblem as err:
            return _problem_response(err.problem)

    def act(self, d: dict):
        raise NotImplementedError


def _mine(path: str, op: str) -> None:
    hub.push({"type": "file.change", "source": "app", "path": path, "op": op, "quiet": True})


class FilesListView(_Act):
    """One folder of the project."""

    takes = FolderListSerializer

    def act(self, d):
        return files.children(d["path"], d["folder"])


class FilesAllView(_Act):
    def act(self, d):
        found = files.every(d["path"])
        return {"files": found[:20_000], "more": max(0, len(found) - 20_000)}


class FilesMakeView(_Act):
    takes = FileMakeSerializer

    def act(self, d):
        files.make(d["path"], d["file"], d["folder"])
        _mine(d["file"], "create")


class FilesRenameView(_Act):
    takes = FileRenameSerializer

    def act(self, d):
        files.rename(d["path"], d["file"], d["to"])
        _mine(d["file"], "delete")
        _mine(d["to"], "create")


class FilesDeleteView(_Act):
    takes = FileMakeSerializer

    def act(self, d):
        out = files.delete(d["path"], d["file"])
        _mine(d["file"], "delete")
        return out


class FilesUndoView(_Act):
    """Takes something out of the bin again. `file` is its number."""

    takes = FileMakeSerializer

    def act(self, d):
        path = files.undo(d["path"], d["file"])
        _mine(path, "create")
        return {"file": path}


class SearchView(_Act):
    takes = SearchSerializer

    def act(self, d):
        return files.search(d["path"], {k: v for k, v in d.items() if k != "path"})


class ReplaceView(_Act):
    takes = ReplaceSerializer

    def act(self, d):
        out = files.replace(d["path"], {k: v for k, v in d.items() if k not in ("path", "files")}, d["files"])
        for p in out["files"][:200]:
            _mine(p, "edit")
        return out


class GitVersionsView(_Act):
    takes = VersionsSerializer

    def act(self, d):
        files.place(d["path"], d["file"])
        return gitops.versions(d["path"], d["file"], d["staged"])


class GitBranchesView(_Act):
    def act(self, d):
        return gitops.branches(d["path"])


class GitSwitchView(_Act):
    takes = BranchSerializer

    def act(self, d):
        return gitops.switch(d["path"], d["name"], d["create"])


class GitPullView(_Act):
    def act(self, d):
        return gitops.pull(d["path"])


class GitDiscardView(_Act):
    takes = StageSerializer

    def act(self, d):
        for f in d["files"]:
            files.place(d["path"], f)
        point = checkpoints.take(d["path"], f"Discard changes in {', '.join(d['files'][:3])}", "discard")
        # Only what the checkpoint holds can come back, so nothing else is thrown away.
        lost = [f for f in d["files"] if f in point["left"] or (f in point["files"] and not point["files"][f][0])]
        if lost:
            raise gitops.GitProblem(problem("This cannot be undone here, so it was not done", [f"Codeville keeps no copy of {lost[0]}"], "Discard it in the terminal: git restore <file>"))
        gitops.discard(d["path"], d["files"])
        for f in d["files"]:
            _mine(f, "edit")
        return {"undo": point["id"], "files": len(d["files"])}


class GitMessageView(_Act):
    """A commit message written by the AI in use, from the staged changes."""

    def act(self, d):
        return ai.commit_message(gitops.diff_text(d["path"], leave=checkpoints._SECRET))


class CompleteView(_Act):
    takes = CompleteSerializer

    def act(self, d):
        if checkpoints._SECRET.search(d["file"].rsplit("/", 1)[-1]):
            return {"text": "", "model": ""}
        return ai.complete(d["file"], d["before"], d["after"])


class TermsView(_Act):
    def act(self, d):
        return {"terms": term.every(d["path"])}


class TermOpenView(_Act):
    takes = TermOpenSerializer

    def act(self, d):
        return term.open_one(d["path"], d["cols"], d["rows"], hub)


class TermView(_Act):
    """Typing, a new size, or closing it."""

    takes = TermSerializer

    def act(self, d):
        if d["close"]:
            term.close(d["id"])
        elif "data" in d:
            term.write(d["id"], d["data"])
        elif "cols" in d and "rows" in d:
            term.resize(d["id"], d["cols"], d["rows"])
        else:
            return {"busy": term.working(d["id"])}


# ---------- running the project, names in the code, phones ----------

class RunTargetsView(_Act):
    """The ways to run this project, and what is missing for them."""

    def act(self, d):
        return code.targets(d["path"])


class RunToolsView(APIView):
    """The tools projects are built with, and whether this computer has them."""

    def get(self, request):
        return Response({"tools": toolbox.tools(), "helper": toolbox.helper()})


def _setup(d: dict, begin) -> dict:
    """Starts a setup, answers what it asks, or stops it."""
    if d["stop"]:
        toolbox.stop(d.get("id", ""))
    elif d.get("yes") is not None:
        toolbox.answer(d.get("id", ""), d["yes"])
    elif d.get("kind"):
        begin(d)
    return {"job": toolbox.current()}


class RunSetupView(_Act):
    takes = SetupSerializer

    def act(self, d):
        return _setup(d, lambda d: toolbox.set_up(d["kind"], hub, d["helps"]))


class CodeDefinitionView(_Act):
    takes = NameSerializer

    def act(self, d):
        return code.definitions(d["path"], d["name"], d["file"], d["line"])


class CodeSymbolsView(_Act):
    takes = NameSerializer

    def act(self, d):
        return code.symbols(d["path"], d["name"])


class CodeUsagesView(_Act):
    takes = NameSerializer

    def act(self, d):
        return code.usages(d["path"], d["name"])


class PhonesView(_Act):
    def act(self, d):
        return phones.show(d["path"])


class PhonesSetupView(_Act):
    takes = PhoneSetupSerializer

    def act(self, d):
        return _setup(d, lambda d: phones.set_up(d["kind"], d["licence"], d["helps"], hub))


class PhoneView(_Act):
    """One phone: on, off, its screen, a touch, a site or the app on it, and why the app broke."""

    takes = PhoneSerializer

    def act(self, d):
        if d["act"] == "start":
            phones.start(d["id"])
        elif d["act"] == "stop":
            phones.stop(d["id"])
        elif d["act"] == "screen":
            return phones.screen(d["id"])
        elif d["act"] == "touch":
            phones.touch(d["id"], d)
        elif d["act"] == "web":
            phones.open_web(d["id"], d["port"])
        elif d["act"] == "app":
            return {"app": phones.open_app(d["id"], d["path"], d["cwd"])}
        else:
            return {"text": phones.crash(d["id"])}


# ---------- what a finished conversation leaves behind ----------

class HandoffsView(_Act):
    def act(self, d):
        return {"kits": handoff.listing(d["path"]), "settings": handoff.settings(), "helper": toolbox.helper()}


class HandoffMakeView(_Act):
    takes = HandoffSerializer

    def act(self, d):
        return {"kit": handoff.make(d["path"], d["id"], hub, d["ai"])}


class HandoffOneView(_Act):
    takes = HandoffSerializer

    def act(self, d):
        return handoff.one(d["path"], d["id"])


class HandoffFileView(_Act):
    takes = HandoffSerializer

    def act(self, d):
        out = handoff.write_file(*handoff.for_file(d["path"], d["id"]))
        _mine(out, "edit")
        return {"file": out}


class HandoffSkillView(_Act):
    takes = HandoffSkillSerializer

    def act(self, d):
        if d["drop"]:
            handoff.drop_skill(d["path"], d["id"])
            return {"dropped": True}
        return {"skill": handoff.keep_skill(d["path"], d["id"], d["name"], d["description"], d["body"])}


class HandoffSettingsView(_Act):
    takes = HandoffSettingsSerializer

    def act(self, d):
        return handoff.save_settings(d)


# ---------- how it works ----------

class ExplainView(_Act):
    def act(self, d):
        return explain.overview(d["path"])


class ExplainOneView(_Act):
    takes = ExplainSerializer

    def act(self, d):
        return explain.one(d["path"], d["kind"], d["id"].strip("/"))


class ExplainWordsView(_Act):
    takes = ExplainSerializer

    def act(self, d):
        return explain.words(d["path"], d["kind"], d["id"].strip("/"), d["simple"], hub)
