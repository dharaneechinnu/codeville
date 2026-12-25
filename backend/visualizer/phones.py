"""Android and iPhone on the person's own computer: setting them up, starting them, and running the project on them.

Android works on Windows, macOS and Linux. Apple allows the iPhone simulator on a Mac only; elsewhere this says so and names
the two ways around it. The setup uses the tools of Google and Apple themselves, in the folder where Android Studio would put
them, so both can be used side by side."""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Optional

from . import code, toolbox
from .events import problem
from .toolbox import OS, WINDOWS, Job, ToolProblem, run

API = 35
AVD = "Codeville"
ABI = "arm64-v8a" if toolbox.ARM else "x86_64"
IMAGE = f"system-images;android-{API};google_apis;{ABI}"
LICENCE = "https://developer.android.com/studio/terms"
REPO = "https://dl.google.com/android/repository/"
KEYS = {"back": "4", "home": "3", "recent": "187", "enter": "66", "delete": "67", "power": "26"}
_EXE = ".exe" if WINDOWS else ""
_BAT = ".bat" if WINDOWS else ""
_starting: dict = {}


# ---------------------------------------------------------------------------------------------- Android: where it is

def sdk() -> Path:
    """The Android folder: the one the person has, or the place where Android Studio puts it."""
    usual = {"windows": Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "Android" / "Sdk", "mac": Path.home() / "Library" / "Android" / "sdk"}.get(OS, Path.home() / "Android" / "Sdk")
    named = [os.environ.get(k) for k in ("ANDROID_HOME", "ANDROID_SDK_ROOT")] + [toolbox._state()["env"].get("ANDROID_HOME")]
    return next((Path(p) for p in named if p and Path(p).is_dir()), usual)


def _tool(name: str) -> Optional[str]:
    s = sdk()
    places = {"adb": [s / "platform-tools" / f"adb{_EXE}"], "emulator": [s / "emulator" / f"emulator{_EXE}"],
              "sdkmanager": [s / "cmdline-tools" / "latest" / "bin" / f"sdkmanager{_BAT}", *sorted((s / "cmdline-tools").glob(f"*/bin/sdkmanager{_BAT}"), reverse=True)],
              "avdmanager": [s / "cmdline-tools" / "latest" / "bin" / f"avdmanager{_BAT}", *sorted((s / "cmdline-tools").glob(f"*/bin/avdmanager{_BAT}"), reverse=True)]}
    return next((str(p) for p in places[name] if p.is_file()), None) or toolbox.which(name)


def _env() -> dict:
    s = str(sdk())
    java = toolbox.java_home(17)
    return {"ANDROID_HOME": s, "ANDROID_SDK_ROOT": s, **({"JAVA_HOME": java} if java else {})}


def _avds() -> list:
    exe = _tool("emulator")
    if not exe:
        return []
    code_, out = run([exe, "-list-avds"], 20, more=_env())
    return [l.strip() for l in out.splitlines() if re.fullmatch(r"[\w.\-]+", l.strip())] if code_ == 0 else []


def _adb(*args: str, timeout: float = 15, serial: str = "") -> tuple:
    exe = _tool("adb")
    if not exe:
        return 127, ""
    return run([exe, *(["-s", serial] if serial else []), *args], timeout, more=_env())


def _android_on() -> list:
    """[{serial, avd, name, ready, real}] of what adb sees: emulators, and phones on a cable."""
    c, out = _adb("devices", "-l")
    rows = []
    for line in out.splitlines()[1:] if c == 0 else []:
        m = re.match(r"^(\S+)\s+(device|offline|unauthorized)\b(.*)$", line)
        if not m:
            continue
        serial, state, rest = m.groups()
        real, avd = not serial.startswith("emulator-"), ""
        if not real:
            got = _adb("emu", "avd", "name", serial=serial, timeout=5)[1].splitlines()
            avd = got[0].strip() if got and re.fullmatch(r"[\w.\-]+", got[0].strip()) else ""
        ready = state == "device" and _adb("shell", "getprop", "sys.boot_completed", serial=serial, timeout=8)[1].strip().endswith("1")
        model = re.search(r"model:(\S+)", rest)
        rows.append({"serial": serial, "avd": avd, "name": avd.replace("_", " ") or (model.group(1).replace("_", " ") if model else serial), "ready": ready, "real": real,
                     "note": "Unlock the phone and allow USB debugging" if state == "unauthorized" else ""})
    return rows


