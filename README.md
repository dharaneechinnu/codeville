# Codeville

[![Codeville launch video](promo/preview.gif)](promo/launch.mp4)

**Built for vibe coders: your prompts, made visual.** Watch the [narrated launch film](promo/launch.mp4) (58 s), the
[15-second social cut](promo/social.mp4) or the [narrated demo of the real app](promo/demo.mp4), or see the
[launch site](https://dharaneechinnu.github.io/codeville/) (source in `site/`). [Download for Windows](https://github.com/dharaneechinnu/codeville/releases).

## Why Codeville

AI models such as Claude can build software. Many people have an API key for one, and nothing to use it with: a key is a
line of text, not a tool. **Codeville is the bridge between the two.** Paste a key from any provider, pick a model on your
own computer, or use an agent you already sign in to, and you have a complete place to build: a chat that writes the code,
a team that checks it, your app running next to it, and the way back when something went wrong.

- **For people who never wrote code** ("vibe coders"): say what you want and see it run. No terminal, no setup guides.
- **For developers**: a full editor with the shortcuts of VS Code or IntelliJ, run configurations, tests, Java, git and
  terminals, with the same agents in it.
- **Easy where it is usually hard**: one button, **Set it up**, installs what a project or a phone needs. When a step
  fails, your own AI reads the error and proposes the fix. Nothing it proposes runs before you say yes.
- **Nothing is lost between conversations**: each one leaves a handoff, memories and, when there is one, a skill.
- **Yours**: no Codeville account. Your keys, your code and your conversations stay on your computer, and your prompts go
  to the AI you chose and nowhere else.

It runs as a Windows app and as an [extension for VS Code and Cursor](#inside-vs-code-and-cursor). Short messages say what
broke and what to do next.

The visualizers, a 3D block town (one building per feature, one block per file) and a walk-through of your tests, are
**off by default**. The admin switches them on: see [Feature flags](#feature-flags-and-the-admin-portal).

## Two ways to work

Codeville asks once, at the first start. **Settings, How you work** changes it at any time; the project, the conversations
and the keys stay the same.

| | Vibe coder | Developer |
|---|---|---|
| On the screen | The Chat on the left. On the right your app as it runs, at the width of a computer or a phone; the phone; versions; how it works | Explorer, search, source control, the code in tabs, terminals, problems, test runs, and the Chat beside it |
| Start the project | **Run my app** | A Run button that finds every program, test and build of the project (`F5`) |
| When it breaks | What it said last, and **Ask the AI to look at it** | The error in Problems, one click from the line |
| Save | **Save my work**, in plain words. The first time it makes the git repository | Stage, commit, push, branches |
| Undo | **Versions**: back to before any message | The same, and every change side by side |

**Shortcuts** are those of VS Code or those of IntelliJ, also Shift twice to find anything. The list is in Settings.

**Java** works as you expect from an IDE: Codeville finds Maven, Gradle and single files with a `main`, runs and tests
them, puts compile errors into Problems, and goes to a definition (`F12`), its uses (`Shift+F12`) and any class in the
project (`Ctrl+T`). The same goes for Kotlin, Python, Go, Rust, C#, PHP, Ruby, Swift, Dart, TypeScript and others. It reads
the project's text for this and does not run a language server, so it knows names, not types. Java, Maven, Gradle or
Node.js missing? **Set it up** is right there, and in **Settings, Tools for projects**.

## Your app on a phone

**Phones** shows your app on an Android phone or an iPhone inside Codeville, in both ways of working. Press **Set it up**
and watch the steps: room on the disk, Java, Google's own Android tools, Android 15, a phone called Codeville, and its first
start. You tick Google's licence yourself, because only you can. If a step fails and an AI is connected, it reads the error
and proposes a command; you say yes or no.

Then tap, type and press Back or Home on the phone's picture, put your own app or your running website on it, and with
**The app broke: ask the AI** send what the phone wrote down to the Chat. A real Android phone on the cable works too.

An iPhone on the screen needs a Mac, because Apple's simulator runs nowhere else. There Codeville does everything except
installing Xcode, which Apple only lets you do. On Windows and Linux it shows the two other ways: Expo Go, or your own Wi-Fi.

## How it works, by feature and by folder

**How it works** explains the project itself: the way from the screen to the data, every feature, and every folder with its
files, what each is for, what uses it, and which tests cover it. This comes from the code and needs no AI. **Explain in
words** lets your AI read the files and write it up in simple language; files it names that do not exist are left out, and
the text says so when the code has changed since. In the Explorer, right-click a folder for **How this folder works**.

## When a conversation ends

Start a new conversation, or leave one alone for half an hour, and Codeville saves what the next one needs:

- a **handoff**: what was asked, what works now, the next step, what is still open, what was decided and why, the files
  that matter, and the results of the checks;
- **memories** it suggests, such as a rule you gave. You keep or discard them;
- a **skill**, when the work is of a kind that comes again. You keep it with one press, and `/its-name` calls it anywhere.

A new conversation offers **Go on from ...** with the next step in it. That works across AIs: begin with one key, go on with
another. The facts (files, commits, checks) come from Codeville's own records. What the AI adds is checked: a sentence that
names a file which is not there is left out, and passwords and keys are never written down. `/handoff` makes one on the
spot, and it can also be written to `HANDOFF.md`. **Skills, Build skills** also
makes a handoff skill for this project, with its own test commands and places in it. The code is `backend/visualizer/handoff.py`; the switches are in **Settings, When a
conversation ends**.

## What is in the window

This is the Developer window. In Vibe coder mode the same parts are in fewer places.

| Part | What it does |
|---|---|
| Chat | Type a prompt and send it to Claude Code or another AI engine. Your prompt shows at once, the answer is written as it arrives (headings, lists, tables, code blocks with Copy), and each turn lists what the agent did. Esc stops, ↑ brings back your last prompt, and a failed turn has Try again. When Claude Code is stopped because a command needs your OK, **Allow and continue** lets it run those exact commands for the next reply only. |
| Visualizer (off by default) | **Build**: the 3D town; click a block to see the file and open it. **Flow**: the kind of app this is and its user flow, step by step, with the files behind each step. **Test**: a shopper walks the test steps and stops at the one that fails. Rotate, zoom and reset in both. |
| Code | Files in tabs, with colours for about 80 languages, folding, several cursors, find and replace, and marks in the margin for what changed since the last commit. One click shows a file, a double click keeps it. Text you did not save is kept, also when the window closes. When an agent changes an open file you see it at once; when you both changed it, you choose. |
| Explorer | The project by folder or by feature, with git letters. Make, rename, drag and delete files; a delete can be undone for 30 days. |
| Search | Find and replace in all files, with capital letters, whole words, patterns, and which files. A replace can be undone. |
| Source control | Changes side by side, stage, discard with undo, commit with a message the AI can write, push, pull, and branches. Failures say what broke and the next step. |
| Panel | Real terminals (your own shell), Problems (syntax errors in open files and failed tests), and Runs (tests, lint, build). |

While no file is open the Chat has the middle of the window; with a file it moves beside the code. Drag the gaps between
the panes to resize them. Sizes, open tabs and terminals are still there when you come back.

| Keys (Cmd on a Mac) | |
|---|---|
| `Ctrl+P` | Open a file by a part of its name. `:20` goes to a line, `>` runs a command |
| `Ctrl+Shift+P` | All commands |
| `Ctrl+K` | Change the selected lines, or the file, with AI; you see the change before it is saved |
| `Ctrl+L` | Put the selected code in the Chat |
| `Ctrl+Shift+F` | Find in all files |
| `Ctrl+Shift+E`, `Ctrl+Shift+G` | Explorer, Source control |
| `F12`, `Shift+F12`, `Ctrl+T` | Go to where a name is defined, where it is used, any class or function |
| `F5` | Run the project |
| ``Ctrl+` `` | Terminal |
| `Ctrl+B`, `Ctrl+J` | Show or hide the side bar, the panel |

**AI suggestions while you type** are off until you switch them on in the status bar, because each pause is a small
request to your model. Tab takes one. They need a key or a local model.

Not there yet: a debugger, two files side by side, type checks across files, and VS Code's own
extensions. If you need those, use [Codeville inside VS Code or Cursor](#inside-vs-code-and-cursor).

The window comes in a dark and a light theme and follows your computer; pick one yourself in **Settings**. How it is
designed is in [DESIGN.md](DESIGN.md).

On the left are the Explorer, search and source control, then how it works, phones, agents at work, the team, skills and memory. The status bar at the
bottom shows the branch and what changed, problems, the last test run, whether an agent works, and whether Claude Code and Codeville
Server are connected; click one to go there. A toast says when a test or build ends, a commit lands or an agent finishes.

You need no Git and no Python to start: a web page is shown with Codeville's own Python, and "Save my work" offers to set up Git on Windows.

First run: the welcome screen shows three cards: it checks Git, Claude Code and Node.js, helps you connect an AI (Claude
Code in one click, or Codex, a free key, a paid key or a local model through the AI Hub), and lets you open a folder, start a new project from a template (Empty, Node, Python) or copy a repository.

## Parts

| Part | What it is |
|---|---|
| `src/main`, `src/renderer` | The Windows app: Electron, React, three.js, and the Monaco editor and xterm.js (both MIT). |
| `backend/` | Codeville Server: Django and Django REST Framework, SQLite or Postgres, served by waitress. It runs on its own with a settings page, or the window starts it. |
| `plugin/code-visualizer` | The Claude Code plugin. It forwards hook events to the backend. |
| `scripts/prepare-python.mjs` | Builds the Python that ships inside the installer. |
| `scripts/prepare-opencode.mjs` | Fetches OpenCode (MIT), which does the work when you use your own key. Its version and checksum are fixed. In a source checkout run `npm run prepare:opencode` once. |

The backend holds everything that is not drawing: the event stream (`/stream`), the parsers for test, lint, type and
build output, the project analyzer, the command runner, git actions, project templates and the agent tools.

## Run it

```
cd backend
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
cd ..
npm install
npm start          # builds, then opens the window; the window starts the backend for you
```

Tests: `npm test` (the Python tests). Type check: `npm run typecheck`.

For UI work: `npm run backend` in one terminal, `npm run dev:ui` in another, then open
`http://localhost:5180/#base=http://127.0.0.1:<port>&token=<token>` (port and token are in `~/.code-visualizer/config.json`).

## Codeville Server (its own app)

The backend is a separate app. The window starts it on this computer by itself, or connects to one running elsewhere.

```
npm run server                    # or backend\server.cmd on Windows, backend/server elsewhere
python backend/serve.py status    # is it running, where, which version
python backend/serve.py config --port 4317 --name "Studio PC" --remote on
python backend/serve.py token --new
```

`start` prints the address of its settings page. Open it in a browser and paste the token once: it shows the port,
uptime, remote access, the AI that is set up, the local model servers it found, and lets you change the name, port, host,
remote access or the token. Port, host and remote access wait under `next` in the config and apply at the next start,
so `port` always says where the running server is. A new token works at once and the old one stops: give clients the
new one. Settings live in `~/.code-visualizer/config.json` (readable only by you).

By default the server listens on `127.0.0.1` only. With remote access on it listens on the network as well (every
network with host `0.0.0.0`, or one IPv4 address plus `127.0.0.1`), and every call still needs the token. Other
computers connect over **https**: on first start with remote access on, the server makes a self-signed certificate in
`~/.code-visualizer/tls/`, and plain http from another computer is refused, so the token never crosses the network
unencrypted. This computer (the app, the plugin, the CLI) keeps using plain http on `127.0.0.1`. To use it from another
computer, open the **AI Hub, Server**, pick **Another server**, paste its `https://` address, token and certificate
fingerprint (all three are on the server's settings page; `python backend/serve.py status` prints the fingerprint), and
press **Connect**; the window checks the server answers with that certificate, saves the choice in `desktop.json` and
restarts. Deleting the `tls` folder makes a new certificate at the next start; clients then need the new fingerprint.
If that server stops answering, the window starts this computer's server and says so.

## Going back

Before every message in the Chat and every team run, Codeville notes how the project's files are. **Go back to before
this** under a message, or on the team's card, lists what is different now; take off what you want to keep, and put the
rest back. It also covers files that a command changed. Going back can be undone, and the next agent is told about it.

The copies are in `~/.code-visualizer/checkpoints`: the last 50 of a project, for 30 days, each file stored once. Your git
repository is not used for it. Left alone: what git ignores, installed packages, `.env` and key files, and files over
5 MB. Work that Claude Code does in a terminal, outside Codeville, has no such point. The code is
`backend/visualizer/checkpoints.py`.

## Plan first

With **Plan** on in the message box, the agent can only read. It answers with a plan: what you get, the steps and their
files, how to check it, and its questions. Change the plan in place, answer below for a new one, or press **Build this**,
which starts the work in the same conversation. The limit is not a request to the agent: it is started without any tool
that edits or runs commands. Amp has no such mode, so it cannot plan first. The team has its own moment for this: it waits
for your OK on the design.

## The agent's to-do list

For work in several steps, Claude Code and the agent on your own key keep a to-do list. The Chat shows it while they work:
what is done, what they are on now, and what is left. It closes when everything is done, stays open when something is
left, and the next message goes on with it. The agent decides when a list is worth it; ask for one if you want it. Work
that Claude Code does in a terminal, and other agents such as Codex, do not show one. The code is `backend/visualizer/todos.py`.

## Inside VS Code and Cursor

`extension/` is Codeville as an extension: the Chat, the team, agents at work, skills, memory and the AI Hub in a side
panel, in the editor's own colours. Files, source control and the terminal stay the editor's.

```
npm run extension     # release/codeville-<version>.vsix
```

Install it with **Extensions, `…`, Install from VSIX**, in VS Code or Cursor. Then open the Codeville icon and press **Set
up** once: it makes a Python environment in `~/.code-visualizer/app` (it needs Python 3.10 or newer) and fetches OpenCode,
checked against its checksum. With the desktop app installed on Windows it uses that one's Python and OpenCode instead.

- **Ctrl+Alt+L** or a right-click adds the selected code to the chat; right-click a file to add it; the light bulb on a
  problem has **Fix with Codeville**. These fill the message box. You send it.
- The status bar shows who works. A notice appears when an agent needs you, finished or failed and you were not looking.
- All windows share one server, one set of keys and one memory. It starts when needed and stops 10 minutes after the last
  window closed (`CV_IDLE_EXIT`, in minutes). The page never sees the server's token; the extension makes the requests.
- With Remote SSH, WSL or a container it runs there. It is off in folders you do not trust.

| File | What it does |
|---|---|
| `extension/src/server.ts` | Finds, sets up and starts Codeville Server. |
| `extension/src/link.ts` | Requests and the live events. |
| `extension/src/extension.ts` | The panel, the commands, the status bar and the notices. |
| `extension/src/page.ts` | The bridge inside the page: the same one the desktop window has. |

## Build the installer

```
npm run dist       # release\Codeville-Setup-<version>.exe
npm run dist:dir   # unpacked app only, faster for testing: release\win-unpacked
```

The first run downloads the official Python 3.12 "embeddable" zip from python.org into `build/python` and installs the
backend packages from `backend/requirements-runtime.txt`. The installer then needs no Python on the user's computer. It
also bundles the Claude Code plugin. The app icon is `resources/icon.png`. The installer is not code signed yet, so
Windows SmartScreen will warn (More info, then Run anyway).

## Release

`.github/workflows/test.yml` runs the backend tests (Ubuntu and Windows), the type check and the gesture checks on
every push and pull request. Releases are built on GitHub, on a Windows runner, by `.github/workflows/release.yml`:

```
git tag v0.2.0
git push origin v0.2.0
```

The workflow sets the app version from the tag, runs the backend tests, the type check and the gesture tests, builds the
installer and the extension, and publishes a GitHub Release with `Codeville-Setup-<version>.exe`, `Codeville-Setup.exe`,
`codeville-vscode.vsix` and `SHA256SUMS.txt`. The fixed name keeps this link on the newest release, which the launch site's Download buttons use:
https://github.com/dharaneechinnu/codeville/releases/latest/download/Codeville-Setup.exe

To build the installer without releasing, run the Release workflow by hand from the Actions tab; the installer is kept
with the run for 14 days.

## Flow and templates

Many projects are the same kind of app. Every online store has a catalog, a cart, a checkout and orders, whether it is
Amazon or a ten-minute grocery app like Zepto or Blinkit. A **template** is that shared shape, written down once: the
steps a user walks through, in order, and the words that name each step in code.

The analysis (`match_template`, in `backend/visualizer/analysis/templates.py`) picks the template that fits the project
and sorts the project's files into its steps. The **Flow** tab of the visualizer shows the result: the kind of app, the
steps in order with how many frontend, backend and test files each has, the files behind the selected step (click to
open), and the steps a typical app of this kind has that this project does not. In the town, the steps stand in order
on one street, numbered, with a lit road between them.

Templates today, written by hand: Online store, Social app, Blog or content site, Dashboard app. A project that fits
none follows its layers (Screens, Logic, Data, Tests). To add a kind of app, add an entry to `TEMPLATES`.

## Let Claude read the code

File names only say so much: a cart kept in `utils.js` is invisible to a name-based guess. The Flow tab has a button,
**Ask Claude to read the code**. It sends the connected Claude Code a request to read the project and write one small
file, `.codeville/map.json`: the kind of app, the steps a user goes through in order, the files that do each step,
each step's entry file, and one plain line per file. Claude changes nothing else.

When the file is written the town rebuilds from it: each step becomes a house, the entry file its door, and pointing
at any part shows Claude's line for that file. **Read again** refreshes the map after the code has changed; **Forget**
goes back to the name-based guess. The app checks the map before using it: paths that are not in the project are
dropped, and a map with fewer than two usable steps is ignored.

Other agents can do the same over HTTP with the `project_map_request` and `save_project_map` tools. The map is a plain
file in the project, so it can be committed and shared with the team.

## Reading a building

Each feature is one house, and each part of the house is a file. The kind of part says what the file is for, so a
new person can read a project without opening anything:

| Part | Colour | The file is |
|---|---|---|
| Door | Yellow, with a path to the street | The way in: the page or screen people enter through, or the routes file when there are no screens. |
| Window | Light blue | A screen people see (a frontend file). |
| Floor | An orange band at the foot of the storey | The work inside (a backend file). |
| Roof | Green | A test file. A house with no roof has no tests. |
| Storey with no band | The house's own wall colour | Plain structure that carries windows. Not a file. |

Point at any part to see `Door · Cart.tsx` and so on; click or pinch to open it. The database stays its own building
and outside services are small blocks.

The houses stand in a real town: one house per city block, with streets, crossings, sidewalks, lawns and trees,
street lamps, parked and moving cars, and a skyline far away. None of that is a file and none of it can be picked;
it hides in hologram mode. The one exception is the bus: it drives the user flow from step to step and waits at a
stop in front of each step's house. Walls take real colours (brick, stone, stucco, glass) picked per house, so
the town reads as a town; the file parts keep their colours.

## Building styles

The style of the houses is chosen from the kind of app. The style is chosen from the kind of app the project is, so different projects look different at a glance:

| Kind of app | Style | What you see |
|---|---|---|
| Online store | Market street | Shop windows, striped awnings, a sign board on the roof. |
| Social app | Apartment blocks | Balconies, a water tank and a stair house on the roof. |
| Blog or content site | Library row | Arched windows, columns and steps, a pitched roof. |
| Dashboard app | Glass offices | Glass walls, a set-back crown, a mast or a helipad. |
| General app | Workshops | Brick walls, a roller door, a saw-tooth roof and a chimney. |

The style changes the wall surface, the shape of the roof pieces and the trim over the ground floor. The styles are
designed by hand in `src/renderer/buildings.ts`.

## Hand control

The hand button in the Build view turns the town into a full-window hologram and tracks your hand with the camera
(MediaPipe, on this computer; the picture is never shown or sent anywhere). Esc or the same button leaves it.

| Gesture | What it does |
|---|---|
| Point (one finger) | Aims a cursor at the fingertip; the block under it lights up and shows its file name. |
| Pinch while pointing | Opens that block's file in the editor docked on the right, with the AI prompt under it. |
| Open hand | Turns and tilts the town. |
| Two open hands | Zoom. |
| Fist | Holds still. |
| Double pinch (without pointing) | Resets the view. |

The rules live in `src/renderer/gesture.ts` and are checked without a camera by `npm run test:gestures`.

## Project analysis agent

When you import a project, an analysis agent (`backend/visualizer/analysis`) runs six tools in order and reports each
step live (`analysis.step` events): `scan_files`, `read_identity`, `detect_stack`, `classify_layers`, `find_features`
and `summarize`. The report says what the project is (from its README), its frontend, backend, database and outside
services (from package files, `.env` examples and docker-compose), how many files are in each layer, and its features.
It then traces how the buildings connect (`find_connections`): imports between files, frontend calls matched to the
backend routes they hit, files that talk to the database, and files that use an outside service. The town draws these
as links with small packets moving along them (Links: main, all or off); click a building to see only its links.
It also keeps the links between single files (`fileLinks` in the report: which file imports, calls, stores through or
tests which). Point at a block to see its file name; select it and the town draws a wire to every block that file is
linked to, and the panel lists those files as buttons that jump to them.
It also finds the project's own test, lint, type check and build commands and the folder each runs in (`find_commands`:
for example pytest from `backend`, `npm run build` from `frontend`), and lists the test cases written in the test files
(`find_tests`). The Test view builds its play buttons from these and shows the cases before a run. When a run stops
before any test starts, the message says the real reason (no package.json, missing package, database not reachable).
A feature groups the files about the same thing across layers, for example `matters.py`, `MatterList.tsx` and
`test_matters.py`. The town gives each feature its own district with a separate building per layer, colors blocks by layer, shows the database as its own building and each outside service as a
small block. The same tools are available to agents as `analyze_project`, `detect_stack`, `find_features`, `find_connections`, `find_commands` and `find_tests`.

## Chat: your own Claude Code, as one conversation

The Chat runs the Claude Code that is installed and signed in on this computer. Nothing is sent through Codeville's
own servers and no key is stored: it is the same `claude` command you use in a terminal.

- **It remembers.** A project keeps its Claude Code session, so each prompt continues the conversation
  (`claude -p --resume <session>`). The new-session button starts a clean one; picking an older session continues that one.
- **It streams.** The app reads Claude Code's native stream (`--output-format stream-json`): the words as they are
  written, each tool as it is used, and how the turn ended.
- **It can use Codeville.** Claude Code gets the Codeville tools (`plugin/code-visualizer/scripts/mcp.mjs`, an MCP
  server with no dependencies): the project map, current problems, git state, running checks and saving a project map.
- **It says what is wrong.** Extensions and the Chat show whether Claude Code is installed and signed in, and what to
  do when it is not.

This works without the plugin. The plugin (below) adds two things: Codeville also follows Claude Code when you run it
yourself in a terminal, and that terminal session gets the same tools.

## Connect Claude Code

The welcome screen and **Extensions** show the exact commands. In Claude Code:

```
/plugin marketplace add <path to the plugin folder>
/plugin install code-visualizer@code-visualizer
```

The plugin reads `~/.code-visualizer/config.json` (port and token) that the app writes when it starts.

## Agent tools

Any agent can call these over HTTP with the token in the `x-cv-token` header.

| Tool | What it does |
|---|---|
| `project_map` | Features and the files in each. |
| `analyze_project` | The full analysis report: what the project is, its stack, layers and features. |
| `detect_stack` | Frameworks, database and outside services. |
| `find_features` | Features with their frontend, backend and test file counts. |
| `find_connections` | How the parts connect: calls, imports, database use, outside services, tests. |
| `recent_events` | The latest events, optionally filtered by type. |
| `current_problems` | The newest failing test, lint, type or build run: what broke, where, what is next. |
| `run_check` | Runs the project's own test, lint, type check or build and returns the same crisp result. |
| `run_my_command` | For an agent you added to the team, while it works: runs one of the commands you gave it. |
| `project_map_request` | The instructions, JSON shape and file list for describing the project. |
| `save_project_map` | Saves the agent's description; the town is rebuilt from it. |
| `git_status` | Branch, staged and changed files, ahead and behind. |
| `remember` | Suggests something to remember. The person decides. |
| `recall` | Searches the memory and the earlier conversations of the agent's own project. |
| `read_session` | The notes of one earlier conversation. |

`GET /api/tools` lists them with their JSON schemas. `POST /api/tools/<name>` calls one.

## Backend API

| Endpoint | Use |
|---|---|
| `GET /health` | Is it running (no token). |
| `GET /` | The server's settings page (it asks for the token). |
| `GET`/`POST /api/server` | The server's name, version, port, host, remote access, uptime and https certificate fingerprint; change them or make a new token. |
| `GET /api/ai/local` | Which local model servers are running, with their models. |
| `GET /api/ai/models?provider=` | The models a provider offers, asked from the provider. |
| `GET /stream` | Server-sent events: agent, test, build and git events. With `?terms=1` also what the terminals print. |
| `POST /hook/claude-code` | Where the plugin sends hook events. |
| `POST /api/analyze`, `/api/file` | Read a project into features and files; read one file. |
| `POST /api/file/write` | Save an accepted AI edit (refused if the file changed since). |
| `GET`/`POST /api/ai/settings`, `POST /api/ai/test`, `/api/ai/edit` | AI providers and keys (keys are write-only), a test call, and a proposed edit of one file. |
| `POST /api/files/list`, `/all`, `/make`, `/rename`, `/delete`, `/undo` | The Explorer. A deleted file waits 30 days in the config folder. |
| `POST /api/search`, `/api/search/replace` | Find and replace in all files. |
| `POST /api/term/open`, `/api/term`, `/api/terms` | Terminals: open one; type, resize or close; the ones that are open. |
| `POST /api/ai/complete`, `/api/git/message` | A suggestion at the cursor; a commit message for the changes. |
| `POST /api/run`, `/api/stop` | Run or stop a command. |
| `POST /api/code/symbols`, `/definition`, `/usages` | Find a class or function by name, where it is defined, where it is used. |
| `POST /api/explain`, `/one`, `/words` | How the project works: by feature and by folder, one of them, and written up by your AI. |
| `POST /api/phones`, `/setup`, `/one` | Phones: what is there, the guided setup, and the picture, taps and apps of one phone. |
| `POST /api/handoff`, `/make`, `/one`, `/file`, `/skill`, `/settings` | Handoffs: list, make, read, write to `HANDOFF.md`, keep the skill, when to make them. |
| `POST /api/git/changes`, `/stage`, `/commit`, `/push`, `/pull`, `/versions`, `/branches`, `/switch`, `/discard` | Source control. |
| `POST /api/agent/send` | Send a prompt to an AI engine (`engine`: `claude`, `copilot`, `codex`, ..., or `key:groq` and so on for your own key). Claude Code and keys continue the project's conversation. |
| `GET /api/features` | Which features the admin has switched on. |
| `GET`/`POST /api/me`, `POST /api/join` | Who you are for the admin; join or leave a team's server. |
| `POST /api/portal` | The address of the admin portal with its key, only for the owner of this computer. |
| `GET /api/admin`, `POST /api/admin/features`, `/app`, `/add`, `/key`, `/change`, `/remove` | The admin portal: people, switches, invites, pausing. Needs the admin key in `x-cv-admin`; the normal token is refused. |
| `POST /api/skills`, `/build`, `/write`, `/remove`, `/from` | The project's skills: list, make from facts, have an agent write them, remove one, look in or copy from a git repository. |
| `POST /api/skills/save`, `/draft`, `/try` | Add or change one skill, let AI draft one from a sentence, see how one will work before it is saved. |
| `GET /api/engines`, `POST /api/engines/login` | The AI engines on this computer, and their sign-in. |
| `GET /api/team`, `POST /api/team/settings` | The team's roles and this computer's settings for them. |
| `POST /api/agents`, `/save`, `/remove`, `/draft` | Your own agents: list, add or change one, remove one, let AI draft one from a sentence. |
| `POST /api/agents/preview`, `/try`, `/allow` | What an agent is told, a trial in which it only reads, and allowing the commands in its file. |
| `GET /api/activity`, `POST /api/notify` | What every agent is doing now and how the last ones ended; when to notify. |
| `POST /api/team/start`, `/answer`, `/stop` | Give a request to the team, answer it at a gate (the pick, the design, a serious security finding), stop it. |
| `POST /api/map/prompt`, `/api/map/clear` | The request that asks the agent to map the project; forget the agent's map. |
| `GET /api/project/templates`, `POST /api/project/new`, `/clone` | Start a project. |
| `GET /api/doctor` | First-run checks for Git, Claude Code and Node.js. |

Errors come back as `{"error": "..."}`, and for git and project actions also as a `problem`: what broke, why, the file and
line if any, and what to do next.

## Your own agents

On the **Team** page, press **Add an agent**. Describe who you need and AI fills in the form, start from a ready one
(Copywriter, Accessibility checker, Database expert, Speed checker, Docs writer), or write it yourself. You decide:

- when the Lead should call it, or that it joins every request;
- what it may change: nothing, test files, docs and build files, or project files. Codeville puts back anything else;
- which commands it may run, one on each line. It can start exactly those lines and nothing else;
- which project skills it always reads first;
- if it works before or after the Developer, may run the project's checks, and may send the Developer back;
- which of your AIs and which model it runs on.

The form helps with the instructions: it adds the parts good ones have (steps, what to check, what to leave alone, what to
report) and shows what is still missing. **Try it** gives the agent a request before you save it. In a trial it only reads, and
you can also see word for word what it is told.

An agent still gets no shell. It starts one of its commands through the Codeville tool `run_my_command`, which checks the
line against the list the run started with. A project can come from anybody, so commands in an agent file that you did not
save here wait: the Team page shows them, and the agent works without them until you press **Allow**. What you allowed is
kept on your computer (`agent-commands.json` next to Codeville's settings), never in the project, and a changed command asks again.

Start a message in the Chat with `@its-name` to give it the work directly, without the Lead. The other agents answer to
their names too (`@tester`, `@developer`).

Each agent is one file, `.claude/agents/<name>.md`, which Claude Code reads as well. Keep it in the project and commit it to
share it, or keep it on your computer for all your projects. An agent file that does not say what it may change may only read
until you decide. No agent can change the agent files or the settings that make commands run.

## Seeing agents work, and notifications

The robot in the top bar shows how many agents work, or that one needs you. Press it to see each one: what it is doing now, how
long, its actions and changed files, and a Stop button. The last 30 runs since the start are listed below.

The bell in the title bar keeps the last 40 notifications, also the ones you missed. On the Agents page, **Tell me when** sets how
loud each moment is:

| Moment | Not at all | In the app | On the desktop | Priority |
|---|---|---|---|---|
| An agent needs you | | | | the usual |
| It stopped with a problem | | | the usual | |
| It finished | | | the usual | |
| The team hands the work to its next agent | | the usual | | |

In the app is a short message and the bell. Desktop adds a notification of the system when another window is in front.
Priority marks that one as urgent and asks the system to keep it until you close it, and the window's button flashes. A
click opens the right project at the question. A message that needs an answer stays in the app until it has one. How long a
notification stays is up to the system: macOS follows your own setting for Codeville. In VS Code and Cursor the extension uses their messages and the status bar.

## The team

Turn on **Team** in the Chat and describe a feature or a fix. A **Lead** that is always on reads the request and the
project, then picks the smallest team that can do it from eight specialists: Product manager, Architect, UI and UX
designer, Developer, Code reviewer, Tester, Security reviewer and Deployment. A typo fix uses the Developer alone; a new sign-in feature may use five.

1. The Lead shows its pick, with one line of reason per agent. Add or remove one, then press Start.
2. When the Architect is called, its design waits for your approval before anyone changes a file (a setting on the
   Team page turns this off).
3. The picked agents work one after another. Each one's last reply is a handoff note for the next, saved in
   `.codeville/team/<run>/` inside the project (kept out of git).
4. The team corrects itself. Before the first change and after every turn of the Developer, Codeville itself runs the
   project's own type check, lint and tests. What the change broke goes straight back to the Developer; what was already
   broken does not. The Code reviewer's findings and the Tester's failures send the Developer back too. There are two fix
   rounds unless you set another number (0 to 5) on the Team page. What still fails at the end is said, and is not
   committed. When the tests cannot run at all (a missing
   package, for example), nobody is sent back: the run ends as **Done, not tested** and says what to install. A high
   security finding waits for you.
5. When Deployment was called, Codeville commits the files the team changed. You push.

What Codeville enforces, whatever the agents are told (`backend/visualizer/team.py`):

- Each agent is its own run with its own tool list. The Lead, Product manager, Architect, designer, Code reviewer and
  Security reviewer can only read. Nobody gets a shell. Your own agents can start only the exact commands you allowed.
- Before each agent works, Codeville takes a picture of the project, and afterwards puts back any file that agent may
  not change: the Tester only test files, Deployment only build and CI files and their docs, nobody `.env` files.
- The Tester and Deployment can run only the project's own test and build commands, through the Codeville
  `run_check` tool, which no longer accepts a command line of its own.
- Security always reviews a change that touches sign-in, payments, user input, uploaded files, secrets or packages:
  from the words of the request, and again from the files the Developer actually changed. It cannot be removed for
  such a change, even when it is switched off on the Team page.
- An agent may ask the Lead for help only with a decision it cannot make (the Architect, or the designer for the
  Developer). It cannot pull in testing or a release.

With Team on, the Architect also reads the project once to write the project map, so every agent starts from the same
picture. It changes no code. The **Team** page (people icon in the top bar) lists the agents, what each may do, and
lets you switch one off, give it a model, or add instructions of your own. The team runs on Claude Code when it
is installed, and otherwise on your key; the Team page lets you choose.

## Project skills

A skill is a short guide to one project that agents read when it fits the job. They are plain files,
`.claude/skills/<name>/SKILL.md`, which Claude Code and the key agent both read, so commit them to share them. The
**Skills** page (the bolt in the top bar) shows them. They come from five places (`backend/visualizer/skills.py`):

- **By you**: describe the job and AI writes a first version, start from a ready one, or write it yourself. The form adds the
  parts a good skill has and shows what is missing. **Try it** shows how the skill will work before you save it: whether an
  agent would open it for your request, what it would do step by step in this project, and what the skill leaves open.
- **From the project**: its commands, layout and tests, without any AI. The team does this on its first run in a project.
- **Written by AI**: an agent that may only read studies the code and writes how things are done here.
- **Learned by the team**: a check the team broke and then fixed becomes a lesson for the next run.
- **From a repository**: copied from a git repository of skills. Read them before you use them: agents follow them.

A skill you edit is never written over. Agents open a skill when it fits the request. To be sure, start a message in the Chat
with `/its-name`; this works with every AI, and typing `/` shows the list.

## Memory, and one conversation used in another

**Memory** (the notebook on the left) holds what every agent is told when a conversation starts: rules, decisions, facts and
preferences, for this project or for all your projects. It works the same for Claude Code, your own keys, the other engines
and the team, so it still holds when you switch the AI. Add something there, or type `/remember Prices are in cents` in the Chat.

- **Agents only suggest.** With the `remember` tool an agent can propose something; the Chat asks you to keep or discard it.
  Nothing is used before you agree. A switch keeps suggestions at once, for the project only.
- **Text that looks like a password or key is refused,** because what is kept is sent to the AI you use.
- **Earlier conversations.** The **+** in the message box adds an earlier conversation or team run (up to three) to your next
  message. When you switch the AI in the middle of one, it is added by itself; the × takes it off. The agent gets short notes
  made from what happened, not by an AI: what you asked, the answers, the changed files, the last check. Secrets are taken out.
- **Finding things.** Search goes by words. With an embedding model (Ollama or LM Studio on your computer, or a provider you
  have a key for) it also goes by meaning. The vectors are kept in the same database and compared by Codeville, so no extra
  vector database is needed.
- An agent can only search and read the project it works in.
- Removing a conversation removes it from Codeville. Claude Code keeps its own copy.

### Where it is kept

By default in `~/.code-visualizer/visualizer.sqlite3` on your computer. To use Postgres instead (version 14 or newer), open
the server's settings page, **Database**, or run:

```
python backend/serve.py database --postgres    # asks for postgres://user:password@host:5432/name, then copies what is here
python backend/serve.py database --sqlite      # back to the file
```

The address can also come from `CV_DATABASE_URL`. It is saved in `database.json`, readable by you only, and never shown
again. When Postgres does not answer, the server starts on the local file and says so. Let one Codeville Server use a
database at a time; other computers connect to that server.

| Table | Holds |
|---|---|
| `Event` | Everything that happened, as it happened. |
| `Session` | One row per conversation or team run: its project, agent, title and times. |
| `Memory` | One row per thing to remember: project (empty: everywhere), kind, text, who said it, kept or only suggested. |
| `Project` | The folders you opened. |

## Feature flags and the admin portal

The admin portal is a page of Codeville Server, `http://127.0.0.1:<port>/admin`. **Settings, You and your team, Open the
admin portal** opens it with its key. From a terminal, `python serve.py admin` (in `backend/`) prints the address and the
key, and `--new` replaces the key. It is separate from the app's token and kept in `~/.code-visualizer/admin.json`.

| Part | What it does |
|---|---|
| People | How many use it now, today, this week and this month. Each one: when they were last here, Developer or Vibe coder, the kind of computer, how many messages |
| One person | Every feature on, off, or like everybody. Pause them, with a message. Or do it for many people at once |
| Features | Every feature on or off for everybody, and how many people have an exception |
| The whole app | Pause Codeville for everybody, with a message, and stop the agents that work |
| Invites | A person's own key as one line of text. Make a new one or take it away at any time |
| History | What an admin changed, and when |

The features: Developer mode, Vibe coder mode, Chat, Team, own agents, skills, memory, handoff, AI suggestions, keys, How it
works, terminal, source control, checkpoints, phones, the VS Code extension, and the two visualizers. All are on except the
visualizers. What is off disappears from open windows at once, and the server refuses it as well, so it is not only
hidden. A new feature is one entry in `backend/visualizer/features.py`.

**There is still no account.** Without an admin, the only person is you. For a team, one computer runs Codeville Server with
remote access on, and its admin makes an invite for each person. They paste it in **Settings, You and your team**. Their
own Codeville keeps doing the work on their own computer, with their own keys, and asks the team's server every half
minute what it may do. The server gets the name, the time, the
version, the kind of computer, the mode and the number of messages. It never gets code, the messages themselves or keys.
A person can leave at any time, so this is a way to organise a team, not a lock against somebody on their own computer.

## AI engines (your own account)

An AI engine is a coding agent you already have as a command-line tool, signed in on this computer. Codeville starts it
the way you would in a terminal, and it answers with your account. No key or token is typed into Codeville or stored
by it.

| Engine | Install | Sign in |
|---|---|---|
| Claude Code (Anthropic) | `npm install -g @anthropic-ai/claude-code` | `claude auth login` |
| GitHub Copilot CLI | `npm install -g @github/copilot` | `copilot login` |
| Codex CLI (OpenAI) | `npm install -g @openai/codex` | `codex login` |
| Gemini CLI (Google) | `npm install -g @google/gemini-cli` | run `gemini`, it asks on first run |
| OpenCode | `npm install -g opencode-ai` | `opencode auth login` |
| Qwen Code (Alibaba) | `npm install -g @qwen-code/qwen-code` | run `qwen`, it asks on first run |
| Amp (Sourcegraph) | `npm install -g @sourcegraph/amp` | `amp login` |

Open the **AI engines** page (the chip icon in the top bar, or the link on the welcome screen). Each engine shows
whether it is installed and which account it uses. **Sign in** opens the tool's own sign-in in a terminal, **Test**
sends one real question, and **Use for the editor** makes it the model behind **Edit with AI**. In the **Chat**, pick
the engine next to the model.

How it runs them (one table in `backend/visualizer/engines.py`; adding an engine is one more row):

- The prompt goes in on standard input, never as a command-line argument, so a whole file fits and nothing you type is
  read by `cmd.exe` on the way to an npm launcher.
- A one-off question (an AI edit, a test) runs in an empty folder in the engine's read-only mode: Claude Code with
  tools off, Copilot with no allow rule, Codex in its read-only sandbox, Gemini, Qwen and OpenCode in plan mode. Amp
  has no read-only mode.
- In the Chat an engine may edit files in the open project: `acceptEdits` for Claude Code, `--allow-tool=write` for
  Copilot, the `workspace-write` sandbox for Codex, auto-edit for Gemini and Qwen. No engine is ever given an
  allow-everything flag; a test checks every command line for one.
- The town lights up live for Claude Code (through the plugin's hooks). For the other engines the Chat shows their
  output and the town catches up from the changed files.

## The coding agent on your own key

Save a key (or pick a local model) in the AI Hub and it appears in the Chat under **Your keys**. No other program or
account is needed: Codeville ships [OpenCode](https://github.com/sst/opencode) and drives it
(`backend/visualizer/keyagent.py`).

- It reads and edits files in the project folder. It asks before it runs a command; **Allow and continue** covers that
  exact command once. A command that chains others (`&&`, `|`, `;`) is not allowed this way.
- It cannot write outside the project, or to `.env`, `.git` and OpenCode's own settings.
- A project that brings its own OpenCode plugins is refused, because they would run as programs on your computer.
- The key is handed over in a private file that is deleted as soon as the agent has read it.
- Answers arrive step by step, not word by word.

## AI edits (your own key)

Click a block in the town and choose **Edit with AI**, or press `Ctrl+K` in an open file: type what to change (or pick a
suggestion) and press Enter. The model sends back the updated file and you see the change side by side; **Accept**
saves it (and the block lights up in the town), **Reject** drops it, **Try again** keeps your instruction. Saving
refuses if the file changed meanwhile, so nothing is overwritten.

Pick the AI in the **AI Hub** (the button at the top right). It has five tabs:

| Tab | What goes there |
|---|---|
| Accounts | Claude Code, Codex and the other command-line agents, signed in with your own account. Sign in, Test, Use for the editor. |
| Free keys | Groq, Gemini, OpenRouter. Paste a key, **Find models** asks the provider what it has, then **Use this one**. |
| Paid keys | Anthropic, OpenAI, DeepSeek, and any OpenAI-compatible address. |
| Local | Ollama, LM Studio, and any OpenAI-compatible local server (llama.cpp, vLLM). **Scan** finds which are running and lists their models; pick one and press **Use**. |
| Server | Which Codeville Server this window uses, and a link to its settings page. |

| Provider | Cost | Notes |
|---|---|---|
| Groq | Free tier | Fast open models (Llama, Qwen, gpt-oss) |
| Google Gemini | Free tier | Gemini 2.5 Flash and Pro |
| OpenRouter | Free models | Models ending in `:free`, plus paid ones |
| Ollama | Free, on this computer | No key; install Ollama and `ollama pull qwen2.5-coder` |
| LM Studio | Free, on this computer | No key; load a model and start its local server (port 1234) |
| Local server | Free, on this computer | llama.cpp `llama-server`, vLLM or anything OpenAI-compatible (port 8080 by default; key optional) |
| DeepSeek | Paid | `deepseek-chat`, `deepseek-reasoner` |
| Anthropic Claude | Paid | Official SDK; Claude Opus 5.5 by default, with server-side refusal fallback |
| OpenAI | Paid | |
| Custom | Any | Any OpenAI-compatible API address |

Model names are suggestions; type any model your provider offers. Keys are kept in `ai.json` in the config folder
(`~/.code-visualizer`), readable only by you, and never sent back to the window. The backend code is
`backend/visualizer/ai.py`; the prompt bar is `src/renderer/aiedit.tsx`, the review is in `editor.tsx`.

## Hand control (hologram)

The hand icon in the Build view's toolbar turns on the camera and switches the town to a hologram look: see-through
buildings with glowing outlines, and a live tracker drawn over them (`src/renderer/handview.ts`): the hand's skeleton,
fingertip rings, a palm reticle and a mark for the gesture it recognises. Only the hand is drawn; the camera picture is
never shown. Hands are tracked by Google's MediaPipe Hand
Landmarker (Apache 2.0). The runtime and the model are bundled and run on this computer, so no camera picture leaves it.

| Gesture | What it does |
|---|---|
| Open palm, moved around | Turns and tilts the town |
| Two open hands, moved apart or together | Zoom in or out |
| Fist | Hold still, nothing moves |
| Two quick pinches (thumb and finger) | Reset the view |

`npm run prepare:gestures` copies the runtime and downloads the model (about 8 MB) once; `dev:ui` and `build:ui` run it.
`npm run test:gestures` checks the gesture rules with made-up hand points. If the camera is blocked, turn it on in Windows
Settings, Privacy and security, Camera, for desktop apps. The window is now served from `app://codeville` instead of a file.

## Launch site

`site/` is the launch website: what Codeville does, a screenshot of the real app with its parts labelled, one section
per feature with a short silent loop cut from the real-app recording (`site/media/clip-*.mp4`), install steps,
requirements and an FAQ. The `Launch site` workflow (`.github/workflows/pages.yml`) publishes it to GitHub Pages on
every push to `main` that changes `site/`. Open `site/index.html` to preview it locally. The films in `promo/` are for
social posts and talks and are not on the site.

## Promo videos

`promo/` holds the narrated launch film (58 s), a 15 s social cut, the narrated demo (2:14), the launch page and the code that makes them. Both videos show
the **real app**: the React and three.js UI talking to the real Django backend, opening a real sample project, running
its real tests and pushing to a real git remote, recorded in Chromium. Two inputs are scripted for the recording, and the
videos say so on screen: the agent (`promo/capture/bin/claude` stands in for `claude -p`; it writes real files and sends
the same hook events as the Codeville plugin) and the hands (`promo/capture/hands.js` feeds hand points to the app's own
gesture code in place of the camera model). The titles, captions, end card and music are drawn and synthesized in
`promo/render`; the narration is spoken by [Kokoro-82M](https://github.com/thewh1teagle/kokoro-onnx), an open-source
(Apache 2.0) text-to-speech model.

To record and build again (Linux or macOS, with the backend's venv set up):

```
python promo/capture/make_shop.py ~/work                       # the sample project and its git remote
# start the backend with promo/capture/bin and a venv that has pytest on its PATH, and the UI: npm run dev:ui
CV_HOME=~/.code-visualizer node promo/capture/record.mjs <rec dir> ~/work/shop-app   # needs <rec dir>/camera.y4m
python promo/capture/frames_to_mp4.py <rec dir>                # the raw recording at 30 fps
python promo/capture/compose.py <rec dir>                      # the edit, zooms and timeline
cd promo/render
python voice.py --script real_voice.json --out ../audio/real-voice.wav
node music.mjs
node render.mjs real --out real-frame.mp4 && python ../capture/mux.py <rec dir> real-frame.mp4 ../demo.mp4
node render.mjs launch --out launch-frame.mp4 && python ../capture/mux.py <rec dir> launch-frame.mp4 ../launch.mp4 launch
```

Open `promo/render/frame.html?scene=launch` (or `real`) in a browser to preview the overlay layer in real time.

The pro cuts (`launch.mp4`, `social.mp4`, `demo.mp4`) are built by `promo/render/pro.js` from the same recording:
`python promo/capture/shots.py <rec dir> <shots dir>` extracts the shots listed in `pro_timeline.js`, then
`node render.mjs pro-launch --shots <shots dir> --out ../launch.mp4` (and `pro-social`), and for the demo
`node render.mjs pro-demo --out pro-demo-frame.mp4 && python ../capture/mux.py <rec dir> pro-demo-frame.mp4 ../demo.mp4 pro`.
`node music_pro.mjs` writes their soundtracks; their voiceover lines are in `pro_voice.json`.

The narrated launch film (hook, why, what, five moments when you use it, close) is planned from its script by
`promo/capture/film_plan.py`: it speaks each line with Kokoro (voice `af_heart`), sizes every scene to its narration,
and writes `promo/render/film_timeline.js`, the voice track, `site/media/launch.vtt` and the recorded shots. Then
`node music_pro.mjs` and `node render.mjs pro-film --shots <shots dir> --out ../launch.mp4` (`film.js` draws it, captions
burned in). `voice.py --vtt` writes the demo's and social cut's caption files the same way.

## Not done yet

See [ROADMAP.md](ROADMAP.md). In short: per-feature test steps drawn as the shopper's route (login, cart, payment, admin), code signing, an app icon, and
auto-update.

## Security

The backend listens on this computer only. Every call except `/health` needs the token; the Host must be local and the
Origin must be the app or a local dev page. With remote access on, other computers can only connect over https with the
server's self-signed certificate, which the app accepts only for the chosen address and the fingerprint you pasted. `run_check` only runs a command that matches the kind you ask for. Pushing
uses the git login already on the computer; the app stores no credentials.
