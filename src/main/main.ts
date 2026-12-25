import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, Notification, protocol, session, shell } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// The packaged UI is served from app:// instead of file://, so the hand tracking runtime and model can be fetched.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const MIME: Record<string, string> = { '.wasm': 'application/wasm', '.js': 'text/javascript', '.task': 'application/octet-stream' };

let win: BrowserWindow | null = null;
let backend: ChildProcess | null = null;

interface Config {
  port: number;
  token: string;
}

function home(): string {
  return process.env.CV_HOME ?? join(homedir(), '.code-visualizer');
}

function configFile(): string {
  return join(home(), 'config.json');
}

/** Which Codeville Server the window uses: the one on this computer (started by the app when needed), or another one,
 * here or on the network, reached by its address and token. Kept in desktop.json beside the server's config. */
interface ServerChoice {
  mode: 'local' | 'remote';
  url: string;
  token: string;
  /** The remote server's certificate fingerprint (sha256/…), from its settings page. Remote access is https only. */
  fingerprint?: string;
}

const FINGERPRINT = /^sha256\/[A-Za-z0-9+/]{43}=$/;
/** A server being tried in the Connect form, trusted by its fingerprint until the choice is saved or refused. */
let trying: { host: string; fingerprint: string } | null = null;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function isThisComputer(url: string): boolean {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(hostOf(url));
}

/** Remote servers use a self-signed certificate. Chromium accepts it only for the chosen server's address and only
 * when its fingerprint is the one the user pasted; every other site keeps Chromium's normal checks. */
function pinRemoteCertificate(): void {
  session.defaultSession.setCertificateVerifyProc((req, callback) => {
    const choice = readChoice();
    const pins = [trying, choice.mode === 'remote' && choice.fingerprint ? { host: hostOf(choice.url), fingerprint: choice.fingerprint } : null];
    const pinned = pins.some((p) => p && p.host === req.hostname && p.fingerprint === req.certificate.fingerprint);
    callback(pinned ? 0 : -3);
  });
}

function choiceFile(): string {
  return join(home(), 'desktop.json');
}

function readChoice(): ServerChoice {
  try {
    const c = JSON.parse(readFileSync(choiceFile(), 'utf8')) as Partial<ServerChoice>;
    if (c.mode === 'remote' && typeof c.url === 'string' && typeof c.token === 'string') {
      const fingerprint = typeof c.fingerprint === 'string' && FINGERPRINT.test(c.fingerprint) ? c.fingerprint : undefined;
      return { mode: 'remote', url: c.url, token: c.token, fingerprint };
    }
  } catch {
    // No file yet: use this computer.
  }
  return { mode: 'local', url: '', token: '' };
}

function saveChoice(c: ServerChoice): void {
  mkdirSync(home(), { recursive: true });
  writeFileSync(choiceFile(), JSON.stringify(c, null, 2), { encoding: 'utf8', mode: 0o600 });
}

/** Asks a server whether it is a Codeville Server and accepts this token. Uses Chromium's network stack (net.fetch),
 * so a remote server's certificate goes through pinRemoteCertificate. */
async function probe(url: string, token: string): Promise<{ ok: boolean; name?: string; version?: string; error?: string }> {
  if (!url.startsWith('https://') && !isThisComputer(url)) {
    return { ok: false, error: 'Another computer is reached over https now. Use https:// and paste the fingerprint from its settings page.' };
  }
  try {
    const h = await net.fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) });
    const hd = (await h.json()) as { app?: string; name?: string; version?: string };
    if (!h.ok) return { ok: false, error: `The server answered ${h.status}.` };
    const a = await net.fetch(`${url}/api/server`, { headers: { 'x-cv-token': token }, signal: AbortSignal.timeout(3000) });
    if (a.status === 401 || a.status === 403) return { ok: false, error: 'The server did not accept that token.' };
    return { ok: a.ok, name: hd.name, version: hd.version, error: a.ok ? undefined : `The server answered ${a.status}.` };
  } catch {
    return {
      ok: false,
      error: url.startsWith('https://')
        ? 'No answer, or the certificate did not match that fingerprint. Check the address and copy the fingerprint again from the server\'s settings page.'
        : 'Nothing answered at that address. Is Codeville Server running there, with remote access on?',
    };
  }
}

function readConfig(): Config | null {
  try {
    const c = JSON.parse(readFileSync(configFile(), 'utf8')) as Config;
    return typeof c.port === 'number' && typeof c.token === 'string' ? c : null;
  } catch {
    return null;
  }
}

/** The Django backend: a folder next to the app when installed, the project's own folder in development. */
function backendLaunch(): { python: string; script: string; cwd: string } {
  const packaged = app.isPackaged;
  const root = packaged ? join(process.resourcesPath, 'backend') : resolve(__dirname, '../../backend');
  const venv = join(root, '.venv', 'Scripts', 'python.exe');
  const bundled = join(root, 'python', 'python.exe');
  const python = process.env.CV_PYTHON ?? (existsSync(bundled) ? bundled : existsSync(venv) ? venv : 'python');
  return { python, script: join(root, 'serve.py'), cwd: root };
}

