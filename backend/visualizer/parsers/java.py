"""Java and Kotlin: what Maven, Gradle and the compiler print, and the test reports both of them write."""

from __future__ import annotations

import os
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Optional

from ..events import problem as make_problem
from .common import JAVA_TOOL, ParsedRun, ParsedStep, classify_command, normalize_path, strip_ansi

# Maven: `[ERROR] /p/src/main/java/App.java:[5,9] cannot find symbol`. javac and Gradle: `/p/src/App.java:5: error: ';' expected`.
MVN = re.compile(r"^\[ERROR\]\s+(.+?\.(?:java|kt)):\[(\d+),(\d+)\]\s*(?:error:\s*)?(.+)$")
JAVAC = re.compile(r"^(?:e:\s+)?(?:file://)?(.+?\.(?:java|kt|kts)):(\d+)(?::(\d+))?:?\s+(?:error:\s*)?(.+)$")
SUREFIRE = re.compile(r"^\[ERROR\]\s+([\w.$]+)\.([\w$]+):(\d+)(?:->\S+)?\s+(.+)$")
TOTAL = re.compile(r"Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)\s*$")
GRADLE_FAIL = re.compile(r"^(.+?) > (.+?)(?:\(\))? FAILED$")
GRADLE_AT = re.compile(r"^\s+(\S.*?)(?: at (\w+\.(?:java|kt)):(\d+))?$")
GRADLE_TOTAL = re.compile(r"^(\d+) tests? completed(?:, (\d+) failed)?(?:, (\d+) skipped)?")


def java_tests(command: str) -> bool:
    return classify_command(command) == "test" and bool(JAVA_TOOL.search(command.lower()))


def _compile_errors(text: str) -> list:
    seen, out = set(), []
    for line in strip_ansi(text).splitlines():
        m = MVN.match(line.strip()) or (JAVAC.match(line.strip()) if ": error:" in line or line.startswith("e: ") else None)
        if not m:
            continue
        at = (normalize_path(m.group(1)), int(m.group(2)))
        if at in seen:
            continue
        seen.add(at)
        out.append((*at, m.group(4).strip()))
    return out


def _with_errors(kind: str, found: list) -> ParsedRun:
    steps = []
    for path, line, what in found[:100]:
        steps.append(ParsedStep(name=f"{Path(path).name}:{line}", ok=False, path=path, problem=make_problem(what[:200], [], f"Fix {path}:{line}, then run it again.", file=path, line=line)))
    n, first = len(found), found[0]
    prob = make_problem("1 error stops the build" if n == 1 else f"{n} errors stop the build", [first[2][:200]], f"Fix {first[0]}:{first[1]}, then run it again.", file=first[0], line=first[1])
    return ParsedRun(kind=kind, steps=steps, failed=n, problem=prob)


def _why(text: str) -> tuple:
    """The reason a build stopped that is not in the code."""
    for pattern, why, nxt in [
        (r"JAVA_HOME.*(?:not (?:defined|set)|invalid)|Unable to locate a Java Runtime|java: command not found", "Java is not installed, or JAVA_HOME points to nothing", "Set up Java in Run, then try again."),
        (r"release version (\d+) not supported|invalid target release: (\d+)|Unsupported class file major version", "This project needs a newer Java than the one that ran", "Install the Java version that the project names."),
        (r"Could not resolve|Could not transfer|Could not GET|Unknown host|Connection refused", "A library could not be downloaded", "Check the internet connection, then try again."),
        (r"mvn: (?:command )?not found|'mvn' is not recognized", "Maven is not installed", "Set up Maven in Run, then try again."),
        (r"gradle: (?:command )?not found|'gradle' is not recognized", "Gradle is not installed", "Set up Gradle in Run, then try again."),
    ]:
        if re.search(pattern, text, re.I):
            return why, nxt
    line = next((re.sub(r"^\[ERROR\]\s*", "", l).strip() for l in text.splitlines() if l.startswith("[ERROR]") and len(l) > 12), "")
    m = re.search(r"\* What went wrong:\n(.+(?:\n.+)?)", text)
    return (" ".join((m.group(1) if m else line).split()) or "The build stopped with an error")[:240], "Read the first error in the output, fix it, then run it again."


def parse_java_build(raw: str, exit_code: Optional[int] = None) -> ParsedRun:
    text = strip_ansi(raw)
    bad = exit_code not in (0, None) or (exit_code is None and re.search(r"BUILD (?:FAILURE|FAILED)", text))
    if not bad:
        return ParsedRun(kind="build", passed=1)
    found = _compile_errors(text)
    if found:
        return _with_errors("build", found)
    why, nxt = _why(text)
    return ParsedRun(kind="build", failed=1, problem=make_problem("The build failed", [why], nxt))


