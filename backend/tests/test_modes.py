"""Running a project, jumping to code, Java, setting up tools and phones, handoffs, and how a project works."""
import hashlib
import io
import json
import os
import subprocess
import tarfile
import time
import zipfile
from pathlib import Path

import pytest

from test_memory import talk, unix
from visualizer import agent, code, explain, handoff, memory, phones, sessions, skills, team, toolbox
from visualizer.hub import hub
from visualizer.models import Event, Kit, Memory, Session
from visualizer.parsers.java import java_reports, parse_java_build


@pytest.fixture(autouse=True)
def own(tmp_path, monkeypatch):
    """Every test has its own tools, no AI, and no job of another test."""
    monkeypatch.setattr(toolbox, "config_dir", lambda: tmp_path / "cv")
    monkeypatch.setattr(handoff, "config_dir", lambda: tmp_path / "cv")
    monkeypatch.setattr(explain, "config_dir", lambda: tmp_path / "cv")
    monkeypatch.setattr(memory, "_file", lambda: tmp_path / "memory.json")
    monkeypatch.setattr(toolbox, "helper", lambda: "")
    monkeypatch.setattr(toolbox, "_job", None)
    for k in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
        monkeypatch.delenv(k, raising=False)
    explain._cache.clear()
    phones._starting.clear()
    yield
    toolbox.stop()


def put(root, files):
    for name, text in files.items():
        p = Path(root, name)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf8")
    return root


@pytest.fixture
def shop(tmp_path):
    return put(tmp_path / "shop", {
        "package.json": json.dumps({"name": "shop", "scripts": {"dev": "vite", "test": "vitest", "build": "vite build"}, "dependencies": {"react": "18"}}),
        "README.md": "# Shop\n\nA small shop where people order fruit.\n",
        "web/src/cart/CartPage.tsx": "/** The cart, where a person changes how many they want. */\nimport { addToCart } from './cartApi';\nexport function CartPage() {\n  return addToCart(1);\n}\n",
        "web/src/cart/cartApi.ts": "// Talks to the server about the cart.\nexport async function addToCart(id: number) {\n  return fetch('/api/cart/' + id);\n}\n",
        "server/cart/views.py": '"""Answers what the cart asks. Prices come from the database."""\n\n\ndef add_to_cart(request, pk):\n    return total(pk)\n\n\ndef total(pk):\n    return pk\n',
        "server/cart/test_cart.py": "from server.cart.views import total\n\n\ndef test_total():\n    assert total(1) == 1\n",
    })


def ask(auth, url, root, **body):
    return auth.post(url, {"path": str(root), **body}, format="json")


def until(check, seconds=8):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        got = check()
        if got:
            return got
        time.sleep(0.03)
    raise AssertionError("it took too long")


# ---------- running the project ----------

def test_the_ways_to_run_a_project(auth, shop):
    t = ask(auth, "/api/run/targets", shop).json()
    dev = next(x for x in t["targets"] if x["kind"] == "app")
    first = "npm install; if ($?) { npm run dev }" if os.name == "nt" else "npm install && npm run dev"  # PowerShell 5 has no &&
    assert (dev["command"], dev["cwd"]) == (first, "")  # nothing is installed yet
    assert t["targets"][0] == dev and {"test", "build"} <= {x["kind"] for x in t["targets"]}


def test_a_maven_project_says_what_it_needs(tmp_path, monkeypatch):
    root = put(tmp_path / "j", {"pom.xml": "<project><properties><maven.compiler.release>21</maven.compiler.release></properties></project>",
                               "src/main/java/a/App.java": "package a;\npublic class App {\n  public static void main(String[] x) {}\n}\n"})
    monkeypatch.setattr(toolbox, "java_home", lambda n=0: None)
    monkeypatch.setattr(code.toolbox, "which", lambda n: None)
    t = code.targets(str(root))
    assert t["java"]["tool"] == "Maven" and {"java", "maven"} == {n["kind"] for n in t["needs"]}


def test_the_definition_is_the_one_in_the_project(auth, shop):
    r = ask(auth, "/api/code/definition", shop, name="addToCart", file="web/src/cart/CartPage.tsx", line=4).json()["places"]
    assert (r[0]["path"], r[0]["line"]) == ("web/src/cart/cartApi.ts", 2)
    r = ask(auth, "/api/code/definition", shop, name="total", file="server/cart/test_cart.py").json()["places"]
    assert (r[0]["path"], r[0]["line"]) == ("server/cart/views.py", 8)
    assert ask(auth, "/api/code/definition", shop, name="a|b").json()["places"] == []
    assert any(x["name"] == "CartPage" for x in ask(auth, "/api/code/symbols", shop, name="cart").json()["places"])