# ---------------------------------------------------------------------------------------------- Android: the setup

def _command_tools(job: Job) -> str:
    if _tool("sdkmanager") and _tool("avdmanager"):
        return f"They are in {sdk()}"
    job.note("Asking Google for the newest ones")
    try:
        root = ET.fromstring(toolbox.read_url(REPO + "repository2-3.xml"))  # noqa: S314 - from Google over https
    except ET.ParseError:
        raise ToolProblem(problem("Google's list of tools could not be read", ["It is not what was expected"], "Try again later.")) from None
    host = {"windows": "windows", "mac": "macosx"}.get(OS, "linux")
    for package in root.iter():
        if package.tag.endswith("remotePackage") and package.get("path") == "cmdline-tools;latest":
            for a in package.iter("archive"):
                on = a.find("host-os")
                if on is None or on.text == host:
                    c = a.find("complete")
                    into = toolbox.unpack(job, toolbox.download(job, REPO + c.findtext("url"), c.findtext("checksum"), "sha1"), sdk() / "cmdline-tools" / "latest")
                    toolbox.remember([], {"ANDROID_HOME": sdk()})
                    return f"In {into.parent.parent}"
    raise ToolProblem(problem("Google has no Android tools for this computer", [host], "Install Android Studio yourself, then try again."), sure=True)


def _licence(job: Job) -> str:
    """The person said yes to Google's terms with the box above the button; this hands the yes on."""
    job.program([_tool("sdkmanager"), "--licenses", f"--sdk_root={sdk()}"], 300, "y\n" * 60, _env())
    return "Accepted by you"


def _percent(line: str) -> Optional[float]:
    m = re.search(r"\]\s*(\d{1,3})%", line)
    return int(m.group(1)) / 100 if m else None


def _packages(*names: str):
    def go(job: Job) -> str:
        missing = [n for n in names if not (sdk() / n.replace(";", os.sep)).is_dir()]
        if not missing:
            return "Already here"
        job.program([_tool("sdkmanager"), f"--sdk_root={sdk()}", *missing], 3 * 3600, "y\n" * 60, _env(), _percent)
        still = [n for n in missing if not (sdk() / n.replace(";", os.sep)).is_dir()]
        if still:
            raise ToolProblem(problem("Android could not install a part", still, "Try again."))
        toolbox.remember([sdk() / "platform-tools", sdk() / "emulator"], {"ANDROID_HOME": sdk()})
        return ""

    return go


_FAST = {
    "windows": "Windows has to allow it once: open “Turn Windows features on or off”, tick “Windows Hypervisor Platform”, press OK and restart the computer. If it is ticked already, switch on virtualization (Intel VT-x or AMD SVM) in the BIOS.",
    "linux": "Linux has to allow it once. Run this in a terminal, then log out and in again: sudo usermod -aG kvm $USER. If /dev/kvm is missing, switch on virtualization (Intel VT-x or AMD SVM) in the BIOS.",
    "mac": "This Mac does not let the emulator use its processor directly. Restart it, then try again.",
}


def _fast(job: Job) -> str:
    """Without the processor's help an emulator is far too slow to use, so this asks the person to switch it on."""
    for _ in range(4):
        c, out = run([_tool("emulator"), "-accel-check"], 60, more=_env())
        job.say(out)
        if c == 0:
            return "The processor helps"
        if not job.wait_for({"kind": "person", "what": "One thing only you can do", "why": _FAST[OS], "command": ""}):
            break
    raise ToolProblem(problem("The phone would be too slow here", ["The emulator may not use the processor's virtualization"], _FAST[OS]), sure=True)