/** The Claude Code plugin folder: next to the app when installed, the project's own folder in development. */
function pluginDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'plugin') : resolve(__dirname, '../../plugin');
}

/** This person's server answers: someone else on the same computer can have one too, which does not know this token. */
async function healthy({ port, token }: Config): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/features`, { headers: { 'x-cv-token': token }, signal: AbortSignal.timeout(1000) });
    return r.ok;
  } catch {
    return false;
  }
}

/** Starts the backend, and waits until it answers. Returns the port it ended up on. */
async function startBackend(): Promise<Config> {
  const { python, script, cwd } = backendLaunch();
  const existing = readConfig();
  // A backend from an earlier run may still be there. Use it instead of starting a second one.
  if (existing && (await healthy(existing))) return existing;

  let output = '';
  backend = spawn(python, [script], { cwd, windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: '1' } });
  backend.stdout?.on('data', (d: Buffer) => (output += d.toString()));
  backend.stderr?.on('data', (d: Buffer) => (output += d.toString()));
  const failed = new Promise<never>((_, reject) => {
    backend?.on('error', (e) => reject(new Error(`Could not start Python (${python}): ${e.message}`)));
    backend?.on('exit', (code) => reject(new Error(`The backend stopped with code ${code}.\n${output.slice(-600)}`)));
  });
  const ready = (async (): Promise<Config> => {
    for (let i = 0; i < 80; i++) {
      const cfg = readConfig();
      if (cfg && (await healthy(cfg))) return cfg;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`The backend did not answer in 20 seconds.\n${output.slice(-600)}`);
  })();
  return Promise.race([ready, failed]);
}

/** Serves the built UI folder. Anything outside it is refused. */
function serveUi(serverBase: string): void {
  const ui = resolve(__dirname, '../renderer');
  // The page's CSP allows this computer only. A Codeville Server on another computer is added to connect-src here,
  // by its exact origin, so the page can reach the server the user chose and nothing else.
  const origin = new URL(serverBase).origin;
  protocol.handle('app', async (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname);
    const full = resolve(ui, '.' + rel);
    if (full !== ui && !full.startsWith(ui + sep)) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(full).toString());
    if (extname(full) === '.html') {
      const html = (await res.text()).replace("connect-src 'self'", `connect-src 'self' ${origin}`);
      return new Response(html, { status: res.status, headers: { 'content-type': 'text/html' } });
    }
    const type = MIME[extname(full)];
    return type ? new Response(res.body, { status: res.status, headers: { 'content-type': type } }) : res;
  });
}

/** The only permission the window may ask for is the camera (video, never the microphone), for hand gestures. */
function limitPermissions(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
    callback(wc === win?.webContents && permission === 'media' && types.length > 0 && types.every((t) => t === 'video'));
  });
  ses.setPermissionCheckHandler((_wc, permission, origin, details) => {
    // Chromium also asks this while a stream is open, sometimes with no window and no kind of media, so only the
    // microphone and other pages are refused here.
    const type = (details as { mediaType?: string }).mediaType;
    return permission === 'media' && type !== 'audio' && /^(app:\/\/codeville|http:\/\/(localhost|127\.0\.0\.1):5180)/.test(origin);
  });
}

/** The server the window will use: the remote one when chosen and reachable, else this computer's. */
async function pickServer(): Promise<{ base: string; token: string; mode: 'local' | 'remote'; note: string }> {
  const choice = readChoice();
  if (choice.mode === 'remote') {
    const p = await probe(choice.url, choice.token);
    if (p.ok) return { base: choice.url, token: choice.token, mode: 'remote', note: '' };
    const cfg = await startBackend();
    return { base: `http://127.0.0.1:${cfg.port}`, token: cfg.token, mode: 'local', note: `Could not use ${choice.url}: ${p.error ?? 'no answer'} Using this computer instead.` };
  }
  const cfg = await startBackend();
  return { base: `http://127.0.0.1:${cfg.port}`, token: cfg.token, mode: 'local', note: '' };
}

