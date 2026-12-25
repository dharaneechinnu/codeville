/** Runs in the page before Codeville's own code: gives it the same bridge the desktop window has, over messages. */
import type { CvBridge } from '../../src/renderer/api.js';

declare function acquireVsCodeApi(): { postMessage: (m: unknown) => void };
const vscode = acquireVsCodeApi();
const waiting = new Map<number, (r: { status: number; data: unknown }) => void>();
let count = 0;
let stream: Parameters<NonNullable<CvBridge['stream']>>[0] | null = null;

window.addEventListener('message', (e: MessageEvent) => {
  const m = e.data as { t: string; id: number; status: number; data: unknown; open: boolean; text: string; name: string };
  if (m.t === 'answer') {
    waiting.get(m.id)?.({ status: m.status, data: m.data });
    waiting.delete(m.id);
  } else if (m.t === 'state') stream?.state(m.open);
  else if (m.t === 'event') stream?.message(m.data as string);
  else if (m.t === 'output') stream?.output(m.data as string);
  else if (m.t === 'draft') window.dispatchEvent(new CustomEvent('cv:draft', { detail: m.text }));
  else if (m.t === 'page') window.dispatchEvent(new CustomEvent(m.name));
});

window.cv = {
  baseUrl: '',
  token: '',
  host: 'vscode',
  root: document.documentElement.dataset.root ?? '',
  request: (path, body) =>
    new Promise((done) => {
      const id = ++count;
      waiting.set(id, done);
      vscode.postMessage({ t: 'request', id, path, body });
    }),
  stream: (on) => {
    stream = on;
    vscode.postMessage({ t: 'follow' });
    return () => {
      if (stream === on) stream = null;
    };
  },
  openFile: (root, rel) => {
    vscode.postMessage({ t: 'open-file', root, rel });
    return Promise.resolve(true);
  },
  openServerPage: (admin) => vscode.postMessage({ t: 'server-page', admin: admin === true }),
};
