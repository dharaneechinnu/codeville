import { randomBytes } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import * as vscode from 'vscode';
import type { CvEvent } from '../../src/shared/events.js';
import { Noticer, noticeOf } from '../../src/shared/notice.js';
import type { Activity, AgentRun, NotifySettings } from '../../src/shared/types.js';
import { follow, request } from './link.js';
import { Server, SetupProblem, healthy, readAddress } from './server.js';

const VIEW = 'codeville.chat';
const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const same = (a: string, b: string): boolean => {
  const plain = (p: string): string => {
    let full = p;
    try {
      full = realpathSync.native(p);
    } catch {
      // It may be gone. Compare what was written.
    }
    return process.platform === 'linux' ? full : full.toLowerCase();
  };
  return plain(a) === plain(b);
};

class Panel implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | null = null;
  private stop: (() => void) | null = null;
  private loaded = false;
  /** What was asked of the page before it could listen. */
  private queue: unknown[] = [];
  private chosen: string | null = null;
  private busy = false;

  constructor(private readonly ctx: vscode.ExtensionContext, private readonly server: Server, private readonly log: vscode.OutputChannel, private readonly onReady: () => void) {}

  get visible(): boolean {
    return this.view?.visible ?? false;
  }

  /** The folder Codeville works in: the chosen one, else the one of the open file, else the first. */
  root(): string {
    const all = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
    if (this.chosen && all.includes(this.chosen)) return this.chosen;
    const at = vscode.window.activeTextEditor?.document.uri;
    const here = at?.scheme === 'file' ? vscode.workspace.getWorkspaceFolder(at)?.uri.fsPath : undefined;
    this.chosen = here ?? all[0] ?? null;
    return this.chosen ?? '';
  }

  choose(folder: string): void {
    this.chosen = folder;
    void this.show();
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.ctx.extensionUri, 'media'), vscode.Uri.joinPath(this.ctx.extensionUri, 'dist')] };
    view.webview.onDidReceiveMessage((m: unknown) => void this.on(m as Record<string, unknown>));
    view.onDidDispose(() => {
      this.stop?.();
      this.stop = null;
      this.view = null;
      this.loaded = false;
    });
    void this.show();
  }

  /** Something for the page. It waits until the page is there. */
  send(m: unknown): void {
    if (this.loaded) void this.view?.webview.postMessage(m);
    else this.queue.push(m);
  }

  async open(m?: unknown): Promise<void> {
    if (m) this.send(m);
    await vscode.commands.executeCommand(`${VIEW}.focus`);
  }

  async show(): Promise<void> {
    if (!this.view) return;
    this.stop?.();
    this.stop = null;
    this.loaded = false;
    if (!(await healthy(readAddress())) && !this.server.ready()) return this.setupPage();
    this.statusPage('Starting Codeville Server…');
    try {
      await this.server.address();
    } catch (err) {
      return this.problemPage(err);
    }
    this.appPage();
    this.onReady();
  }

  private async on(m: Record<string, unknown>): Promise<void> {
    const web = this.view?.webview;
    if (m.t === 'request' && typeof m.path === 'string') {
      const r = await request(this.server, m.path, m.body);
      void web?.postMessage({ t: 'answer', id: m.id, ...r });
    } else if (m.t === 'follow') {
      this.stop?.();
      this.stop = follow(this.server, {
        state: (open) => void web?.postMessage({ t: 'state', open }),
        message: (data) => void web?.postMessage({ t: 'event', data }),
        output: (data) => void web?.postMessage({ t: 'output', data }),
      });
      this.loaded = true;
      for (const q of this.queue.splice(0)) void web?.postMessage(q);
    } else if (m.t === 'open-file' && typeof m.root === 'string' && typeof m.rel === 'string') {
      await openFile(m.root, m.rel);
    } else if (m.t === 'server-page') void vscode.commands.executeCommand('codeville.serverPage', m.admin === true);
    else if (m.t === 'setup') await this.setup();
    else if (m.t === 'retry') await this.show();
    else if (m.t === 'log') this.log.show();
  }

  private async setup(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.statusPage('Getting ready…');
      await this.server.setup((text) => void this.view?.webview.postMessage({ t: 'progress', text }));
      await this.show();
    } catch (err) {
      this.problemPage(err);
    } finally {
      this.busy = false;
    }
  }

  private page(body: string): void {
    const web = this.view?.webview;
    if (!web) return;
    const nonce = randomBytes(16).toString('hex');
    const js = web.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, 'dist', 'setup.js')).toString();
    web.html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Codeville</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src ${web.cspSource}">
