# How Codeville looks

A tool people work in for hours. It should feel familiar in the first minute to anyone who has used VS Code or Cursor, and then get out of the way.

All colours, sizes and shared parts are in `src/renderer/styles.css`. The two pages the server shows by itself (`backend/visualizer/admin_page.html`, `server_page.html`) repeat the same tokens.

## Themes

Dark and light are equal. The window follows the computer until the person picks one in Settings (`src/renderer/theme.tsx`). The arrangement is VS Code's and the Chat
beside the code is Cursor's, because people already know them. The look is our own: greys with a little blue in them, and
rounded panes that lie on a darker frame, with a gap between them that is also the handle to resize them. The 3D stage of the visualizer stays dark in both.

| Token | Use |
| --- | --- |
| `--frame` | What the panes lie on: title bar, activity bar, status bar, gaps |
| `--bg` | The panes: chat, code, files, pages |
| `--side` | Heads of popups and docked parts |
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
- **Shape:** 5 px corners on controls, 7 px on cards, 10 px on panes and popups. Shadows only on things that float.
- **Icons** come from `icons.tsx`. No emoji or text symbols as icons.
- **Agents have a colour of their own.** It marks their name; text drops to a mix with the text colour in the light theme so it stays readable.
- **Motion** shows a change of state, in under 250 ms, and stops when the computer asks for less motion.
- **Words:** say what happened and what to do next. A button says what it does.

## Layout: Developer

Title bar (project, Run, one box for files and commands, switches for the panes, the bell, AI Hub) · activity bar (Explorer, Search,
Source control; How it works, Phones, Agents, Team, Skills, Memory; Extensions, Settings) · side bar, code, panel, Chat · status bar (branch,
changes, problems, last test run, agents; line and column, suggestions, connections). `src/renderer/shell.tsx` holds it.

- **The Chat has the middle until a file is open**, then it moves to the right of the code. It is the same element all the
  time, so a half-written question stays.
- Panes are hidden, not removed, so terminals and answers keep going.
- A single click in a list shows a file and leaves the keyboard in the list; a double click or Enter goes into the file.
- Whatever can be undone is done at once, with **Undo** in the message. A question comes only before something bigger:
  a folder, many files, or text that would be lost.
- A form that waits for an AI keeps what was typed while the person looks at something else, and shows what the AI reads.
- News from an agent is told once, as loud as the person chose. What they are looking at is only added to the bell.
- A page such as Team is one wide pane over the others and leaves the bars usable. Escape goes back.
- `.cell` and `.codepane` get no `transform`, `contain` or `container-type`: hand control inside them covers the whole
  window with `position: fixed`.

## Layout: Vibe coder

Two panes: the Chat on the left, and on the right what it made (**Your app**, **Phone**, **Versions**, **How it works**). No activity bar and
no status bar; the other pages are under **More**. The same parts and tokens as above, with fewer of them on the screen.

- The main button is **Run my app**. Words for people who do not code: "Save my work", not "commit".
- When something fails, the last lines are shown and the button hands them to the AI.
- Settings, How it works and Phones have a list on the left and one thing on the right. In a narrow window the list goes on top.
- A setup shows every step, says how big a download is before it starts, and never ticks a licence for the person.

## Inside VS Code and Cursor

The same interface in one narrow column (from 300 px). Surfaces, text and fonts come from the editor's theme
(`[data-host='vscode']` in `styles.css`), so it belongs to whatever theme the person uses, also high contrast. Status and
accent colours stay Codeville's, because they are checked for contrast. Whatever the editor already has (files, terminal,
source control, theme) is not shown a second time.