def test_java_results_are_read(tmp_path):
    put(tmp_path, {"target/surefire-reports/TEST-a.xml": '<testsuite name="a.AppTest" tests="2" failures="1"><testcase name="adds" classname="a.AppTest" time="0.01"/>'
                   '<testcase name="takes" classname="a.AppTest" time="0.02"><failure message="expected: 1 but was: 2">at a.AppTest.takes(AppTest.java:9)</failure></testcase></testsuite>'})
    got = java_reports(str(tmp_path), time.time() - 5)
    assert "takes" in repr(got) and java_reports(str(tmp_path), time.time() + 60) in (None, [], {})
    wrong = parse_java_build(f"[ERROR] COMPILATION ERROR :\n[ERROR] {tmp_path}/src/A.java:[7,12] cannot find symbol\n[ERROR]   symbol: method sun()\nBUILD FAILURE\n", 1)
    assert "cannot find symbol" in repr(wrong) and "line=7" in repr(wrong).replace("'line': ", "line=")


# ---------- setting tools up ----------

def _tgz(name, body=b"#!/bin/sh\necho hi\n"):
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as t:
        i = tarfile.TarInfo(name)
        i.size, i.mode = len(body), 0o755
        t.addfile(i, io.BytesIO(body))
    return out.getvalue()


class _Net(dict):
    def __call__(self, url, timeout=30):
        assert url.startswith("https://")
        body = self[url]
        r = io.BytesIO(body if isinstance(body, bytes) else body.encode())
        r.headers = {"Content-Length": str(len(r.getvalue()))}
        return r


def job(steps, helps=False, monkeypatch=None):
    return toolbox.start("test", "A test setup", steps, hub, helps)


def ended():
    return until(lambda: toolbox.current() if not toolbox.busy() else None)


def test_a_download_is_checked_before_it_is_opened(tmp_path, monkeypatch):
    good = _tgz("tool-1/bin/tool")
    monkeypatch.setattr(toolbox, "_open", _Net({"https://x.org/t.tar.gz": good}))

    def get(digest):
        def go(j):
            into = toolbox.unpack(j, toolbox.download(j, "https://x.org/t.tar.gz", digest), toolbox.home() / "tool")
            toolbox.remember([into / "bin"], {"TOOL_HOME": into})
            return "ok"
        return go

    toolbox.start("test", "Wrong", [("a", "Get it", get("0" * 64))], hub, False)
    end = ended()
    assert end["state"] == "failed" and not (toolbox.home() / "tool").exists()
    toolbox.start("test", "Right", [("a", "Get it", get(hashlib.sha256(good).hexdigest()))], hub, False)
    assert ended()["state"] == "done"
    assert toolbox.env({"PATH": "/mine"})["PATH"].split(os.pathsep) == ["/mine", str(toolbox.home() / "tool" / "bin")]
    assert toolbox.env({"PATH": ""})["TOOL_HOME"].endswith("tool")


@pytest.mark.parametrize("name", ["../evil", "/etc/evil", "a/../../evil"])
def test_a_package_cannot_write_outside_its_folder(tmp_path, monkeypatch, name):
    z = io.BytesIO()
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("ok/a", "a")
        f.writestr(name, "x")
    path = tmp_path / "p.zip"
    path.write_bytes(z.getvalue())
    toolbox.start("test", "Unpack", [("a", "Unpack", lambda j: str(toolbox.unpack(j, path, tmp_path / "in" / "tool")))], hub, False)
    ended()
    assert not (tmp_path / "evil").exists() and not (tmp_path / "in" / "evil").exists() and not Path("/etc/evil").exists()