def _make_avd(job: Job) -> str:
    if AVD in _avds():
        return "It is here"
    args = [_tool("avdmanager"), "create", "avd", "--name", AVD, "--package", IMAGE]
    _, have = run([_tool("avdmanager"), "list", "device", "-c"], 60, more=_env())
    model = next((d for d in ("pixel_8", "pixel_7", "pixel_6", "pixel_5", "pixel") if d in have.split()), "")
    job.program([*args, *(["--device", model] if model else [])], 180, "no\n", _env())
    return model.replace("_", " ").title()


def _first_start(job: Job) -> str:
    start(f"avd:{AVD}")
    end = time.monotonic() + 420
    while time.monotonic() < end:
        job.note("The first start takes a few minutes")
        if any(d["avd"] == AVD and d["ready"] for d in _android_on()):
            return "It is on"
        gone = _starting.get(f"avd:{AVD}")
        if gone and gone.poll() is not None:
            raise ToolProblem(problem("The phone went off while starting", [_said(AVD)], "Try again."))
        time.sleep(2)
    raise ToolProblem(problem("The phone did not finish starting", ["It took longer than 7 minutes"], "Close other programs, then try again."))


def _log(avd: str) -> Path:
    return toolbox.home() / f"emulator-{avd}.log"


def _said(avd: str) -> str:
    try:
        lines = [l.strip() for l in _log(avd).read_text(encoding="utf8", errors="replace").splitlines() if l.strip()]
        return (next((l for l in reversed(lines) if re.search(r"error|fatal|panic|not enough", l, re.I)), "") or (lines[-1] if lines else "It printed nothing"))[:240]
    except OSError:
        return "It printed nothing"


ANDROID = [
    ("room", "Look for room on the disk", toolbox.room(10, sdk())),
    ("java", "Java, which Android's tools need", toolbox.java(17)),
    ("tools", "Android's own tools from Google", _command_tools),
    ("licence", "Google's terms", _licence),
    ("parts", "The emulator and the build tools", _packages("platform-tools", "emulator", f"platforms;android-{API}")),
    ("image", f"Android {API - 20} for the phone, the largest download", _packages(IMAGE)),
    ("fast", "See if this computer is fast enough for it", _fast),
    ("phone", "Make a phone called Codeville", _make_avd),
    ("start", "Switch it on for the first time", _first_start),
]


# ---------------------------------------------------------------------------------------------- iPhone: on a Mac

def _xcode(job: Job) -> str:
    for _ in range(6):
        c, out = run(["xcodebuild", "-version"], 60)
        if c == 0:
            return out.splitlines()[0]
        inside = Path("/Applications/Xcode.app/Contents/Developer")
        if inside.is_dir():
            why = f"Xcode is here, but this Mac does not use it yet. Run this in a terminal: sudo xcode-select -s {inside} && sudo xcodebuild -license accept"
        else:
            why = "Install Xcode from the App Store. It is free, it needs an Apple account, and it is a large download. Open it once when it is done, then come back here."
        if not job.wait_for({"kind": "person", "what": "One thing only you can do", "why": why, "command": "", "link": "" if inside.is_dir() else "https://apps.apple.com/app/xcode/id497799835"}):
            break
    raise ToolProblem(problem("Xcode is not ready", ["Apple gives the iPhone simulator only with it"], "Install Xcode, then try again."), sure=True)


def _first_launch(job: Job) -> str:
    if run(["xcodebuild", "-checkFirstLaunchStatus"], 60)[0] == 0:
        return "Done before"
    job.program(["xcodebuild", "-runFirstLaunch"], 1800)
    return ""


