"""What a developer expects from an editor beyond the file on the screen: ways to run the project, where a name is defined,
who uses it, and every class and function by name.

There is no language server in here. Names are found by the shapes of a definition in each language, which works in every
project at once, without an install and before the code compiles. It does not know types: when two classes have a method of
the same name, both are listed, the likeliest first."""

from __future__ import annotations

import json
import os
import re
import shlex
import sys
from pathlib import Path
from typing import Optional

from . import files, toolbox
from .analysis.commands import _folders, _python, _read, find_commands, java_tool
from .events import problem

MAIN = re.compile(r"\bstatic\s+(?:public\s+)?(?:final\s+)?void\s+main\s*\(|^\s*void\s+main\s*\(\s*\)|^\s*fun\s+main\s*\(", re.M)
PACKAGE = re.compile(r"^\s*package\s+([\w.]+)", re.M)
SKIP_SCRIPTS = re.compile(r"^(pre|post)|install|prepare|prepublish|eject")
APP_SCRIPTS = ("dev", "start", "serve", "develop", "preview")
CODE = "*.ts,*.tsx,*.js,*.jsx,*.mjs,*.cjs,*.mts,*.cts,*.vue,*.svelte,*.py,*.java,*.kt,*.kts,*.scala,*.groovy,*.go,*.rs,*.rb,*.php,*.cs,*.swift,*.dart,*.c,*.h,*.cc,*.cpp,*.hpp,*.m,*.lua,*.sh,*.sql,*.ex,*.exs"


# ---------------------------------------------------------------------------------------------- ways to run it

def _then(first: str, second: str) -> str:
    """Two commands, the second only when the first worked. The old PowerShell does not know &&."""
    return f"{first}; if ($?) {{ {second} }}" if os.name == "nt" else f"{first} && {second}"


def _page() -> str:
    """The command that shows a folder's index.html. It uses Codeville's own Python, because many people have none."""
    script = str(Path(__file__).resolve().parent.parent / "show_page.py")
    if os.name == "nt":  # PowerShell starts a program in quotes only after &
        return "& " + " ".join("'" + p.replace("'", "''") + "'" for p in (sys.executable, script))
    return shlex.join([sys.executable, script])


def _mains(root: Path, folder: Path, listing: list) -> list:
    """[(class with its package, file)] of the Java and Kotlin programs in a folder."""
    base = "" if folder == root else folder.relative_to(root).as_posix() + "/"
    out = []
    for f in listing:
        if not f.startswith(base) or not f.endswith((".java", ".kt")) or "/test/" in f or len(out) >= 12:
            continue
        text = _read(root / f, 120_000)
        if MAIN.search(text):
            pack = PACKAGE.search(text)
            stem = Path(f).stem + ("Kt" if f.endswith(".kt") else "")
            out.append((f"{pack.group(1)}.{stem}" if pack else stem, f))
    return out