def test_what_the_ai_proposes_waits_for_a_yes(monkeypatch):
    ran, broken = [], {"n": 0}

    def step(j):
        broken["n"] += 1
        if broken["n"] == 1:
            raise toolbox.ToolProblem({"what": "It broke", "why": ["no licence"], "next": "Try again."})
        return "fixed"

    monkeypatch.setattr(toolbox, "helper", lambda: "Test AI")
    monkeypatch.setattr(team, "read_only", lambda ask, root, hub: ('{"why": "It needs a licence", "commands": ["fixer --yes"], "do": "", "again": false}', False))
    monkeypatch.setattr(toolbox.Job, "program", lambda self, args, *a, **k: ran.append(args) or "")
    toolbox.start("test", "Fix", [("a", "Step", step)], hub, True)
    j = until(lambda: (c := toolbox.current()) and c["state"] == "asking" and c)
    assert j["ask"]["command"] == "fixer --yes" and ran == []
    toolbox.answer(j["id"], True)
    assert ended()["state"] == "done" and ran == [["fixer", "--yes"]]
    # A no: nothing runs, and the setup says what went wrong.
    broken["n"], ran[:] = 0, []
    toolbox.start("test", "Fix", [("a", "Step", step)], hub, True)
    j = until(lambda: (c := toolbox.current()) and c["state"] == "asking" and c)
    toolbox.answer(j["id"], False)
    end = ended()
    assert end["state"] == "failed" and end["problem"]["what"] == "It broke" and ran == []


def test_one_setup_at_a_time_and_it_can_be_stopped(auth, shop):
    def slow(j):
        while True:
            j.note("busy")
            time.sleep(0.02)

    j = toolbox.start("test", "Slow", [("a", "Step", slow)], hub, False)
    assert ask(auth, "/api/run/setup", shop, kind="maven").status_code == 409
    ask(auth, "/api/run/setup", shop, id=j["id"], stop=True)
    assert ended()["state"] == "stopped"


# ---------- phones ----------

FAKE = """#!/bin/sh
echo "$(basename $0) $*" >> "$LOG_TO"
case "$(basename $0) $*" in
  "sdkmanager --licenses"*) cat > /dev/null;;
  "sdkmanager"*) shift; for p in "$@"; do mkdir -p "$ANDROID_HOME/$(echo "$p" | tr ';' '/')"; done
     cp "$0" "$ANDROID_HOME/platform-tools/adb" 2>/dev/null; cp "$0" "$ANDROID_HOME/emulator/emulator" 2>/dev/null; echo "[=====] 100% done";;
  "avdmanager create"*) touch "$ANDROID_HOME/made";;
  "avdmanager list device"*) echo pixel_7;;
  "emulator -accel-check") exit ${ACCEL:-0};;
  "emulator -list-avds") [ -f "$ANDROID_HOME/made" ] && echo Codeville;;
  "emulator -avd"*) touch "$ANDROID_HOME/on"; sleep 20;;
  "adb devices -l") echo "List of devices attached"; [ -f "$ANDROID_HOME/on" ] && echo "emulator-5554 device product:sdk model:Pixel_7";;
  *"emu avd name") echo Codeville; echo OK;;
  *"getprop sys.boot_completed") echo 1;;
  *"screencap -p") printf '\\211PNG\\r\\n\\032\\n\\000\\000\\000\\015IHDR\\000\\000\\004\\070\\000\\000\\011\\140'; head -c 200 /dev/zero;;
  *"logcat"*) printf -- '--------- beginning of crash\\nE/AndroidRuntime( 99): FATAL EXCEPTION: main\\nE/AndroidRuntime( 99): java.lang.NullPointerException: price\\nE/AndroidRuntime( 99): 	at shop.Cart.total(Cart.kt:12)\\n';;
esac
exit 0
"""


@pytest.fixture
def android(tmp_path, monkeypatch):
    """Google's list and tools, played by a small script."""
    sdk = tmp_path / "sdk"
    monkeypatch.setattr(phones, "sdk", lambda: sdk)
    monkeypatch.setattr(phones, "OS", "linux")
    monkeypatch.setenv("LOG_TO", str(tmp_path / "calls"))
    monkeypatch.setattr(toolbox, "java_home", lambda n=0: str(tmp_path))
    monkeypatch.setattr(toolbox, "which", lambda n: None)
    monkeypatch.setattr(phones, "ANDROID", [("room", "Room", lambda j: "ok"), *phones.ANDROID[2:]])
    z = io.BytesIO()
    with zipfile.ZipFile(z, "w") as f:
        for n in ("sdkmanager", "avdmanager"):
            i = zipfile.ZipInfo(f"cmdline-tools/bin/{n}")
            i.external_attr = 0o755 << 16
            f.writestr(i, FAKE)
    xml = ('<sdk:r xmlns:sdk="x"><remotePackage path="cmdline-tools;latest"><archives><archive><complete><checksum>bad</checksum><url>win.zip</url></complete><host-os>windows</host-os></archive>'
           f'<archive><complete><size>1</size><checksum type="sha1">{hashlib.sha1(z.getvalue()).hexdigest()}</checksum><url>linux.zip</url></complete><host-os>linux</host-os></archive></archives></remotePackage></sdk:r>')
    monkeypatch.setattr(toolbox, "_open", _Net({phones.REPO + "repository2-3.xml": xml, phones.REPO + "linux.zip": z.getvalue()}))
    yield SimpleCalls(tmp_path / "calls")
    for p in phones._starting.values():
        p.kill()
        p.wait()


