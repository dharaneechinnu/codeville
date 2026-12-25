# Product

<!-- impeccable:product-schema 1 -->

## Platform

web (Electron desktop app for Windows, an extension for VS Code and Cursor, plus a static launch site in `site/`)

## Users
Two primary audiences, confirmed as equal:
- **Vibe coders** (Vibe coder mode): people who build by prompting an AI and need to see and trust what it produced without reading every diff.
- **Developers** (Developer mode): professionals who use an agent daily and want a fast picture of what changed, what broke and what to ship.

Situation: a Windows desktop, an agent running in a project folder, a stream of edits arriving faster than they can be read.

## Product Purpose
Codeville is the bridge between AI models such as Claude and the people who have an API key but no interface to use it with. It has to be efficient, useful and very easy for them.

Codeville is a desktop workspace that makes an agent's work visible. It draws the project as a 3D block town (district per feature, building per layer, block per file), streams every edit and tool call live, runs tests as a walk-through that stops at the failing step, and stages, commits and pushes from the same window. Success: the user always knows what changed, what broke and what to do next.

## Positioning
One coding agent for whatever AI the user brings: any provider's key, a local model or an existing account. The team that checks and corrects its own work and the project's own skills are the core. The visualizers sit beside that as optional features, off until the admin switches them on. The block town, the test "shopper" walk-through and plain-language failure messages are the distinctive mechanisms.

## Capabilities
Two modes, Developer and Vibe coder; how it works by feature and by folder; Android and iPhone with a guided setup; handoffs between conversations; an admin portal with people, invites and switches per person. Also: Chat with Claude Code (streaming, Allow and continue, Try again), a team of agents including your own (`@name`) with commands and skills of their own, a guided skill builder with a trial (`/name` calls a skill), a live list of running agents, notifications in the app and on the desktop by priority, memory shared by every AI, one conversation used in another, Visualizer (Build / Flow / Test), a code editor with tabs, Explorer (folders or features, with git badges), search and replace, Source control with side-by-side changes, terminals, problems, a command box (Ctrl+P), Extensions, panes that resize, hologram mode (hand-gesture control, camera image never shown or saved), welcome screen with Git / Claude Code / Node checks and templates.

## Constraints and facts to preserve
- Windows 10/11 64-bit only; installer is not code-signed yet (SmartScreen warning).
- Python 3.12 and the backend are bundled; backend listens on 127.0.0.1 behind a local token.
- Code is never uploaded by Codeville; git uses the user's existing login; no credentials stored.
- Works with Claude Code through the Codeville plugin; other agents can use the local API.
- Name "Codeville" is fixed. The app's look is described in DESIGN.md (dark and light, VS Code-like); the launch site still has the older four-colour look.

## Voice
Plain, short, concrete sentences. Say what happened and what to do next. No hype.

## Open decisions
- Pricing / licensing: not stated anywhere; do not invent.
- Testimonials or user counts: none exist; do not invent.