def targets(root: str) -> dict:
    """{targets: [{id, name, about, command, cwd, kind}], java, needs}. kind: app, program, script, test, build or phone. The
    first one is what "Run" does when the person has not picked another."""
    base = Path(root).resolve()
    listing = files.every(root)
    out, needs, java = [], [], None

    def add(kind: str, name: str, command: str, folder: Path, about: str = "") -> None:
        cwd = "" if folder == base else folder.relative_to(base).as_posix()
        tid = f"{cwd}|{command}"
        if all(t["id"] != tid for t in out):
            out.append({"id": tid, "kind": kind, "name": name, "about": about or command, "command": command, "cwd": cwd})

    def need(kind: str, why: str) -> None:
        if all(n["kind"] != kind for n in needs):
            needs.append({"kind": kind, "title": toolbox.KINDS[kind][0], "why": why})

    for folder in _folders(base):
        area = "" if folder == base else f"{folder.name}: "
        pkg = folder / "package.json"
        if pkg.is_file():
            try:
                data = json.loads(_read(pkg))
                data = data if isinstance(data, dict) else {}
            except ValueError:
                data = {}
            scripts = {k: v for k, v in (data.get("scripts") or {}).items() if isinstance(v, str)}
            deps = {**(data.get("dependencies") or {}), **(data.get("devDependencies") or {})}
            runner = "pnpm" if (folder / "pnpm-lock.yaml").is_file() else "yarn" if (folder / "yarn.lock").is_file() else "npm"
            install = deps and not (folder / "node_modules").is_dir()
            call = lambda n: _then(f"{runner} install", f"{runner} run {n}") if install else f"{runner} run {n}"  # noqa: E731
            if "expo" in deps or "react-native" in deps:
                expo = "expo" in deps
                for system, title in (("android", "Android"), ("ios", "iPhone")):
                    cmd = f"npx expo start --{system}" if expo else f"npx react-native run-{system}"
                    add("phone", f"{area}Run on {title}", _then(f"{runner} install", cmd) if install else cmd, folder, "Expo" if expo else "React Native")
            for n in sorted(scripts, key=lambda s: (APP_SCRIPTS.index(s) if s in APP_SCRIPTS else 9)):
                if not SKIP_SCRIPTS.search(n) and n != "test" and len(n) < 60 and re.fullmatch(r"[\w:.\-]+", n):
                    add("app" if n in APP_SCRIPTS else "script", f"{area}{n}", call(n), folder, scripts[n][:120])
            if not toolbox.which("node"):
                need("node", "This project runs on Node.js, and it is not on this computer")
        py = _python(folder)
        if py == "python" and not toolbox.which("python") and toolbox.which("python3"):
            py = "python3"
        if (folder / "manage.py").is_file():
            add("app", f"{area}Django site", f"{py} manage.py runserver", folder, "manage.py runserver")
        for name in ("main.py", "app.py", "server.py", "run.py", "bot.py"):
            for where in (folder / name, folder / "app" / name, folder / "src" / name):
                text = _read(where, 60_000) if where.is_file() else ""
                rel = where.relative_to(folder).as_posix() if text else ""
                m = re.search(r"^(\w+)\s*=\s*(FastAPI|Flask)\(", text, re.M)
                if m and m.group(2) == "FastAPI":
                    add("app", f"{area}FastAPI server", f"{py} -m uvicorn {rel[:-3].replace('/', '.')}:{m.group(1)} --reload", folder, rel)
                elif m:
                    add("app", f"{area}Flask server", f"{py} -m flask --app {rel[:-3].replace('/', '.')} run --debug", folder, rel)
                elif "streamlit" in text and re.search(r"^import streamlit|^from streamlit", text, re.M):
                    add("app", f"{area}Streamlit app", f"{py} -m streamlit run {rel}", folder, rel)
                elif re.search(r"""^if __name__ == ['"]__main__['"]""", text, re.M):
                    add("program", f"{area}{rel}", f"{py} {rel}", folder, "Python program")
        tool = java_tool(folder)
        if tool:
            name, exe = tool
            build = "".join(_read(folder / n, 200_000) for n in ("pom.xml", "build.gradle", "build.gradle.kts"))
            spring = "spring-boot" in build or "org.springframework.boot" in build
            android = "com.android.application" in build or "libs.plugins.android.application" in build or (folder / "app" / "src" / "main" / "AndroidManifest.xml").is_file()
            mains = [] if android else _mains(base, folder, listing)
            wants = re.search(r"<(?:maven\.compiler\.(?:release|source)|java\.version|release)>\s*(?:1\.)?(\d+)", build) or re.search(r"(?:JavaLanguageVersion\.of\(|JavaVersion\.VERSION_|jvmToolchain\()\s*(?:1_)?(\d+)", build)
            java = java or {"tool": name, "wrapper": exe not in ("mvn", "gradle"), "wants": int(wants.group(1)) if wants else 0, "spring": spring, "android": android}
            if android:
                add("phone", f"{area}Run on Android", f"{exe} installDebug", folder, "Builds the app and puts it on the phone")
            elif spring:
                add("app", f"{area}Spring Boot app", f"{exe} {'spring-boot:run' if name == 'Maven' else 'bootRun'}", folder, mains[0][0] if mains else "")
            for cls, f in mains[: 0 if spring else 12]:
                if name == "Maven":
                    cmd = f'{exe} -q compile exec:java "-Dexec.mainClass={cls}"'
                elif re.search(r"""\bapplication\b|id\s*\(?['"]application['"]""", build) and cls in build:
                    cmd = f"{exe} -q --console=plain run"
                else:
                    cmd = _then(f"{exe} -q classes", f'java -cp "{os.pathsep.join(["build/classes/java/main", "build/classes/kotlin/main", "build/resources/main"])}" {cls}')
                add("program", f"{area}{cls.rsplit('.', 1)[-1]}", cmd, folder, f)
            if exe in ("mvn", "gradle") and not toolbox.which(exe):
                need("maven" if name == "Maven" else "gradle", f"This project is built with {name}, and it is not on this computer")
        elif folder == base and any(f.endswith(".java") for f in listing):
            java = java or {"tool": "", "wrapper": False, "wants": 0, "spring": False, "android": False}
            for cls, f in _mains(base, folder, listing):
                add("program", cls.rsplit(".", 1)[-1], f'java "{f}"', folder, f)
        if (folder / "pubspec.yaml").is_file():
            add("phone", f"{area}Flutter app", "flutter run", folder, "Runs on the phone that is on")
        if (folder / "go.mod").is_file() and (folder / "main.go").is_file():
            add("program", f"{area}Go program", "go run .", folder, "main.go")
        if (folder / "Cargo.toml").is_file() and (folder / "src" / "main.rs").is_file():
            add("program", f"{area}Rust program", "cargo run", folder, "src/main.rs")
        if (folder / "docker-compose.yml").is_file() or (folder / "compose.yaml").is_file():
            add("script", f"{area}Docker services", "docker compose up", folder, "compose")
        if (folder / "index.html").is_file() and not pkg.is_file():
            add("app", f"{area}Web page", _page(), folder, "index.html on this computer")
    if java:
        home = toolbox.java_home()
        java["version"] = toolbox.java_version(os.path.join(home, "bin", "java")) if home else 0
        if not home:
            need("java", "This project is written in Java, and no JDK is on this computer")
    for c in find_commands(base):
        if c["kind"] in ("test", "build"):
            add(c["kind"], c["label"].replace(" · ", ": ") if c["cwd"] else c["label"].split(" · ")[-1], c["command"], base / c["cwd"] if c["cwd"] else base)
    order = {"app": 0, "phone": 1, "program": 2, "script": 3, "test": 4, "build": 5}
    out.sort(key=lambda t: (order[t["kind"]], bool(t["cwd"])))
    return {"targets": out[:60], "java": java, "needs": needs, "setup": toolbox.current(), "helper": toolbox.helper()}