<style nonce="${nonce}">body{padding:14px;line-height:1.5;overflow-wrap:anywhere}h2{font-size:14px;margin:0 0 8px}p{margin:0 0 10px;max-width:56ch}ul{margin:0 0 12px;padding-left:18px}
button{font:inherit;padding:6px 14px;margin:0 8px 8px 0;border:1px solid var(--vscode-button-border,transparent);border-radius:4px;color:var(--vscode-button-foreground);background:var(--vscode-button-background);cursor:pointer}
button:hover{background:var(--vscode-button-hoverBackground)}button.second{color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}button.second:hover{background:var(--vscode-button-secondaryHoverBackground)}
button:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:2px}button:disabled{opacity:.6;cursor:default}.mut{color:var(--vscode-descriptionForeground)}</style></head>
<body>${body}<script src="${js}"></script></body></html>`;
  }

  private statusPage(text: string): void {
    this.page(`<p id="now" role="status">${escape(text)}</p>`);
  }

  private setupPage(): void {
    this.page(`<h2>Set up Codeville</h2>
<p>Codeville works with your own AI key, a model on your computer, or Claude Code. Its server runs on this computer, and your keys stay here.</p>
<p>Setting it up happens once and takes about a minute:</p>
<ul><li>it needs Python 3.10 or newer</li><li>it downloads about 100 MB: the server's parts from PyPI, and OpenCode, the program that works with your key</li><li>everything goes into <code>~/.code-visualizer</code></li></ul>
<button data-do="setup">Set up</button>`);
  }

  private problemPage(err: unknown): void {
    this.log.appendLine(err instanceof Error ? (err.stack ?? err.message) : String(err));
    const what = err instanceof SetupProblem ? err.message : 'That did not work';
    const next = err instanceof SetupProblem ? err.next : `${err instanceof Error ? err.message : ''} The log says more.`;
    this.page(`<div role="alert"><h2>${escape(what)}</h2><p>${escape(next)}</p></div>
