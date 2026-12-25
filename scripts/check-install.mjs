// Installs the Windows installer that was just built, opens the app as a person would and gives its agent one small job
// with a key. The AI is a stand-in on this computer, so no real key is needed and nothing leaves it.
//   node scripts/check-install.mjs release/Codeville-Setup-0.2.0.exe
//   node scripts/check-install.mjs --app <program> [args]     without installing, to try this script
// It leaves pictures of the window in release/check.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, seconds) {
  const end = Date.now() + seconds * 1000;
  let last = '';
  while (Date.now() < end) {
    try {
      const got = await check();
      if (got) { console.log(`ok   ${what}`); return got; }
    } catch (e) { last = String(e?.message ?? e); }
    await wait(300);
  }
  throw new Error(`${what}: not after ${seconds} s. ${last}`);
}

const temp = mkdtempSync(join(tmpdir(), 'cv-check-'));
const home = join(temp, 'home');
const project = join(temp, 'my shop');
const shots = resolve('release', 'check');
for (const d of [home, project, shots]) mkdirSync(d, { recursive: true });
writeFileSync(join(project, 'README.md'), '# My shop\n');

const args = process.argv.slice(2);
let program;
let more = [];
let installed = '';
if (args[0] === '--app') [, program, ...more] = args;
else {
  installed = join(temp, 'Codeville');
  execFileSync(resolve(args[0]), ['/S', `/D=${installed}`], { timeout: 240_000 });
  program = join(installed, 'Codeville.exe');
  await until('it installs', () => existsSync(program), 60);
}

const KEY = 'sk-stand-in-12345678';
const FILE = 'from the agent.txt';
const ai = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.method === 'GET') return res.setHeader('content-type', 'application/json').end(JSON.stringify({ data: [{ id: 'stand-in' }] }));
    if (req.headers.authorization !== `Bearer ${KEY}`) return res.writeHead(401).end('{"error":{"message":"wrong key"}}');
    const d = JSON.parse(body);
    if (!d.stream) return res.setHeader('content-type', 'application/json').end(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const say = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'stand-in', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    if (d.tools?.length && !d.messages.some((m) => m.role === 'tool')) {
      say({ role: 'assistant', tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'write', arguments: JSON.stringify({ filePath: FILE, content: 'It works.\n' }) } }] });
      say({}, 'tool_calls');
    } else {
      say({ role: 'assistant', content: 'I made the file.' });
      say({}, 'stop');
    }
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));

const app = spawn(program, [...more, '--remote-debugging-port=9333', `--user-data-dir=${join(temp, 'window')}`], { env: { ...process.env, CV_HOME: home }, stdio: 'ignore' });
let socket;
let failed;
try {
  const target = await until('the window opens', async () => (await (await fetch('http://127.0.0.1:9333/json')).json()).find((t) => t.type === 'page'), 60);
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, no) => { socket.onopen = r; socket.onerror = () => no(new Error('no connection to the window')); });
  let n = 0;
  const waiting = new Map();
  socket.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d.result ?? {}); waiting.delete(d.id); };
  const ask = (method, params = {}) => new Promise((r) => { waiting.set(++n, r); socket.send(JSON.stringify({ id: n, method, params })); });
  const run = async (expression) => (await ask('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
  const text = () => run('document.body.innerText');
  const picture = async (name) => writeFileSync(join(shots, `${name}.png`), Buffer.from((await ask('Page.captureScreenshot')).data ?? '', 'base64'));
  try {
    const config = await until('its server answers', async () => {
      const c = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'));
      return (await (await fetch(`http://127.0.0.1:${c.port}/health`)).json()).app === 'codeville-server' && c;
    }, 90);
    await until('the first page asks how to work', async () => /Vibe coder/.test(await text()), 40);
    await picture('1-first-start');
    const call = async (path, body) => {
      const r = await fetch(`http://127.0.0.1:${config.port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-cv-token': config.token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
      const got = await r.json();
      if (!r.ok) throw new Error(`${path}: ${r.status} ${JSON.stringify(got).slice(0, 400)}`);
      return got;
    };
    await call('/api/ai/settings', { provider: 'custom', baseUrl: `http://127.0.0.1:${ai.address().port}/v1`, model: 'stand-in', apiKey: KEY, makeActive: true });
    await run(`localStorage.setItem('cv.mode', 'developer'); localStorage.setItem('cv.app.lastRoot', ${JSON.stringify(project)})`);
    await ask('Page.reload'); // from outside: the app lets no page navigate by itself
    await until('the project opens', async () => /README\.md/.test(await text()), 40);
    await call('/api/agent/send', { path: project, prompt: 'Make the file', engine: 'key:custom', acceptEdits: true });
    await until('an agent on a key writes a file', () => readFileSync(join(project, FILE), 'utf8') === 'It works.\n', 120);
    await until('its answer is in the Chat', async () => /I made the file\./.test(await text()), 30);
    await picture('2-agent');
  } catch (e) {
    await picture('failed').catch(() => 0);
    console.log(`The window says:\n${String(await text().catch(() => '')).slice(0, 1500)}`);
    if (existsSync(join(home, 'server.log'))) console.log(`The server says:\n${readFileSync(join(home, 'server.log'), 'utf8').slice(-3000)}`);
    throw e;
  }
} catch (e) { failed = e; }
socket?.close();
ai.close();
if (process.platform === 'win32') { try { execFileSync('taskkill', ['/pid', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* it ended already */ } } else app.kill();
if (failed) { console.error(`FAIL ${failed.message}`); process.exit(1); }
console.log('The installed app works.');
process.exit(0);
