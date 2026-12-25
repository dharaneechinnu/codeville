/** Finds Codeville Server on this computer, sets it up once when it is missing, and starts it when it does not run.
 *
 * Everything lives in ~/.code-visualizer, the folder the desktop app uses too, so VS Code, Cursor and the desktop app
 * share one server, one set of keys and one memory. Setting up copies the server out of the extension (whose folder
 * changes with every update), makes a Python environment of its own, and fetches OpenCode, checked against a checksum. */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import opencode from '../../scripts/opencode.json';

export interface Address {
  port: number;
  token: string;
}
export type Say = (text: string) => void;

export class SetupProblem extends Error {
  constructor(message: string, readonly next: string) {
    super(message);
  }
}

const win = process.platform === 'win32';
const home = (): string => process.env.CV_HOME || join(homedir(), '.code-visualizer');
const app = (): string => join(home(), 'app');
const envPython = (): string => (win ? join(app(), 'python-env', 'Scripts', 'python.exe') : join(app(), 'python-env', 'bin', 'python'));
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const run = (file: string, args: string[], timeout: number, cwd?: string): Promise<{ ok: boolean; out: string }> =>
  new Promise((done) => {
    execFile(file, args, { timeout, cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, out, bad) => done({ ok: !err, out: `${out}${bad}${err && !out && !bad ? err.message : ''}` }));
  });

export function readAddress(): Address | null {
  try {
    const c = JSON.parse(readFileSync(join(home(), 'config.json'), 'utf8')) as Partial<Address>;
    return typeof c.port === 'number' && typeof c.token === 'string' ? { port: c.port, token: c.token } : null;
  } catch {
    return null;
  }
}

/** This person's Codeville Server answers there. Another program on that port does not count, and neither does the server
 * of somebody else on the same computer, which does not know this token. */
export async function healthy(a: Address | null): Promise<boolean> {
  if (!a) return false;
  try {
    const r = await fetch(`http://127.0.0.1:${a.port}/health`, { signal: AbortSignal.timeout(1500) });
    if (!r.ok || ((await r.json()) as { app?: string }).app !== 'codeville-server') return false;
    const mine = await fetch(`http://127.0.0.1:${a.port}/api/features`, { headers: { 'x-cv-token': a.token }, signal: AbortSignal.timeout(1500) });
    return mine.ok;
  } catch {
    return false;
  }
}

/** The installed desktop app brings its own Python and OpenCode, so nothing has to be fetched. */
function desktopApp(): { python: string; opencode: string } | null {
  if (!win || !process.env.LOCALAPPDATA) return null;
  for (const name of ['Codeville', 'code-visualizer']) {
    const backend = join(process.env.LOCALAPPDATA, 'Programs', name, 'resources', 'backend');
    const found = { python: join(backend, 'python', 'python.exe'), opencode: join(backend, 'opencode') };
    if (existsSync(found.python) && existsSync(join(found.opencode, 'opencode.exe'))) return found;
  }
  return null;
}

async function findPython(asked: string): Promise<{ file: string; args: string[] }> {
  const tries: [string, string[]][] = asked
    ? [[asked, []]]
    : win
      ? [['py', ['-3']], ['python', []], ['python3', []]]
      : [...['python3.13', 'python3.12', 'python3.11', 'python3.10', 'python3', 'python'].map((f): [string, string[]] => [f, []]), ['/opt/homebrew/bin/python3', []], ['/usr/local/bin/python3', []]];
  for (const [file, args] of tries) {
    const r = await run(file, [...args, '-c', 'import sys; print("cv", sys.version_info[0] * 100 + sys.version_info[1])'], 10_000);
    const v = Number(/cv (\d+)/.exec(r.out)?.[1] ?? 0);
    if (r.ok && v >= 310) return { file, args };
  }
  throw new SetupProblem(asked ? `${asked} is not Python 3.10 or newer` : 'Python 3.10 or newer was not found', asked ? 'Correct the setting “Codeville: Python”, then press Set up again.' : 'Install Python from python.org (on Windows, tick “Add python.exe to PATH”), then press Set up again.');
}

const sizeMb = (n: number): string => `${Math.round(n / 1e6)} MB`;

