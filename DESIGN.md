# How Codeville looks

A tool people work in for hours. It should feel familiar in the first minute to anyone who has used VS Code or Cursor, and then get out of the way.

All colours, sizes and shared parts are in `src/renderer/styles.css`. The two pages the server shows by itself (`backend/visualizer/admin_page.html`, `server_page.html`) repeat the same tokens.

## Themes

Dark and light are equal. The window follows the computer until the person picks one in Settings (`src/renderer/theme.tsx`). Both start from VS Code's Dark Modern and Light Modern greys. The 3D stage of the visualizer stays dark in both.

| Token | Use |
| --- | --- |
| `--bg` | Where the work is: chat, code, pages |
| `--side` | Title bar, activity bar, side panels, status bar |
| `--raise` | Menus, popups, toasts |
| `--field`, `--edge` | Text boxes and their border (3:1 against what is behind) |
| `--well` | Code blocks and terminal output |
| `--line`, `--line2` | Lines between areas; borders of buttons and cards |
| `--text`, `--muted`, `--faint` | Text, in three steps. All reach 4.5:1 |
| `--accent` | The main action of a view. Nothing decorative |
| `--sel` | What is selected or switched on |
| `--ok`, `--warn`, `--bad` | State, always next to a word that says the same |

## Rules

- **One main button per area** (`.big`). Everything else is `.btn`. Bare icons only in the bars, each with a tooltip and an `aria-label`.
- **Type:** Inter for the interface, the computer's own monospace for code, paths and commands only. 13 px base, 11.5 px at least. Sentence case.
- **Shape:** 4 px corners on controls, 6 px on cards, 8 px on popups. Shadows only on things that float.
- **Icons** come from `icons.tsx`. No emoji or text symbols as icons.
- **Agents have a colour of their own.** It marks their name; text drops to a mix with the text colour in the light theme so it stays readable.
- **Motion** shows a change of state, in under 250 ms, and stops when the computer asks for less motion.
- **Words:** say what happened and what to do next. A button says what it does.

## Layout

Title bar (project, AI Hub) · activity bar (workspace, agents, team, skills, memory; terminal, editor, extensions; layout, settings) · panels the person can move · status bar (branch, last test run, agents, connections). A page such as Team opens over the panels and leaves the bars usable. Escape goes back.

## Inside VS Code and Cursor

The same interface in one narrow column (from 300 px). Surfaces, text and fonts come from the editor's theme
(`[data-host='vscode']` in `styles.css`), so it belongs to whatever theme the person uses, also high contrast. Status and
accent colours stay Codeville's, because they are checked for contrast. Whatever the editor already has (files, terminal,
source control, theme) is not shown a second time.