# ---------------------------------------------------------------------------------------------- names

NAME = re.compile(r"[A-Za-z_$][\w$]{0,120}")
_WORDS = r"(?:public|private|protected|internal|static|final|abstract|async|override|synchronized|default|native|readonly|virtual|sealed|open|suspend|inline|export|declare|const|unsafe|extern|pub(?:\([^)]*\))?)"
_TYPES = "class|interface|enum|record|struct|trait|type|object|module|namespace|protocol|extension|mixin|union"
_NOT = r"(?!\s*(?:return|new|throw|await|yield|else|case|in|of|and|or|not|if|for|while|switch|import|from|delete|typeof|assert|echo|print)\b)"


def _shapes(name: str) -> str:
    n = f"(?P<name>{name})"
    each = [
        rf"\b(?:{_TYPES})\s+(?:class\s+)?{n}(?![\w$])",
        rf"\b(?:def|func|fn|function\s*\*?|fun|sub|defp?|macro_rules!)\s+(?:self\.)?(?:\([^)]*\)\s*|<[^>]*>\s*|[\w.]+(?:\.|::))?{n}(?![\w$])",
        rf"\b(?:const|let|var|val)\s+(?:mut\s+)?{n}(?![\w$])\s*(?::[^=]*)?(?:=|$|;|\n)",
        rf"^{n}\s*(?::[^=()]+)?=(?!=)",
        # a method or field of Java, C#, Kotlin or C: words, a type, the name, and then its parameters or value
        rf"^{_NOT}\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:{_WORDS}\s+)*(?:<[^>]+>\s*)?[A-Za-z_][\w.$]*(?:<[^;(){{}}=]*>)?(?:\[\])*[?*&]*\s+[*&]*{n}\s*\([^;]*$",
        rf"^\s*(?:{_WORDS}\s+)+[A-Za-z_][\w.$]*(?:<[^;(){{}}=]*>)?(?:\[\])*\??\s+{n}\s*(?:=|;)",
        # a method or a field with a function in a class of JavaScript or TypeScript
        rf"^\s+{_NOT}(?:{_WORDS}\s+|get\s+|set\s+|\*\s*)*#?{n}\s*(?:<[^>]*>)?\([^)]*\)?\s*(?::[^{{=]+)?\{{\s*$",
        rf"^\s+(?:{_WORDS}\s+)*#?{n}\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>",
    ]
    # Python wants each group name once, and the place of the name is found again below.
    return "|".join(f"(?:{s})" for s in each).replace("(?P<name>", "(?:")


