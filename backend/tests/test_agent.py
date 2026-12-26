"""The native Claude Code session: how a turn's stream becomes chat lines and events, and how a prompt is started."""
import json

from visualizer import agent
from visualizer.hub import EventHub


def turn(hooked=False, resumed=False, prompt="add a wishlist", cwd="/p"):
    hub = EventHub(persist=False)
    lines = []
    t = agent.Turn(prompt, cwd, hub, lambda line, stream: lines.append((stream, line)), hooked, resumed)
    return t, hub, lines


def feed(t, *events):
    for e in events:
        t.line(json.dumps(e))


INIT = {"type": "system", "subtype": "init", "session_id": "s-1", "model": "claude-x"}


def delta(text):
    return {"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": text}}}


STOP = {"type": "stream_event", "event": {"type": "content_block_stop"}}


def use(name, **inp):
    return {"type": "assistant", "message": {"content": [{"type": "tool_use", "name": name, "input": inp}]}}


def test_a_turn_without_the_plugin_reports_everything_itself():
    t, hub, lines = turn()
    feed(t, INIT, delta("I will add"), delta(" it.\nNow the"), delta(" page."), STOP,
         use("Write", file_path="/p/src/Wishlist.tsx"), use("Bash", command="npm test"),
         use("mcp__codeville__git_status"),
         {"type": "result", "subtype": "success", "is_error": False, "result": "Added the wishlist page.", "session_id": "s-1"})
    # words arrive as whole lines, tools as short arrows
    assert [l for _, l in lines] == ["I will add it.", "Now the page.", "→ Write /p/src/Wishlist.tsx", "→ Bash npm test", "→ codeville: git_status"]
    ev = hub.recent(20)
    assert [e["type"] for e in ev] == ["session.start", "prompt", "tool", "file.change", "tool", "tool", "turn.end"]
    assert all(e["sessionId"] == "s-1" for e in ev)
    assert ev[1]["text"] == "add a wishlist" and ev[3]["path"] == "src/Wishlist.tsx" and ev[3]["op"] == "write"
    assert ev[-1]["source"] == "app" and ev[-1]["message"] == "Added the wishlist page."
    # the project remembers the session, so the next prompt continues it
    assert agent.session_for("/p") == "s-1"
    agent.forget_session("/p")


def test_with_the_plugin_the_hooks_report_and_the_stream_only_feeds_the_chat():
    t, hub, lines = turn(hooked=True)
    feed(t, INIT, delta("Done."), STOP, use("Edit", file_path="/p/a.py"), {"type": "result", "is_error": False, "result": "Done."})
    assert [l for _, l in lines] == ["Done.", "→ Edit /p/a.py"]
    ev = hub.recent(20)
    # the hooks report the tools; this side still carries the whole answer, which the hook cuts short
    assert [e["type"] for e in ev] == ["turn.end"] and ev[0]["message"] == "Done."
    agent.forget_session("/p")


def test_the_chat_gets_the_words_as_they_are_written_and_tools_as_their_own_lines():
    hub = EventHub(persist=False)
    lines = []
    t = agent.Turn("fix it", "/p", hub, lambda line, stream: lines.append((stream, line)), False, False, live=True)
    feed(t, INIT, delta("I will"), delta(" fix it.\n"), STOP, use("Edit", file_path="/p/a.py"), {"type": "result", "is_error": False, "result": "Fixed."})
    assert [(s, l) for s, l in lines if s != "out"] == [("delta", "I will"), ("delta", " fix it.\n"), ("tool", "→ Edit /p/a.py")]
    assert [l for s, l in lines if s == "out"] == ["I will fix it."]  # the terminal still gets whole lines
    agent.forget_session("/p")


def test_a_long_answer_is_kept_whole():
    t, hub, _ = turn()
    answer = "word " * 3000  # 15,000 characters: a plan or a review is often this long
    feed(t, INIT, {"type": "result", "is_error": False, "result": answer})
    assert hub.recent(5)[-1]["message"] == answer
    agent.forget_session("/p")


