# Codeville for VS Code and Cursor

A coding agent and a whole engineering team in your side panel, on the AI **you** bring: an API key from any provider, a
model on your computer, or your own Claude Code. No Codeville account.

- **Chat** with an agent that reads and edits this folder and asks before it runs a command.
- **Team**: a lead picks the specialists a job needs. The team runs your type check, lint and tests, and fixes what it broke.
- **Your own agents**, with limits on what each one may change and which commands it may run. Try one before you save it, and call it with `@name`.
- **Memory**: say a rule once, and every AI you use here is told it. Use an earlier conversation in a new one.
- **Skills** for your project, with help to write them and a trial before you save. Call one with `/name`.
- **How it works**: this project explained by feature and by folder.
- **Handoffs**: a finished conversation leaves its next step, decisions and a skill for the next one.
- **Agents at work**: what each one is doing, and a message when one needs you or finished.

## In the editor

| | |
|---|---|
| Select code, then **Ctrl+Alt+L** (Mac: Cmd+Alt+L) or right-click | Add it to the chat |
| Right-click a file | Add the file to the chat |
| The light bulb on a problem | **Fix with Codeville** puts the problem in the chat |
| The status bar | Shows who works, and when an agent needs you |

Files, changes and the terminal stay where you know them: in the editor.

## First start

Open the Codeville icon in the side bar and press **Set up**. It needs **Python 3.10 or newer** and downloads about 100 MB
once, into `~/.code-visualizer`. With the Codeville desktop app installed on Windows nothing is downloaded. VS Code, Cursor
and the desktop app share one server, your keys and the memory. Then add a key under **AI Hub**, or use Claude Code.

## Where things go

Your code and your prompts go to the AI you chose, and nowhere else. The server listens on your computer only. Keys stay in
`~/.code-visualizer`. The server stops 10 minutes after the last window that uses it is closed.

In a folder on another computer (Remote SSH, WSL, a container) Codeville runs there. Folders you do not trust are not opened.