def _places(found: dict, name: re.Pattern) -> list:
    out = []
    for f in found["files"]:
        for m in f["matches"]:
            at = list(name.finditer(m["hit"]))
            if not at:
                continue
            text = (m["before"].lstrip("…") + m["hit"] + m["after"]).strip()
            out.append({"path": f["path"], "line": m["line"], "col": m["col"] + at[-1].start(), "len": len(at[-1].group()), "text": text[:220], "name": at[-1].group()})
    return out


_FAMILY = [("ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts", "vue", "svelte"), ("java", "kt", "kts", "scala", "groovy"), ("c", "h", "cc", "cpp", "hpp", "m")]


def _family(path: str) -> str:
    ext = path.rsplit(".", 1)[-1].lower()
    return next((f[0] for f in _FAMILY if ext in f), ext)


def _together(a: str, b: str) -> int:
    """How many folders two files share, from the top."""
    n = 0
    for x, y in zip(a.split("/")[:-1], b.split("/")[:-1]):
        if x != y:
            break
        n += 1
    return n


def _is_test(path: str) -> bool:
    return bool(re.search(r"(^|/)(tests?|__tests__|spec)/|\.(test|spec)\.|(^|/)test_|_test\.|Test\.(java|kt)$", path))


def definitions(root: str, name: str, file: str = "", line: int = 0) -> dict:
    """Where a name is made, the likeliest place first: the same file, then the same language, then the rest."""
    if not NAME.fullmatch(name):
        return {"places": []}
    exact = re.escape(name)
    found = files.search(root, {"query": _shapes(exact), "regex": True, "case": True, "include": CODE})
    places = _places(found, re.compile(rf"(?<![\w$]){exact}(?![\w$])"))
    if file:
        places = [p for p in places if _family(p["path"]) == _family(file)] or places
    here = [p for p in places if p["path"] == file]
    before = [p["line"] for p in here if not line or p["line"] <= line]

    def rank(p: dict) -> tuple:
        own_file = Path(p["path"]).stem == name
        kind = bool(re.search(rf"\b(?:{_TYPES}|def|func|fn|function|fun)\b", p["text"]))
        same = p["path"] == file
        near = same and before and p["line"] == max(before)
        return (not (own_file and name[:1].isupper()), not same, not near if same else False, _is_test(p["path"]), not kind, -_together(p["path"], file), p["path"].count("/"), p["path"], p["line"])

    seen, out = set(), []
    for p in sorted(places, key=rank):
        if (p["path"], p["line"]) not in seen:
            seen.add((p["path"], p["line"]))
            out.append(p)
    return {"places": out[:40]}


def symbols(root: str, q: str) -> dict:
    """Classes and functions of the whole project by a part of their name."""
    letters = re.sub(r"[^\w$]", "", q)
    if len(letters) < 2:
        return {"places": []}
    part = rf"[\w$]*{re.escape(letters)}[\w$]*"
    shape = rf"\b(?:{_TYPES}|def|func|fn|function\s*\*?|fun)\s+(?:self\.)?(?:\([^)]*\)\s*)?{part}|^\s*(?:{_WORDS}\s+)+[\w.$<>\[\], ?]+\s+{part}\s*\(|^\s*(?:export\s+)?const\s+{part}\s*(?::[^=]+)?="
    places = _places(files.search(root, {"query": shape, "regex": True, "case": False, "include": CODE}), re.compile(part, re.I))
    low = letters.lower()
    places.sort(key=lambda p: (not p["name"].lower().startswith(low), _is_test(p["path"]), len(p["name"]), p["path"]))
    return {"places": places[:80]}


def usages(root: str, name: str) -> dict:
    """Every line that says the name as a whole word."""
    if not NAME.fullmatch(name):
        raise files.FileProblem(problem("Put the cursor on a name first", ["There is no name of code there"], "Click on a class, a function or a variable, then try again."))
    return files.search(root, {"query": name, "regex": False, "case": True, "word": True, "include": CODE})