class SimpleCalls:
    def __init__(self, path):
        self.path = path

    def all(self):
        return self.path.read_text() if self.path.exists() else ""


@unix
def test_android_is_set_up_with_one_press(auth, shop, android):
    assert ask(auth, "/api/phones/setup", shop, kind="android").status_code == 400  # Google's terms first
    r = ask(auth, "/api/phones/setup", shop, kind="android", licence=True).json()["job"]
    assert r["state"] == "working" and [s["id"] for s in r["steps"]][-2:] == ["phone", "start"]
    end = until(lambda: toolbox.current() if not toolbox.busy() else None, 30)
    assert end["state"] == "done", end
    calls = android.all()
    assert "sdkmanager --licenses" in calls and phones.IMAGE in calls and "create avd --name Codeville" in calls and "--device pixel_7" in calls
    page = ask(auth, "/api/phones", shop).json()
    phone = page["phones"][0]
    assert page["android"] and phone["state"] == "on" and phone["id"] == "avd:Codeville" and page["web"] is True
    one = lambda **b: ask(auth, "/api/phones/one", shop, id=phone["id"], **b)  # noqa: E731
    s = one(act="screen").json()
    assert (s["w"], s["h"], s["touch"]) == (1080, 2400, True)
    assert one(act="touch", x=10, y=20).status_code == 200 and "shell input tap 10 20" in android.all()
    assert one(act="touch", text="a b; rm -rf $HOME").status_code == 200
    assert r"input text a%sb\;%srm%s-rf%s\$HOME" in android.all()
    assert one(act="touch", x=10).status_code == 400
    assert one(act="web", port=5173).status_code == 200 and "reverse tcp:5173 tcp:5173" in android.all()
    text = one(act="crash").json()["text"]
    assert text.startswith("FATAL EXCEPTION") and "Cart.kt:12" in text


@unix
def test_a_slow_computer_gets_told_what_to_switch_on(auth, shop, android, monkeypatch):
    monkeypatch.setenv("ACCEL", "1")
    ask(auth, "/api/phones/setup", shop, kind="android", licence=True)
    j = until(lambda: (c := toolbox.current()) and c["state"] == "asking" and c, 20)
    assert j["ask"]["kind"] == "person" and "kvm" in j["ask"]["why"]
    ask(auth, "/api/phones/setup", shop, id=j["id"], yes=False)
    assert ended()["problem"]["what"].startswith("The phone would be too slow")


def test_an_iphone_needs_a_mac(auth, shop, monkeypatch):
    monkeypatch.setattr(phones, "OS", "windows")
    r = ask(auth, "/api/phones/setup", shop, kind="ios")
    assert r.status_code == 400 and "Mac" in r.json()["problem"]["what"]


# ---------- what a conversation leaves behind ----------