def _simctl(*args: str, timeout: float = 30) -> tuple:
    return run(["xcrun", "simctl", *args], timeout)


def _ios_devices() -> list:
    c, out = _simctl("list", "devices", "available", "-j")
    try:
        d = json.loads(out)["devices"] if c == 0 else {}
    except (ValueError, KeyError):
        d = {}
    return [{"udid": x["udid"], "name": x["name"], "on": x.get("state") == "Booted", "system": "iOS " + ".".join(re.findall(r"\d+", runtime))}
            for runtime, rows in d.items() if "iOS" in runtime for x in rows if x.get("isAvailable", True)]


def _ios_system(job: Job) -> str:
    if _ios_devices():
        return "Already here"
    job.program(["xcodebuild", "-downloadPlatform", "iOS"], 3 * 3600, read=lambda l: float(m.group(1)) / 100 if (m := re.search(r"(\d+(?:\.\d+)?)%", l)) else None)
    if not _ios_devices():
        raise ToolProblem(problem("The iPhone system did not arrive", ["Xcode shows no iPhone"], "Try again."))
    return ""


def _ios_start(job: Job) -> str:
    phones_ = [d for d in _ios_devices() if d["name"].startswith("iPhone")] or _ios_devices()
    pick = next((d for d in phones_ if d["on"]), phones_[-1])
    start(f"ios:{pick['udid']}")
    job.note(f"Starting {pick['name']}")
    c, out = _simctl("bootstatus", pick["udid"], timeout=600)
    if c:
        raise ToolProblem(problem(f"{pick['name']} did not start", [out[-240:]], "Try again."))
    return pick["name"]


IOS = [("room", "Look for room on the disk", toolbox.room(20)), ("xcode", "Xcode from Apple", _xcode), ("first", "Xcode's own first steps", _first_launch),
       ("system", "The iPhone system, the largest download", _ios_system), ("start", "Switch on an iPhone", _ios_start)]


# ---------------------------------------------------------------------------------------------- what the page shows

def set_up(kind: str, licence: bool, helps: bool, hub) -> dict:
    if kind == "ios":
        if OS != "mac":
            raise ToolProblem(problem("The iPhone simulator runs on a Mac only", ["Apple allows it nowhere else"], "Use a real iPhone with Expo Go, or connect Codeville to a Mac."), sure=True)
        return toolbox.start("ios", "Set up the iPhone simulator", IOS, hub, helps)
    if not licence:
        raise ToolProblem(problem("Google's terms need your yes first", ["Android's tools may only be used with it"], "Read them, tick the box, then press Set it up."), sure=True)
    return toolbox.start("android", "Set up an Android phone", ANDROID, hub, helps)


def _facts() -> dict:
    return {"os": OS, "room": round(shutil.disk_usage(Path.home()).free / toolbox.GB), "sdk": str(sdk()) if _tool("sdkmanager") or _tool("adb") else "", "helper": toolbox.helper()}


def show(root: str) -> dict:
    """Everything of the page in one answer: what is set up, the phones, and how to run this project on them."""
    out: dict = {**_facts(), "job": None, "phones": []}
    job = toolbox.current()
    if job and job["kind"] in ("android", "ios"):
        out["job"] = job
    avds, on = _avds(), _android_on()
    for a in avds:
        now = next((d for d in on if d["avd"] == a), None)
        started = _starting.get(f"avd:{a}")
        state = "on" if now and now["ready"] else "starting" if now or (started and started.poll() is None) else "off"
        out["phones"].append({"id": f"avd:{a}", "system": "android", "name": a.replace("_", " "), "state": state, "real": False, "note": _said(a) if state == "off" and started and started.returncode else ""})
    for d in on:
        if d["real"]:
            out["phones"].append({"id": f"usb:{d['serial']}", "system": "android", "name": d["name"], "state": "on" if d["ready"] else "off", "real": True, "note": d["note"]})
    if OS == "mac":
        rows = _ios_devices()
        out["phones"] += [{"id": f"ios:{d['udid']}", "system": "ios", "name": d["name"], "state": "on" if d["on"] else "off", "real": False, "note": d["system"]}
                          for d in sorted(rows, key=lambda d: (not d["on"], not d["name"].startswith("iPhone")))[:8]]
    out["android"] = bool(avds)
    out["ios"] = any(p["system"] == "ios" for p in out["phones"])
    t = code.targets(root)
    out["runs"] = [x for x in t["targets"] if x["kind"] == "phone"]
    out["web"] = any(x["kind"] == "app" for x in t["targets"])
    return out