def parse_java_test(raw: str, exit_code: Optional[int] = None) -> ParsedRun:
    text = strip_ansi(raw)
    found = _compile_errors(text)
    if found:
        return _with_errors("test", found)
    steps, lines, total, skipped = [], text.splitlines(), 0, 0
    for i, line in enumerate(lines):
        m = SUREFIRE.match(line)
        if m:
            steps.append(_failed(f"{m.group(1)}.{m.group(2)}", m.group(4), None, int(m.group(3))))
            continue
        g = GRADLE_FAIL.match(line)
        if g:
            at = GRADLE_AT.match(lines[i + 1]) if i + 1 < len(lines) else None
            steps.append(_failed(f"{g.group(1)}.{g.group(2)}", at.group(1) if at else "It failed", None, int(at.group(3)) if at and at.group(3) else None))
            continue
        t = TOTAL.search(line)
        if t:
            total, skipped = max(total, int(t.group(1))), max(skipped, int(t.group(4)))
        t = GRADLE_TOTAL.match(line)
        if t:
            total, skipped = int(t.group(1)), int(t.group(3) or 0)
    failed = len(steps)
    if exit_code and not failed:
        why, nxt = _why(text)
        return ParsedRun(kind="test", failed=1, problem=make_problem("The tests did not run", [why], nxt))
    return ParsedRun(kind="test", steps=steps, passed=max(0, total - failed - skipped), failed=failed, skipped=skipped, problem=steps[0].problem if steps else None)


def _failed(name: str, why: str, file: Optional[str], line: Optional[int]) -> ParsedStep:
    at = f"{file}:{line}" if file and line else ""
    return ParsedStep(name=name, ok=False, path=file, problem=make_problem(f"{name} failed", [why.strip()[:240]], f"Fix {at}, then run the test again." if at else "Fix it, then run the test again.", file=file, line=line))


def _reports(cwd: Path, since: float) -> list:
    """JUnit's own report files that this run wrote, in the folder and the modules in it."""
    out = []
    for base in (cwd, *(d for d in sorted(cwd.iterdir()) if d.is_dir() and not d.name.startswith("."))):
        for place in ("target/surefire-reports", "target/failsafe-reports", "build/test-results/test", "build/test-results/testDebugUnitTest"):
            folder = base / place
            if folder.is_dir():
                out += [(f, base) for f in sorted(folder.glob("TEST-*.xml")) if f.stat().st_mtime >= since - 2 and f.stat().st_size < 8_000_000]
    return out[:400]


def java_reports(cwd: str, since: float) -> Optional[ParsedRun]:
    """Every test with its name, its time and where it broke. None when nothing was written: the code did not compile."""
    steps, skipped = [], 0
    try:
        files = _reports(Path(cwd), since)
    except OSError:
        return None
    for path, base in files:
        try:
            suite = ET.parse(path).getroot()  # noqa: S314 - written by the project's own build on this computer
        except (ET.ParseError, OSError):
            continue
        for case in suite.iter("testcase"):
            cls, name = case.get("classname") or suite.get("name") or "", re.sub(r"\(\)$", "", case.get("name") or "test")
            if case.find("skipped") is not None:
                skipped += 1
                continue
            file = next((p.relative_to(cwd).as_posix() for lang in ("java", "kotlin") for ext in ("java", "kt")
                         if (p := base / "src" / "test" / lang / (cls.split("$")[0].replace(".", os.sep) + "." + ext)).is_file()), None)
            bad = case.find("failure")
            bad = case.find("error") if bad is None else bad
            title = f"{cls.rsplit('.', 1)[-1]}.{name}"
            ms = round(float((case.get("time") or "0").replace(",", "")) * 1000, 1)
            if bad is None:
                steps.append(ParsedStep(name=title, path=file, ms=ms))
                continue
            m = re.search(rf"\({re.escape(Path(file).name)}:(\d+)\)", bad.text or "") if file else None
            why = (bad.get("message") or (bad.text or "").strip().splitlines()[0:1] and (bad.text or "").strip().splitlines()[0] or bad.get("type") or "It failed").strip()
            step = _failed(title, why.splitlines()[0] if why else "It failed", file, int(m.group(1)) if m else None)
            step.ms = ms
            steps.append(step)
    if not steps and not skipped:
        return None
    bad = [s for s in steps if not s.ok]
    return ParsedRun(kind="test", steps=steps, passed=len(steps) - len(bad), failed=len(bad), skipped=skipped, problem=bad[0].problem if bad else None)
