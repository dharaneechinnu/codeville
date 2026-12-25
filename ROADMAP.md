# Roadmap

What is left before and after the first public release. Status: `[x]` done · `[~]` started · `[ ]` not started.
Drafted on 2026-12-12 from the README, the release workflow and a code review; edit freely, it is a starting point.

## Before the first release (v0.2.0)

- [x] **Remote access over https** — other computers connect with the server's self-signed certificate and its
      fingerprint; plain http from the network is refused.
- [x] **Tests on every push** — `.github/workflows/test.yml` (backend on Ubuntu and Windows, type check, gestures).
- [x] **The coding agent on any key** — Chat and Team run on a pasted key or a local model through the bundled OpenCode.
- [x] **A team that corrects itself, project skills, feature flags with an admin portal.**
- [x] **Your own agents on the team, with their own commands and skills, a live list of runs, and priority notifications.**
- [x] **A guided skill builder** — shows how a skill will work before it is saved; `/its-name` calls it in the Chat.
- [x] **A standard dark and light interface** — see `DESIGN.md`.
- [x] **A full code editor in the window** — tabs, Explorer, search and replace, source control with side-by-side changes,
      terminals, problems, a command box and AI suggestions while typing.
- [x] **Memory for every agent, and one conversation used in another**, on SQLite or Postgres.
- [x] **Codeville as an extension for VS Code and Cursor** — installed from a file for now.
- [x] **Two ways to work** — Vibe coder and Developer, chosen at the first start and in Settings.
- [x] **For developers** — a Run button that finds what a project can run, Java with Maven and Gradle, go to definition,
      usages and symbols by name, VS Code or IntelliJ shortcuts.
- [x] **How it works** — the project explained by feature and by folder.
- [x] **Handoffs** — a finished conversation leaves notes, memories and a skill for the next one.
- [x] **Admin portal with people** — invites, every feature per person or for everybody, pausing one person or the whole app.
- [~] **Android and iPhone** — guided setup with one button, the phone inside Codeville. Tested with stand-ins for Google's
      and Apple's tools. Left: a real emulator on Windows, a real simulator on a Mac.
- [~] **Try it with real keys, on Windows** — every release is installed and tried on Windows with a stand-in provider
      (`scripts/check-install.mjs`). Left: a real key.
- [ ] **Encrypt saved keys** — `ai.json` is readable only by the user, but it is plain text.
- [ ] **A licence** — the repository has none. OpenCode's MIT licence text ships next to it.
- [ ] **Launch site** — it shows the town, which is now off by default.
- [ ] **Code signing** — sign `Codeville-Setup.exe` so SmartScreen stops warning. Needs a code-signing certificate and
      a decision on where its secret lives (GitHub Actions secret).
- [ ] **First release** — `git tag v0.2.0 && git push origin v0.2.0` runs `release.yml` and publishes the installer.
      The launch site's Download button points at the latest release, so it stays broken until this happens.
- [ ] **App icon** — `resources/icon.png` is a placeholder.

## Next to Claude Code, Cursor and VS Code

What they offer that helps people who build by prompting. Memory, checkpoints and background agents were checked in their
documentation in December 2026; the other rows are general knowledge and worth checking before they are quoted.

| | Claude Code | Cursor | VS Code | Codeville |
|---|---|---|---|---|
| Any provider's key or a local model | mainly Claude models | partly | partly | yes |
| Memory across conversations | yes | yes | yes | yes, shared by all AIs |
| One conversation used in another | resume or fork the same one | not confirmed | not confirmed | yes, also across AIs |
| Specialists and own agents | yes | yes | yes | yes, with limits Codeville enforces |
| Try an agent or a skill before saving it | not confirmed | not confirmed | not confirmed | yes, nothing is changed |
| Runs the project's checks and corrects itself | when asked | when asked | when asked | built into the team |
| Undo what an agent did (checkpoints) | yes | yes | yes | yes, also what a command changed |
| Plan first, then build | yes | yes | yes | yes, and you can edit the plan |
| Code editor, Explorer, search, git, terminal | in your terminal or editor | yes | yes | yes |
| AI suggestions while typing | no | yes | yes | yes, off until you switch it on |
| Go to definition across files | through plugins | yes | yes | yes, by name |
| **Type checks across files** | through plugins | yes | yes | **no**, only syntax errors in open files |
| Your app on a phone, set up by one button | no | no | through extensions | yes |
| A handoff when a conversation ends | when asked | not confirmed | not confirmed | yes, by itself |
| **Debugger, split editor, VS Code's own extensions** | no | yes | yes | **no**; use Codeville inside VS Code for these |
| **Several agents at once, each on its own copy** | yes | yes | yes | **no** |
| **Your own MCP servers** | yes | yes | yes | **no** |

The bold rows are the gaps. In this order they help most:

1. **Background agents**, each in its own git worktree, with a review before merging.
2. **MCP servers of your own.**
3. **Language servers**, for type errors in the whole project and definitions that know types.
4. **Two files side by side.**

## Next

- [x] **Checkpoints** — going back to before any message or team run.
- [x] **Plan first** in the Chat.
- [ ] **MCP servers of your own** — add, list and switch off tool servers per project.
- [ ] **Background agents** — several at once, each in its own git worktree, with a review before merging.
- [~] **Codeville inside VS Code and Cursor** — the extension is built and tested in VS Code 1.108 on Linux. Left: try it in
      Cursor and on Windows, and publish it to the VS Code Marketplace and Open VSX (needs a publisher account).
- [ ] **Auto-update** — electron-updater against GitHub Releases (needs signing first).
- [ ] **Per-feature test routes** — draw each feature's test steps as the shopper's route (login, cart, payment, admin).
- [ ] **Cross-platform test script** — `npm test` uses a Windows-only path; add one that works on macOS and Linux too.
- [ ] **Split `src/renderer/town.ts`** (about 1,000 lines) into scene, layout and interaction parts.

## Later / ideas

- [ ] macOS build. The iPhone simulator needs a Mac, so until then it works only with the VS Code extension there.
- [ ] Remote access: let the settings page make a new certificate without deleting files by hand.
