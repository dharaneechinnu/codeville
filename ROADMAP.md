# Roadmap

What is left before and after the first public release. Status: `[x]` done · `[~]` started · `[ ]` not started.
Drafted on 2026-12-12 from the README, the release workflow and a code review; edit freely, it is a starting point.

## Before the first release (v0.2.0)

- [x] **Remote access over https** — other computers connect with the server's self-signed certificate and its
      fingerprint; plain http from the network is refused.
- [x] **Tests on every push** — `.github/workflows/test.yml` (backend on Ubuntu and Windows, type check, gestures).
- [x] **The coding agent on any key** — Chat and Team run on a pasted key or a local model through the bundled OpenCode.
- [x] **A team that corrects itself, project skills, feature flags with an admin portal.**
- [x] **Your own agents on the team, a live list of runs, and notifications.**
- [ ] **Try it with real keys, on Windows** — so far it ran on Linux against a stand-in provider only.
- [ ] **Encrypt saved keys** — `ai.json` is readable only by the user, but it is plain text.
- [ ] **A licence** — the repository has none. OpenCode's MIT licence text ships next to it.
- [ ] **Launch site** — it shows the town, which is now off by default.
- [ ] **Code signing** — sign `Codeville-Setup.exe` so SmartScreen stops warning. Needs a code-signing certificate and
      a decision on where its secret lives (GitHub Actions secret).
- [ ] **First release** — `git tag v0.2.0 && git push origin v0.2.0` runs `release.yml` and publishes the installer.
      The launch site's Download button points at the latest release, so it stays broken until this happens.
- [ ] **App icon** — `resources/icon.png` is a placeholder.

## Next

- [ ] **MCP servers of your own** — add, list and switch off tool servers per project.
- [ ] **Background agents** — several at once, each in its own git worktree, with a review before merging.
- [ ] **Codeville inside VS Code and Cursor** — decided: an extension, not a fork. The window can already run inside
      another program (`request` and `stream` in `src/renderer/api.ts`); the extension itself is next.
- [ ] **Auto-update** — electron-updater against GitHub Releases (needs signing first).
- [ ] **Per-feature test routes** — draw each feature's test steps as the shopper's route (login, cart, payment, admin).
- [ ] **Cross-platform test script** — `npm test` uses a Windows-only path; add one that works on macOS and Linux too.
- [ ] **Split `src/renderer/town.ts`** (about 1,000 lines) into scene, layout and interaction parts.

## Later / ideas

- [ ] macOS build.
- [ ] Remote access: let the settings page make a new certificate without deleting files by hand.