def _find(pid: str) -> tuple:
    """(system, the name its tools know it by), or a problem when it is not on."""
    kind, _, key = pid.partition(":")
    if kind == "ios" and re.fullmatch(r"[0-9A-Fa-f-]{36}", key):
        return "ios", key
    for d in _android_on():
        if (kind == "avd" and d["avd"] == key) or (kind == "usb" and d["serial"] == key):
            return "android", d["serial"]
    raise ToolProblem(problem("That phone is off", [], "Switch it on first."), 409, True)


def start(pid: str) -> None:
    kind, _, key = pid.partition(":")
    if kind == "ios" and re.fullmatch(r"[0-9A-Fa-f-]{36}", key):
        c, out = _simctl("boot", key, timeout=120)
        if c and "current state: Booted" not in out:
            raise ToolProblem(problem("The iPhone did not start", [out[-240:]], "Try again."))
        run(["open", "-a", "Simulator"], 30)
        return
    if kind != "avd" or key not in _avds():
        raise ToolProblem(problem("That phone is not here", [], "Look at the list again."), 404, True)
    old = _starting.get(pid)
    if old and old.poll() is None:
        return
    exe = _tool("emulator")
    log = _log(key)
    log.parent.mkdir(parents=True, exist_ok=True)
    with open(log, "wb") as f:
        _starting[pid] = subprocess.Popen([exe, "-avd", key, "-no-boot-anim", "-netdelay", "none", "-netspeed", "full"], stdin=subprocess.DEVNULL, stdout=f, stderr=subprocess.STDOUT,
                                          env={**toolbox.env(), **_env()}, creationflags=toolbox._FLAGS, start_new_session=not WINDOWS)


def stop(pid: str) -> None:
    system, key = _find(pid)
    if system == "ios":
        _simctl("shutdown", key, timeout=60)
    elif pid.startswith("avd:"):
        _adb("emu", "kill", serial=key)
    else:
        raise ToolProblem(problem("Codeville does not switch real phones off", [], "Use its own button."), sure=True)


def screen(pid: str) -> dict:
    """A picture of the phone's screen as it is now, and its size in the phone's own dots."""
    system, key = _find(pid)
    args = ["xcrun", "simctl", "io", key, "screenshot", "--type=png", "-"] if system == "ios" else [_tool("adb"), "-s", key, "exec-out", "screencap", "-p"]
    try:
        r = subprocess.run(args, capture_output=True, timeout=20, stdin=subprocess.DEVNULL, env={**toolbox.env(), **_env()}, creationflags=toolbox._FLAGS)
    except (OSError, subprocess.TimeoutExpired):
        raise ToolProblem(problem("The phone did not show its screen", ["It is busy"], "Wait a moment."), 503, True) from None
    png = r.stdout[r.stdout.find(b"\x89PNG"):] if b"\x89PNG" in r.stdout[:400] else b""
    if len(png) < 100:
        raise ToolProblem(problem("The phone did not show its screen", [r.stderr.decode("utf8", "replace")[-200:] or "It sent no picture"], "Wait a moment."), 503, True)
    return {"png": base64.b64encode(png).decode(), "w": int.from_bytes(png[16:20], "big"), "h": int.from_bytes(png[20:24], "big"), "touch": system == "android"}