def commit(root):
    for a in (["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "First"]):
        subprocess.run(["git", *a], cwd=root, check=True, capture_output=True)


ANSWER = {
    "summary": "The cart can add fruit now. The total is still wrong for two of the same.",
    "done": ["Adding works, see `web/src/cart/cartApi.ts`", "Paying works, see `web/src/pay/Pay.tsx`"],
    "next": ["Fix `total` in `server/cart/views.py`"], "open": [], "decisions": ["Prices stay on the server"],
    "files": [{"path": "server/cart/views.py", "why": "The total is here"}, {"path": "made/up.py", "why": "x"}, {"path": "../../etc/passwd", "why": "x"}],
    "memories": [{"text": "Prices are worked out on the server only.", "kind": "decision"}, {"text": "Read `src/nothing/here.ts` first.", "kind": "fact"}],
    "skill": {"name": "change-the-cart", "description": "How to change the cart. Use when the cart changes.",
              "body": "1. Change `server/cart/views.py`\n2. Change `web/src/cart/cartApi.ts`\n3. Run the tests with pytest and look at the cart."},
}


@pytest.fixture
def helped(monkeypatch):
    monkeypatch.setattr(toolbox, "helper", lambda: "Test AI")
    monkeypatch.setattr(team, "read_only", lambda ask, root, hub: (json.dumps(ANSWER), False))


def test_the_facts_are_free_and_true(auth, shop):
    commit(shop)
    talk(shop, "s1", ("Add a cart", "The cart works."), changed=["web/src/cart/cartApi.ts", str(shop / "server/cart/views.py"), "gone.ts"])
    k = ask(auth, "/api/handoff/make", shop, id="s1").json()["kit"]
    assert k["goal"] == "Add a cart" and k["changed"] == ["web/src/cart/cartApi.ts", "server/cart/views.py"] and k["branch"] == "main" and k["by"] == ""
    page = ask(auth, "/api/handoff/one", shop, id="s1").json()["page"]
    assert "The cart works." in page and "gone.ts" not in page
    assert ask(auth, "/api/handoff/one", shop, id="other").status_code == 404


def test_what_the_ai_says_is_checked_against_the_project(auth, shop, helped):
    commit(shop)
    talk(shop, "s1", ("Add a cart", "Done."), changed=["server/cart/views.py"])
    k = handoff.make(str(shop), "s1", hub, wait=True)
    assert k["by"] == "Test AI" and k["next"] == ANSWER["next"]
    assert k["done"] == ANSWER["done"][:1] and [f["path"] for f in k["files"]] == ["server/cart/views.py"]
    assert [m["text"] for m in k["memories"]] == ["Prices are worked out on the server only."] and k["left"] == 4
    m = Memory.objects.get()
    assert not m.kept and m.source == "handoff"  # the person decides
    assert not (shop / ".claude/skills/change-the-cart").exists()
    s = k["skill"]
    assert ask(auth, "/api/handoff/skill", shop, id="s1", name=s["name"], description=s["description"], body=s["body"]).status_code == 200
    assert (shop / ".claude/skills/change-the-cart/SKILL.md").is_file()
    assert ask(auth, "/api/handoff", shop).json()["kits"][0]["skill"]["kept"] is True


def test_the_next_conversation_goes_on_from_it(shop, helped):
    commit(shop)
    talk(shop, "s1", ("Add a cart", "Done."), changed=["server/cart/views.py"])
    handoff.make(str(shop), "s1", hub, wait=True)
    text, _ = memory.for_agent(str(shop), "go on", attach=["s1"])
    assert "Fix `total`" in text and "Prices stay on the server" in text
    (shop / "server/cart/views.py").unlink()
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "Took it out"], cwd=shop, check=True)
    text = sessions.brief(sessions.project_of(str(shop)), "s1", True)
    assert "1 commit came after it: Took it out" in text and "Not there any more: `server/cart/views.py`" in text
    # More was said since: the notes of the whole conversation count again, not the old handoff.
    time.sleep(0.005)
    talk(shop, "s1", ("And the price?", "It is right now."))
    assert "It is right now." in sessions.brief(sessions.project_of(str(shop)), "s1", True)


def test_a_conversation_that_rests_leaves_one_by_itself(shop, helped):
    talk(shop, "s1", ("Add a cart", "Done."), changed=["server/cart/views.py"])
    talk(shop, "s2", ("What is this?", "A shop."))
    assert handoff._due() == []
    Session.objects.update(last=int(time.time() * 1000) - handoff.IDLE - 1000)
    assert [s.id for s in handoff._due()] == ["s1"]
    handoff.make(str(shop), "s1", hub, wait=True)
    assert handoff._due() == []
    sessions.remove(sessions.project_of(str(shop)), "s1", hub)
    assert Kit.objects.count() == 0


def test_the_file_is_never_written_over_somebody_elses(auth, shop):
    talk(shop, "s1", ("Add a cart", "Done."), changed=["server/cart/views.py"])
    ask(auth, "/api/handoff/make", shop, id="s1")
    assert ask(auth, "/api/handoff/file", shop, id="s1").json()["file"] == "HANDOFF.md"
    assert "Add a cart" in (shop / "HANDOFF.md").read_text()
    (shop / "HANDOFF.md").write_text("mine")
    assert ask(auth, "/api/handoff/file", shop, id="s1").status_code == 409 and (shop / "HANDOFF.md").read_text() == "mine"
    assert ask(auth, "/api/handoff/settings", shop, ai=False).json() == {"auto": True, "ai": False, "file": False}