def did(tid, name, answer, error=False, **inp):
    """One use of a tool and what it answered, as Claude Code 2.1 prints them."""
    return ({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": tid, "name": name, "input": inp}]}},
            {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": tid, "content": answer, **({"is_error": True} if error else {})}]}})


def lists(hub):
    return [[(t["text"], t["state"]) for t in e["items"]] for e in hub.recent(100) if e["type"] == "todo"]


def test_the_to_do_list_is_followed_task_by_task():
    for hooked in (False, True):  # the hooks do not say what is on the list, so it always comes from the stream
        t, hub, _ = turn(hooked=hooked)
        feed(t, INIT, *did("a", "TaskCreate", "Task #1 created successfully: Cart", subject="Cart"),
             *did("b", "TaskCreate", "Task #2 created successfully: Checkout", subject="Checkout"),
             *did("c", "TaskUpdate", "Updated task #1 status", taskId="1", status="in_progress"),
             *did("d", "TaskUpdate", "Task not found", error=True, taskId="2", status="completed"),
             *did("e", "TaskUpdate", "Updated task #1 status", taskId="1", status="completed"),
             *did("f", "TaskUpdate", "Updated task #2 deleted", taskId="2", status="deleted"))
        assert lists(hub) == [[("Cart", "todo")], [("Cart", "todo"), ("Checkout", "todo")], [("Cart", "doing"), ("Checkout", "todo")],
                              [("Cart", "done"), ("Checkout", "todo")], [("Cart", "done")]]
        assert all(e["sessionId"] == "s-1" for e in hub.recent(100) if e["type"] == "todo")
    agent.forget_session("/p")


def test_two_tasks_made_at_once_get_their_own_numbers():
    t, hub, _ = turn()
    (a, a2), (b, b2) = did("a", "TaskCreate", "Task #1 created successfully: One", subject="One"), did("b", "TaskCreate", "Task #2 created successfully: Two", subject="Two")
    feed(t, INIT, a, b, b2, a2, *did("c", "TaskUpdate", "Updated task #2 status", taskId="2", status="completed"))
    assert sorted(lists(hub)[-1]) == [("One", "todo"), ("Two", "done")]
    agent.forget_session("/p")


def test_a_to_do_list_that_is_sent_whole():
    t, hub, _ = turn()
    feed(t, INIT, *did("a", "TodoWrite", "ok", todos=[{"content": "Cart", "status": "in_progress"}, {"content": "Old", "status": "cancelled"}, {"content": " ", "status": "pending"}, "x"]),
         *did("b", "TodoWrite", "ok", todos="broken"))
    assert lists(hub) == [[("Cart", "doing")]]
    agent.forget_session("/p")


def test_the_list_of_a_sub_agent_is_not_the_agents_list():
    t, hub, _ = turn()
    use_, answer = did("a", "TodoWrite", "ok", todos=[{"content": "Its own", "status": "pending"}])
    feed(t, INIT, {**use_, "parent_tool_use_id": "x"}, {**answer, "parent_tool_use_id": "x"})
    assert lists(hub) == []
    agent.forget_session("/p")


def test_the_next_message_goes_on_with_what_was_left_on_the_list():
    t, hub, _ = turn()
    feed(t, INIT, *did("a", "TaskCreate", "Task #1 created successfully: Cart", subject="Cart"))

    def again(*events):
        t2 = agent.Turn("go on", "/p", hub, lambda *_: None, False, True)
        feed(t2, INIT, *events)
        return lists(hub)[-1]

    assert again(*did("b", "TaskUpdate", "Updated task #1 status", taskId="1", status="completed")) == [("Cart", "done")]
    # all of it was done, so what comes next is a new list
    assert again(*did("c", "TaskCreate", "Task #2 created successfully: Search", subject="Search")) == [("Search", "todo")]
    agent.forget_session("/p")


def test_claude_code_is_offered_its_to_do_list_except_for_a_plan():
    allowed = lambda plan: (a := agent.build_args("claude", None, True, None, hooked=True, plan=plan))[a.index("--allowedTools") + 1].split(",")  # noqa: E731
    assert {"TodoWrite", "TaskCreate", "TaskUpdate"} <= set(allowed(False))
    assert not {"TodoWrite", "TaskCreate"} & set(allowed(True))


def test_what_claude_code_was_not_allowed_to_do_is_reported():
    t, hub, _ = turn()
    feed(t, INIT, {"type": "result", "is_error": False, "result": "I could not run the tests.",
                   "permission_denials": [{"tool_name": "Bash", "tool_input": {"command": "npm test"}}]})
    denied = [e for e in hub.recent(10) if e["type"] == "tool"]
    assert len(denied) == 1 and denied[0]["phase"] == "fail" and denied[0]["tool"] == "Bash" and denied[0]["target"] == "npm test"
    agent.forget_session("/p")


def test_a_failed_turn_says_so():
    t, hub, _ = turn()
    feed(t, INIT, {"type": "result", "is_error": True, "result": "Invalid API key · Please run /login"})
    end = hub.recent(5)[-1]
    assert end["type"] == "turn.end" and end.get("failed") is True
    agent.forget_session("/p")


def test_a_continued_conversation_does_not_start_a_new_session():
    t, hub, _ = turn(resumed=True)
    feed(t, INIT, {"type": "result", "is_error": False, "result": "ok"})
    assert [e["type"] for e in hub.recent(20)] == ["prompt", "turn.end"]
    agent.forget_session("/p")


def test_not_signed_in_is_said_in_plain_words():
    t, hub, lines = turn()
    feed(t, INIT, {"type": "result", "is_error": True, "result": "Invalid API key · Please run /login"})
    assert hub.recent(5)[-1]["message"] == agent.SIGN_IN_HELP and ("err", agent.SIGN_IN_HELP) in lines
    # the same when the command fails before the stream starts
    t, hub, _ = turn()
    t.line("Error: Not logged in", "err")
    t.finish(t.failed, failed=True)
    assert hub.recent(5)[-1]["message"] == agent.SIGN_IN_HELP
    agent.forget_session("/p")


def test_a_session_that_is_gone_is_forgotten_so_the_next_prompt_starts_fresh():
    t, _, _ = turn(resumed=True)
    feed(t, INIT)
    assert agent.session_for("/p") == "s-1"
    t.line("No conversation found with session ID: s-1", "err")
    assert agent.session_for("/p") is None and "start a new one" in t.failed


def test_the_command_continues_the_session_and_brings_the_codeville_tools(monkeypatch, tmp_path):
    monkeypatch.setenv("CV_HOME", str(tmp_path))
    args = agent.build_args("claude", "sonnet", True, "s-9", hooked=False)
    assert args[:6] == ["claude", "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"]
    assert args[args.index("--resume") + 1] == "s-9" and args[args.index("--model") + 1] == "sonnet"
    assert args[args.index("--permission-mode") + 1] == "acceptEdits"
    cfg = json.loads(open(args[args.index("--mcp-config") + 1], encoding="utf8").read())
    assert cfg["mcpServers"]["codeville"]["args"][0].replace("\\", "/").endswith("plugin/code-visualizer/scripts/mcp.mjs")
    assert "mcp__codeville" in args[args.index("--allowedTools") + 1]
    # the prompt is never an argument: it goes in on standard input
    assert "add a wishlist" not in args
    # with the plugin installed, the plugin brings the tools itself; a new conversation has nothing to resume
    args = agent.build_args("claude", None, False, None, hooked=True)
    assert "--mcp-config" not in args and "--resume" not in args and "--model" not in args and "--permission-mode" not in args


def test_claude_code_may_not_run_commands_through_codeville_without_asking():
    """Every tool is either pre-approved because it only reads (or saves the map), or it runs a command, and then it is not."""
    from visualizer.tools import list_tools

    names = {t["name"] for t in list_tools()}
    assert set(agent.SAFE_TOOLS) == names - {"run_check", "run_my_command"}
    allowed = agent.build_args("claude", None, True, None, True)
    listed = allowed[allowed.index("--allowedTools") + 1].split(",")
    assert "mcp__codeville__git_status" in listed and "mcp__plugin_code-visualizer_codeville__save_project_map" in listed
    assert not any(t.endswith(("run_check", "run_my_command")) or t in ("mcp__codeville", "mcp__plugin_code-visualizer_codeville") for t in listed)


def test_a_plan_gets_no_tool_that_changes_anything():
    args = agent.build_args("claude", None, True, "s-9", hooked=True, plan=True)
    assert args[args.index("--tools") + 1] == "Read,Grep,Glob,WebFetch,WebSearch,TodoWrite"
    assert "acceptEdits" not in args and "save_project_map" not in args[-1] and "recall" in args[-1]


def test_the_user_can_allow_exactly_what_was_refused_and_nothing_wider(monkeypatch, tmp_path):
    t, hub, _ = turn(cwd=str(tmp_path))
    feed(t, INIT, {"type": "result", "is_error": False, "result": "blocked", "permission_denials": [
        {"tool_name": "Bash", "tool_input": {"command": "npm test -- --watch=false, please"}},
        {"tool_name": "Bash", "tool_input": {"command": "echo a\nrm -rf x"}},  # several lines: cannot be named exactly
        {"tool_name": "WebFetch", "tool_input": {"url": "https://example.com"}},
        {"tool_name": "Bash(rm -rf /)", "tool_input": {}},  # not a tool name
    ]})
    assert agent.allow_rules(agent.denied_for(str(tmp_path))) == ["Bash(npm test -- --watch=false, please)", "WebFetch"]

    started = {}

    class Proc:
        stdin = stdout = stderr = None
        returncode = 0

    def popen(args, **kw):
        started["args"] = args
        raise OSError("stop here")

    monkeypatch.setattr(agent, "claude_path", lambda: "claude")
    monkeypatch.setattr(agent, "plugin_installed", lambda: True)
    monkeypatch.setattr(agent.subprocess, "Popen", popen)
    try:
        agent.send_prompt("go on", str(tmp_path), hub, allow_denied=True)
    except OSError:
        pass
    at = started["args"].index("--allowedTools")
    # each allowed command is its own value, so the comma inside it does not split it
    assert started["args"][at + 2:] == ["Bash(npm test -- --watch=false, please)", "WebFetch"]
    # it held for that one prompt: asking again finds nothing to allow
    try:
        agent.send_prompt("again", str(tmp_path), hub, allow_denied=True)
        assert False, "expected a problem"
    except agent.AgentProblem as err:
        assert err.problem["what"] == "There is nothing to allow any more"
    agent.forget_session(str(tmp_path))


def test_a_normal_prompt_never_carries_extra_permissions(tmp_path):
    t, hub, _ = turn(cwd=str(tmp_path))
    feed(t, INIT, {"type": "result", "is_error": False, "result": "blocked", "permission_denials": [{"tool_name": "Bash", "tool_input": {"command": "npm test"}}]})
    args = agent.build_args("claude", None, True, None, True)
    assert args[args.index("--allowedTools") + 2:] == []
    agent.forget_session(str(tmp_path))


def test_a_turn_reports_how_full_the_conversation_is_and_what_it_cost():
    t, hub, _ = turn()

    def step(sent, out):
        return {"type": "assistant", "message": {"content": [], "usage": {"input_tokens": 2, "cache_read_input_tokens": sent, "cache_creation_input_tokens": 0, "output_tokens": out}}}

    feed(t, INIT, step(30000, 50), step(41000, 120),
         {"type": "result", "is_error": False, "result": "ok", "total_cost_usd": 0.20526, "usage": {"output_tokens": 170},
          "modelUsage": {"claude-x": {"contextWindow": 200000}}})
    usage = hub.recent(5)[-1]["usage"]
    # the last step is what the conversation holds now; earlier steps are not added on top
    assert usage == {"used": 41122, "window": 200000, "out": 170, "cost": 0.2053}
    agent.forget_session("/p")


def test_a_turn_without_usage_numbers_reports_none():
    t, hub, _ = turn()
    feed(t, INIT, {"type": "result", "is_error": False, "result": "ok"})
    assert "usage" not in hub.recent(5)[-1]
    agent.forget_session("/p")


def test_allowing_only_works_in_the_conversation_that_was_refused(monkeypatch, tmp_path):
    cwd = str(tmp_path)
    t, hub, _ = turn(cwd=cwd)  # this turn runs in session s-1
    feed(t, INIT, {"type": "result", "is_error": False, "result": "blocked", "permission_denials": [{"tool_name": "Bash", "tool_input": {"command": "npm test"}}]})
    started = []
    monkeypatch.setattr(agent, "claude_path", lambda: "claude")
    monkeypatch.setattr(agent, "plugin_installed", lambda: True)

    def popen(args, **kw):
        started.append(args)
        raise OSError("stop here")

    monkeypatch.setattr(agent.subprocess, "Popen", popen)
    # another conversation asks to allow: it gets nothing, and nothing is started
    try:
        agent.send_prompt("go on", cwd, hub, session_id="s-other", allow_denied=True)
        assert False, "expected a problem"
    except agent.AgentProblem as err:
        assert err.problem["what"] == "There is nothing to allow any more"
    assert started == []
    agent.forget_session(cwd)