def touch(pid: str, d: dict) -> None:
    """A tap, a swipe, a key or some text. Apple gives no way to do this from outside its own window."""
    system, key = _find(pid)
    if system == "ios":
        raise ToolProblem(problem("Tap in the Simulator's own window", ["Apple does not let other programs touch it"], "It is open next to Codeville."), sure=True)
    if d.get("key"):
        args = ["keyevent", KEYS[d["key"]]]
    elif d.get("text"):
        # The phone's own shell reads this, so everything it could take for a command gets a backslash.
        args = ["text", re.sub(r"([^\w@.,:/+-])", r"\\\1", d["text"]).replace("\\ ", "%s")]
        if not d["text"].isascii() or not d["text"].isprintable():
            raise ToolProblem(problem("The phone takes only plain letters from here", ["Android's own tool has this limit"], "Type it on the phone."), sure=True)
    elif "x2" in d:
        args = ["swipe", *(str(int(d[k])) for k in ("x", "y", "x2", "y2")), "250"]
    else:
        args = ["tap", str(int(d["x"])), str(int(d["y"]))]
    c, out = _adb("shell", "input", *args, serial=key)
    if c:
        raise ToolProblem(problem("The phone did not take that", [out[-200:]], "Try again."))


def open_web(pid: str, port: int) -> None:
    """Shows a site that runs on this computer in the phone's browser. Android gets a way to this computer's port first."""
    system, key = _find(pid)
    url = f"http://localhost:{port}"
    if system == "ios":
        c, out = _simctl("openurl", key, url)
    else:
        c, out = _adb("reverse", f"tcp:{port}", f"tcp:{port}", serial=key)
        if c == 0:
            c, out = _adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", url, serial=key)
    if c:
        raise ToolProblem(problem("The phone did not open the page", [out[-240:]], "Wait until the phone is on, then try again."))


def open_app(pid: str, root: str, cwd: str) -> str:
    """Opens the app that Gradle has just put on the phone. Its name is in the build file."""
    system, key = _find(pid)
    base = Path(root, cwd).resolve()
    name = ""
    if base.is_relative_to(Path(root).resolve()):
        for f in (base / "app" / "build.gradle.kts", base / "app" / "build.gradle", base / "build.gradle.kts", base / "build.gradle"):
            if f.is_file():
                m = re.search(r"""applicationId\s*=?\s*\(?["']([\w.]+)["']""", f.read_text(encoding="utf8", errors="replace"))
                if m:
                    name = m.group(1)
                    break
    if system != "android" or not name:
        raise ToolProblem(problem("The name of the app was not found", ["No applicationId in the build file"], "Open the app on the phone."), sure=True)
    c, out = _adb("shell", "monkey", "-p", name, "-c", "android.intent.category.LAUNCHER", "1", serial=key)
    if c or "No activities found" in out:
        raise ToolProblem(problem(f"{name} is not on the phone yet", [out[-160:]], "Run it first."))
    return name


def crash(pid: str) -> str:
    """What the phone wrote when an app broke last, without the noise in front of each line."""
    system, key = _find(pid)
    if system == "ios":
        _, out = _simctl("spawn", key, "log", "show", "--last", "3m", "--style", "compact", "--predicate", "messageType == fault OR eventMessage CONTAINS 'Terminating app'", timeout=60)
    else:
        _, out = _adb("logcat", "-d", "-b", "crash", "-v", "brief", "-t", "300", serial=key, timeout=30)
        at = out.rfind("FATAL EXCEPTION")
        out = re.sub(r"^\w/[^:]{1,60}:\s?", "", out[out.rfind("\n", 0, at) + 1:] if at >= 0 else out, flags=re.M)
    from . import sessions

    text = "\n".join(l for l in out.splitlines() if l.strip() and not l.startswith("---------"))
    return sessions.hide(text[:6000])