def test_the_handoff_skill_knows_this_project(shop):
    skills.build(str(shop))
    text = (shop / ".claude/skills/handoff/SKILL.md").read_text()
    assert "npm run build" in text and "HANDOFF.md" in text and "server/cart/" in text
    assert skills.called(str(shop), "/handoff now") == "handoff"


# ---------- how it works ----------

def test_features_and_folders_are_explained_from_the_code(auth, shop):
    o = ask(auth, "/api/explain", shop).json()
    f = next(x for x in o["features"] if x["name"] == "Cart")
    assert {x["path"] for x in o["folders"]} >= {"", "web", "web/src/cart", "server/cart"}
    one = ask(auth, "/api/explain/one", shop, kind="feature", id=f["id"]).json()
    by = {x["path"]: x for g in one["groups"] for x in g["files"]}
    assert by["web/src/cart/CartPage.tsx"]["about"] == "The cart, where a person changes how many they want."
    assert by["server/cart/views.py"]["about"] == "Answers what the cart asks."
    assert by["web/src/cart/CartPage.tsx"]["to"][0]["path"] == "web/src/cart/cartApi.ts"
    assert [n["name"] for n in by["server/cart/views.py"]["names"]] == ["add_to_cart", "total"]
    assert one["tests"]["count"] == 1
    d = ask(auth, "/api/explain/one", shop, kind="folder", id="server/cart").json()
    assert d["files"] == 2 and ask(auth, "/api/explain/one", shop, kind="folder", id="nope").status_code == 404


def test_the_words_of_an_ai_are_kept_until_the_code_changes(auth, shop, monkeypatch):
    calls = []
    monkeypatch.setattr(team, "read_only", lambda ask, root, hub: (calls.append(ask) or "It adds fruit.", False))
    where = {"kind": "folder", "id": "server/cart"}
    assert ask(auth, "/api/explain/words", shop, simple=True, **where).json()["text"] == "It adds fruit."
    assert "does not write code" in calls[0] and "views.py" in calls[0]
    assert ask(auth, "/api/explain/one", shop, **where).json()["words"]["text"] == "It adds fruit."
    put(shop, {"server/cart/views.py": "def total(pk):\n    return 2\n"})
    assert ask(auth, "/api/explain/one", shop, **where).json()["words"] is None


def test_what_git_ignores_is_not_the_project(shop):
    put(shop, {".gitignore": "/made/\n", "made/copy.py": "x = 1\n"})
    commit(shop)
    assert not any("made" in x["path"] for x in explain.overview(str(shop))["folders"])


# ---------- the small things the simple window needs ----------

def test_versions_start_without_keys_in_them(auth, shop):
    put(shop, {".env": "KEY=1\n", "node_modules/a/index.js": "x\n"})
    assert ask(auth, "/api/git/start", shop).json() == {"started": True}
    changes = ask(auth, "/api/git/changes", shop).json()["files"]
    names = {f["path"] for f in changes}
    assert ".gitignore" in names and not any(".env" in n or "node_modules" in n for n in names)
    ask(auth, "/api/git/stage", shop, files=sorted(names), stage=True)
    assert ask(auth, "/api/git/commit", shop, message="First").json()["files"] == len(names)
    assert ask(auth, "/api/git/start", shop).status_code == 200


@unix
def test_a_terminal_says_whether_a_program_runs(auth, shop):
    from visualizer import term

    t = ask(auth, "/api/term/open", shop).json()
    try:
        state = lambda: auth.post("/api/term", {"id": t["id"]}, format="json").json()["busy"]  # noqa: E731
        until(lambda: state() is False)
        auth.post("/api/term", {"id": t["id"], "data": "sleep 30\n"}, format="json")
        until(lambda: state() is True)
    finally:
        term.close(t["id"])


def test_the_settings_show_which_tools_are_here(auth, monkeypatch):
    from visualizer import toolbox

    monkeypatch.setattr(toolbox, "which", lambda name: "/x/node" if name == "node" else None)
    monkeypatch.setattr(toolbox, "java_home", lambda at_least=0: None)
    monkeypatch.setattr(toolbox, "run", lambda args, *a, **k: (0, "v22.11.0"))
    tools = {t["kind"]: t["version"] for t in auth.get("/api/run/tools").json()["tools"]}
    assert tools == {"git": "", "java": "", "maven": "", "gradle": "", "node": "22.11.0"}
