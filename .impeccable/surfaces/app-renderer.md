---
version: 1
slug: "app-renderer"
primary_target: "src/renderer/App.tsx"
related_targets: ["src/renderer/styles.css", "src/renderer/hud.tsx", "src/renderer/aihub.tsx", "src/renderer/minitown.tsx"]
---

Scope: the desktop app window (renderer), mode Operate. Audience: vibe coders and developers on Windows who run a coding agent. Job: see what the agent builds, set up an AI, act on failures fast.

## Direction contract

THESIS: the window is an arcade city-builder. The project is a town; the top bar is a game HUD of resources; setup is a set of level cards. Refuses the grey IDE chrome with text chips everywhere.

OWN-WORLD: night-blue isometric ground (#0D1226 with a faint 2:1 diamond grid), bevelled rounded panels (#161D3A to #1E2750) with a 1px top highlight and a 3px drop, gold 3D buttons for every build or do action (#FFC93C), blue for what is selected (#4D8DFF), green, amber and red lamps for state. Town layer colours stay as they are. Rubik for the interface; Cascadia Mono only for real code, paths and commands.

SIGNATURE: the resource HUD. Files, districts, last test run, changed files and the agent are counters that bump when they change, and toasts pop when a test fails or passes, a commit or push lands, or the agent finishes.

STATE OVER TEXT: status text chips became lamps (Claude Code link, server) and counters; every icon-only control keeps a title and an aria-label. Long paragraphs were cut to one line per screen.

AI HUB: one full-window screen with five big tabs (Accounts, Free keys, Paid keys, Local, Server), each with a count badge. The header always shows which AI the editor uses.

FORM: kind pick (arcade city-builder), chosen by the user. seed:b1b3cd379b2b5cf3

Motion: block rise on the welcome mini town, counter bump, toast spring, lamp blink only for a dead server. All off under reduced motion.