async function start(): Promise<void> {
  // The standard menu closes the window on Ctrl+W and reloads it on Ctrl+R. Here those keys belong to tabs and the shell.
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] }]));
  }
  pinRemoteCertificate();
  const server = await pickServer();
  limitPermissions();
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#131519' : '#e9ecf1',
    title: 'Codeville',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--cv-base=${server.base}`, `--cv-token=${server.token}`, `--cv-plugin=${pluginDir()}`, `--cv-mode=${server.mode}`, `--cv-note=${encodeURIComponent(server.note)}`],
    },
  });
  // The window may only show the app itself. Links go to the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    // https links, and the settings page of the Codeville Server this window uses (its own address, nothing else).
    // Also the person's own app while they work on it: a port of this computer.
    if (/^https:\/\//.test(url) || /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}(\/|$)/.test(url) || url === `${server.base}/` || url === server.base || url.startsWith(`${server.base}/admin#key=`)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  if (process.env.CV_DEV) await win.loadURL(process.env.CV_DEV_URL ?? 'http://localhost:5180');
  else {
    serveUi(server.base);
    await win.loadURL('app://codeville/index.html');
  }
  win.on('closed', () => {
    win = null;
  });
}

ipcMain.handle('server-get', () => {
  const c = readChoice();
  return { mode: c.mode, url: c.url, hasToken: Boolean(c.token), fingerprint: c.fingerprint ?? '', configPath: configFile() };
});

/** Tries a server, and if it answers, saves the choice and restarts the window on it. */
ipcMain.handle('server-set', async (_e, raw: unknown) => {
  const c = raw as Partial<ServerChoice>;
  if (c?.mode === 'local') {
    saveChoice({ mode: 'local', url: '', token: '' });
  } else {
    const url = String(c?.url ?? '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+$/.test(url)) return { ok: false, error: 'Use an address such as https://192.168.1.20:4317.' };
    const saved = readChoice();
    const token = String(c?.token ?? '').trim() || saved.token;
    let fingerprint: string | undefined;
    if (url.startsWith('https://')) {
      fingerprint = String(c?.fingerprint ?? '').trim() || (hostOf(saved.url) === hostOf(url) ? saved.fingerprint : undefined);
      if (!fingerprint || !FINGERPRINT.test(fingerprint)) {
        return { ok: false, error: "Paste the certificate fingerprint from the server's settings page (it starts with sha256/)." };
      }
      trying = { host: hostOf(url), fingerprint };
    }
    let p: Awaited<ReturnType<typeof probe>>;
    try {
      p = await probe(url, token);
    } finally {
      trying = null;
    }
    if (!p.ok) return p;
    saveChoice({ mode: 'remote', url, token, fingerprint });
  }
  // app.exit skips before-quit, so stop the server this app started here, or it would keep running with no owner
  backend?.kill();
  backend = null;
  app.relaunch();
  app.exit(0);
  return { ok: true };
});

ipcMain.handle('pick-folder', async () => {
  if (!win) return null;
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Open a project folder' });
  return r.canceled ? null : (r.filePaths[0] ?? null);
});

const shownNotices = new Set<Notification>(); // kept until it is closed, or its click would be lost
// The title bar and the menus of the window follow the theme picked inside it.
ipcMain.on('theme', (_e, t: unknown) => {
  if (t === 'system' || t === 'light' || t === 'dark') nativeTheme.themeSource = t;
});
/** An agent finished, failed or needs the person. An urgent one stays on the screen until it is closed. A click brings the
 * window back and opens what it is about. */
ipcMain.on('notify', (_e, raw: unknown) => {
  const n = raw as { id?: unknown; urgent?: unknown; kind?: unknown; title?: unknown; body?: unknown; sound?: unknown } | null;
  if (!win || typeof n?.title !== 'string' || typeof n.body !== 'string' || !Notification.isSupported()) return;
  const note = new Notification({ title: n.title.slice(0, 120), body: n.body.slice(0, 300), silent: n.sound !== true, urgency: n.urgent === true ? 'critical' : 'normal', timeoutType: n.urgent === true ? 'never' : 'default' });
  shownNotices.add(note);
  note.on('close', () => shownNotices.delete(note));
  note.on('click', () => {
    shownNotices.delete(note);
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (typeof n.id === 'string') win.webContents.send('notice-open', n.id);
  });
  note.show();
  if ((n.urgent === true || n.kind === 'needs') && !win.isFocused()) win.flashFrame(true);
});
ipcMain.on('badge', (_e, n: unknown) => {
  if (typeof n === 'number' && n >= 0) app.setBadgeCount(Math.min(99, Math.floor(n))); // macOS and Linux; Windows flashes its button
});

/** Opens a file of the project in the default editor. Refuses paths outside the project folder. */
ipcMain.handle('open-file', async (_e, root: unknown, rel: unknown) => {
  if (typeof root !== 'string' || typeof rel !== 'string') return false;
  const base = resolve(root);
  const full = resolve(base, rel);
  if (full !== base && !full.startsWith(base + sep)) return false;
  return (await shell.openPath(full)) === '';
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.setAppUserModelId('com.codevisualizer.app'); // Windows shows notifications only for a named app
  app
    .whenReady()
    .then(start)
    .catch((err: unknown) => {
      dialog.showErrorBox('Codeville could not start', err instanceof Error ? err.message : String(err));
      backend?.kill();
      app.quit();
    });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => backend?.kill());
}