<button data-do="retry">Try again</button><button data-do="setup" class="second">Set up again</button><button data-do="log" class="second">Show the log</button>`);
  }

  private appPage(): void {
    const web = this.view?.webview;
    if (!web) return;
    const media = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const base = web.asWebviewUri(media).toString();
    const bridge = web.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, 'dist', 'page.js')).toString();
    const src = web.cspSource;
    web.html = readFileSync(join(media.fsPath, 'index.html'), 'utf8')
      .replace(/<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/?>/, `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${src}; style-src ${src} 'unsafe-inline'; font-src ${src}; img-src ${src} data:;">`)
      .replace(/(src|href)="\.\//g, `$1="${base}/`)
      .replace('<html lang="en">', `<html lang="en" data-root="${escape(this.root())}">`)
      .replace('</title>', `</title><script src="${bridge}"></script>`);
  }
}

/** Opens a file of the project beside the chat. A path that leads out of the project is refused. */
async function openFile(root: string, rel: string): Promise<void> {
  const base = resolve(root);
  const full = resolve(base, rel);
  if (!vscode.workspace.workspaceFolders?.some((f) => same(f.uri.fsPath, base)) || !full.startsWith(base + sep)) return;
  try {
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(full));
  } catch {
    void vscode.window.showWarningMessage(`Codeville: ${rel} could not be opened. It may have been removed.`);
  }
}

/** Says in the editor when an agent of this window's folders needs the person, finished or failed. */
class Watcher {
  private readonly item = vscode.window.createStatusBarItem('codeville.status', vscode.StatusBarAlignment.Left, 0);
  private readonly noticer = new Noticer();
  private readonly started = Date.now();
  private readonly seen = new Set<string>();
  private stop: (() => void) | null = null;
  private asked: NodeJS.Timeout | undefined;

  constructor(private readonly server: Server, private readonly panel: Panel) {
    this.item.name = 'Codeville';
    this.item.command = 'codeville.open';
    this.paint([]);
    this.item.show();
  }

  begin(): void {
    if (this.stop) return;
    this.stop = follow(this.server, { state: (open) => open && this.refresh(), message: (data) => void this.on(data) });
  }

  private mine(r: AgentRun): boolean {
    return (vscode.workspace.workspaceFolders ?? []).some((f) => same(f.uri.fsPath, r.root));
  }

  private async activity(): Promise<Activity | null> {
    const r = await request(this.server, '/api/activity', undefined);
    return r.status === 200 ? (r.data as Activity) : null;
  }

  private refresh(): void {
    clearTimeout(this.asked);
    this.asked = setTimeout(() => void this.activity().then((a) => a && this.paint(a.running.filter((r) => this.mine(r)))), 150);
  }

  private async on(data: string): Promise<void> {
    let e: CvEvent;
    try {
      e = JSON.parse(data) as CvEvent;
    } catch {
      return;
    }
    if (e.type !== 'agent.run' || this.seen.has(e.id)) return;
    this.seen.add(e.id);
    if (this.seen.size > 1000) this.seen.delete(this.seen.values().next().value as string);
    if (e.ts < this.started || !this.mine(e.run)) return;
    this.refresh();
    if (!noticeOf(e.run)) return;
    const wants: NotifySettings | undefined = (await this.activity())?.notify;
    const n = wants && this.noticer.next(e.run, wants);
    if (!n || (!wants.always && this.panel.visible && vscode.window.state.focused)) return;
    if (n.kind === 'update') {
      vscode.window.setStatusBarMessage(`$(comment-discussion) ${n.title}`, 8000);
      return;
    }
    const text = `${n.title}. ${n.body}`;
    const show = n.kind === 'needs' ? vscode.window.showWarningMessage : n.kind === 'failed' ? vscode.window.showErrorMessage : vscode.window.showInformationMessage;
    if ((await show(text, 'Open Codeville')) === 'Open Codeville') await this.panel.open();
  }

  private paint(running: AgentRun[]): void {
    const needs = running.find((r) => r.state === 'waiting');
    this.item.text = needs ? '$(bell-dot) Codeville needs you' : running.length ? `$(loading~spin) Codeville: ${running.length} at work` : '$(comment-discussion) Codeville';
    this.item.tooltip = needs ? `${needs.need}. ${needs.title}` : running.length ? running.map((r) => `${r.engine || r.kind}: ${r.title}`).join('\n') : 'Open the Codeville chat';
    this.item.backgroundColor = needs ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
  }

  dispose(): void {
    clearTimeout(this.asked);
    this.stop?.();
    this.item.dispose();
  }
}

/** “In src/app.ts, lines 3 to 9:” and the lines themselves, ready to be asked about. */
function quote(doc: vscode.TextDocument, range: vscode.Range): string {
  const rel = vscode.workspace.asRelativePath(doc.uri, false);
  const text = doc.getText(range);
  const lines = range.start.line === range.end.line ? `line ${range.start.line + 1}` : `lines ${range.start.line + 1} to ${range.end.line + 1}`;
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `In ${rel}, ${lines}:\n${fence}${doc.languageId}\n${text.slice(0, 8000)}\n${fence}\n`;
}

/** “Fix with Codeville” on every problem the editor underlines. It fills the chat; the person sends it. */
const fixes: vscode.CodeActionProvider = {
  provideCodeActions(doc, _range, at) {
    if (doc.uri.scheme !== 'file' || !vscode.workspace.getWorkspaceFolder(doc.uri)) return [];
    return at.diagnostics.slice(0, 3).map((d) => {
      const a = new vscode.CodeAction('Fix with Codeville', vscode.CodeActionKind.QuickFix);
      const code = typeof d.code === 'object' ? d.code.value : d.code;
      const about = `Fix this problem in ${vscode.workspace.asRelativePath(doc.uri, false)}, line ${d.range.start.line + 1}: ${d.message}${d.source ? ` (${d.source}${code !== undefined ? ` ${code}` : ''})` : ''}`;
      a.command = { command: 'codeville.draft', title: 'Fix with Codeville', arguments: [about] };
      a.diagnostics = [d];
      return a;
    });
  },
};

export function activate(ctx: vscode.ExtensionContext): { server: Server; panel: Panel } {
  const log = vscode.window.createOutputChannel('Codeville');
  const server = new Server(join(ctx.extensionPath, 'server'), String((ctx.extension.packageJSON as { version: string }).version), () => vscode.workspace.getConfiguration('codeville').get<string>('python', '').trim(), (t) => log.appendLine(t));
  let watcher: Watcher | null = null;
  const panel = new Panel(ctx, server, log, () => watcher?.begin());
  watcher = new Watcher(server, panel);
  const page = (name: string) => (): Promise<void> => panel.open({ t: 'page', name });
  const cmd = (id: string, fn: (...a: never[]) => unknown): vscode.Disposable => vscode.commands.registerCommand(id, fn as (...a: unknown[]) => unknown);
  ctx.subscriptions.push(
    log,
    watcher,
    vscode.window.registerWebviewViewProvider(VIEW, panel, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, fixes, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void panel.show()),
    cmd('codeville.open', () => panel.open()),
    cmd('codeville.agents', page('cv:open-agents')),
    cmd('codeville.team', page('cv:open-team')),
    cmd('codeville.how', page('cv:open-how')),
    cmd('codeville.settings', page('cv:open-settings')),
    cmd('codeville.skills', page('cv:open-skills')),
    cmd('codeville.memory', page('cv:open-memory')),
    cmd('codeville.aiHub', page('cv:open-hub')),
    cmd('codeville.draft', (text: string) => panel.open({ t: 'draft', text: String(text) })),
    cmd('codeville.addSelection', () => {
      const ed = vscode.window.activeTextEditor;
      if (!ed) return undefined;
      const at = ed.selection.isEmpty ? ed.document.lineAt(ed.selection.active.line).range : ed.selection;
      return panel.open({ t: 'draft', text: quote(ed.document, at) });
    }),
    cmd('codeville.addFile', (uri?: vscode.Uri) => {
      const at = uri ?? vscode.window.activeTextEditor?.document.uri;
      return at?.scheme === 'file' ? panel.open({ t: 'draft', text: `Look at ${relative(panel.root(), at.fsPath).split(sep).join('/')} ` }) : undefined;
    }),
    cmd('codeville.chooseFolder', async () => {
      const f = await vscode.window.showWorkspaceFolderPick({ placeHolder: 'The folder Codeville works in' });
      if (f?.uri.scheme === 'file') panel.choose(f.uri.fsPath);
    }),
    cmd('codeville.serverPage', async (admin?: unknown) => {
      const a = await server.address().catch(() => null);
      if (!a) return;
      // The way into the admin portal carries its key, so the server is asked for it only when it is needed.
      const r = admin === true ? await request(server, '/api/portal', {}) : null;
      const path = (r?.data as { path?: string } | undefined)?.path ?? '';
      await vscode.env.openExternal(vscode.Uri.parse(`http://127.0.0.1:${a.port}${path.startsWith('/admin#key=') ? path : '/'}`));
    }),
    cmd('codeville.showLog', () => log.show()),
  );
  return { server, panel };
}

export function deactivate(): void {
  // The server stops by itself when no window uses it any more.
}