async function fetchOpencode(to: string, say: Say): Promise<void> {
  const os = win ? 'windows' : process.platform;
  const platform = `${os}-${process.arch}${process.arch === 'x64' ? '-baseline' : ''}`;
  const want = `${opencode.version} ${platform}`;
  const sum = (opencode.sha512 as Record<string, string>)[platform];
  const exe = win ? 'opencode.exe' : 'opencode';
  if (existsSync(join(to, exe)) && existsSync(join(to, 'VERSION')) && readFileSync(join(to, 'VERSION'), 'utf8') === want) return;
  if (!sum) throw new SetupProblem(`The key agent does not exist for ${platform}`, 'Use Claude Code or another account in the Chat instead.');
  say('Downloading the key agent (OpenCode)…');
  const name = `opencode-${platform}`;
  const res = await fetch(`https://registry.npmjs.org/${name}/-/${name}-${opencode.version}.tgz`);
  if (!res.ok || !res.body) throw new SetupProblem(`The download answered ${res.status}`, 'Check the internet connection, then press Set up again.');
  const all = Number(res.headers.get('content-length') ?? 0);
  const parts: Uint8Array[] = [];
  let got = 0;
  let told = 0;
  for await (const p of res.body as unknown as AsyncIterable<Uint8Array>) {
    parts.push(p);
    got += p.length;
    if (got - told > 4e6) {
      told = got;
      say(`Downloading the key agent (OpenCode): ${sizeMb(got)}${all ? ` of ${sizeMb(all)}` : ''}`);
    }
  }
  const data = Buffer.concat(parts);
  if (createHash('sha512').update(data).digest('base64') !== sum) throw new SetupProblem('The key agent that arrived is not the one that was tested', 'It was thrown away. Press Set up again.');
  const tmp = mkdtempSync(join(dirname(to), 'opencode-tmp-'));
  try {
    writeFileSync(join(tmp, 'package.tgz'), data);
    const r = await run(win ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar', ['-xzf', 'package.tgz'], 120_000, tmp);
    if (!r.ok) throw new SetupProblem('The key agent could not be unpacked', r.out.trim().slice(-200));
    mkdirSync(to, { recursive: true });
    rmSync(join(to, exe), { force: true });
    renameSync(join(tmp, 'package', 'bin', exe), join(to, exe));
    if (!win) chmodSync(join(to, exe), 0o755);
    writeFileSync(join(to, 'VERSION'), want);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export class Server {
  private starting: Promise<Address> | null = null;

  /** bundled: the server/ folder inside this extension. */
  constructor(private readonly bundled: string, private readonly version: string, private readonly askedPython: () => string, private readonly log: Say) {}

  private stampText(): string {
    const needs = createHash('sha256').update(readFileSync(join(this.bundled, 'backend', 'requirements-runtime.txt'))).digest('hex').slice(0, 16);
    return JSON.stringify({ needs, opencode: opencode.version });
  }

  /** Whether the server can start without asking the person for the downloads. */
  ready(): boolean {
    if (desktopApp()) return true;
    try {
      return existsSync(envPython()) && readFileSync(join(app(), 'READY'), 'utf8') === this.stampText();
    } catch {
      return false;
    }
  }

  /** The server's own files. Kept outside the extension, because Claude Code's plugin is registered by its path. */
  private copyFiles(): void {
    const mark = join(app(), 'FILES');
    const now = `${this.version} ${statSync(join(this.bundled, 'backend', 'serve.py')).mtimeMs}`;
    if (existsSync(mark) && readFileSync(mark, 'utf8') === now) return;
    rmSync(mark, { force: true }); // cut off half-way, it is done again next time
    mkdirSync(app(), { recursive: true });
    for (const part of ['backend/visualizer', 'backend/cv_backend']) rmSync(join(app(), part), { recursive: true, force: true });
    for (const part of readdirSync(this.bundled)) cpSync(join(this.bundled, part), join(app(), part), { recursive: true });
    writeFileSync(mark, now);
  }

  /** Runs once, after the person agreed to it. */
  async setup(say: Say): Promise<void> {
    const tell: Say = (t) => {
      this.log(t);
      say(t);
    };
    tell('Copying the server…');
    this.copyFiles();
    const python = await findPython(this.askedPython());
    const env = join(app(), 'python-env');
    tell('Preparing Python…');
    rmSync(join(app(), 'READY'), { force: true });
    const made = await run(python.file, [...python.args, '-m', 'venv', '--clear', env], 180_000);
    if (!made.ok) {
      this.log(made.out);
      throw new SetupProblem('Python could not make a folder of its own', /ensurepip|python3-venv/.test(made.out) ? 'Run `sudo apt install python3-venv` in a terminal, then press Set up again.' : 'The log says why. Fix it, then press Set up again.');
    }
    tell('Installing the server’s parts…');
    const got = await run(envPython(), ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '-r', join(app(), 'backend', 'requirements-runtime.txt')], 600_000);
    this.log(got.out);
    if (!got.ok) throw new SetupProblem('The server’s parts could not be installed', 'Check the internet connection. The log says more. Then press Set up again.');
    await fetchOpencode(join(app(), 'backend', 'opencode'), tell);
    writeFileSync(join(app(), 'READY'), this.stampText());
  }

  /** The address of a server that answers. Starts one when needed. */
  async address(): Promise<Address> {
    const now = readAddress();
    if (await healthy(now)) return now!;
    this.starting ??= this.start().finally(() => (this.starting = null));
    return this.starting;
  }

  private async start(): Promise<Address> {
    mkdirSync(home(), { recursive: true });
    const lock = join(home(), 'starting.lock');
    let mine = false;
    for (let i = 0; i < 160; i++) {
      // Several windows open at once when the editor starts. One of them starts the server, the others wait for it.
      const now = readAddress();
      if (await healthy(now)) return now!;
      try {
        closeSync(openSync(lock, 'wx'));
        mine = true;
        break;
      } catch {
        try {
          if (Date.now() - statSync(lock).mtimeMs > 40_000) rmSync(lock, { force: true });
        } catch {
          // The other window just finished.
        }
      }
      await wait(250);
    }
    try {
      return await this.launch();
    } finally {
      if (mine) rmSync(lock, { force: true });
    }
  }

  private tail(): string {
    try {
      return readFileSync(join(home(), 'server.log'), 'utf8').slice(-1500);
    } catch {
      return '';
    }
  }

  private async launch(): Promise<Address> {
    this.copyFiles();
    const desktop = desktopApp();
    if (desktop && !existsSync(join(app(), 'backend', 'opencode'))) cpSync(desktop.opencode, join(app(), 'backend', 'opencode'), { recursive: true });
    const python = existsSync(envPython()) ? envPython() : desktop?.python;
    if (!python) throw new SetupProblem('Codeville Server is not set up yet', 'Press Set up.');
    // It outlives this window, because other windows use it too, and stops by itself when nobody has used it for 10 minutes.
    const out = join(home(), 'server.log');
    const fd = openSync(out, 'w', 0o600);
    const child = spawn(python, [join(app(), 'backend', 'serve.py')], {
      cwd: join(app(), 'backend'),
      detached: true,
      windowsHide: true,
      stdio: ['ignore', fd, fd],
      env: { ...process.env, PYTHONUNBUFFERED: '1', CV_IDLE_EXIT: process.env.CV_IDLE_EXIT ?? '10' },
    });
    closeSync(fd);
    let ended = '';
    child.on('error', (e) => (ended = e.message));
    child.on('exit', (code) => (ended = `it stopped with code ${code}`));
    child.unref();
    this.log('Starting Codeville Server…');
    for (let i = 0; i < 120 && !ended; i++) {
      const a = readAddress();
      if (await healthy(a)) {
        this.log(`Codeville Server answers on port ${a!.port}.`);
        return a!;
      }
      await wait(250);
    }
    const a = readAddress();
    if (await healthy(a)) return a!; // another one was already there
    this.log(`Codeville Server did not start: ${ended || 'no answer in 30 seconds'}\n${this.tail()}`);
    throw new SetupProblem('Codeville Server did not start', 'The log says why. Press Try again after fixing it, or Set up to install it again.');
  }
}
