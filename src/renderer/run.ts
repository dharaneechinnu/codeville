/** The app of the project while it runs: started in a real terminal, with the address it prints. */
import { useSyncExternalStore } from 'react';
import type { SetupJob, Target } from '../shared/types.js';
import { api, onTerm } from './api.js';
import { sayError } from './work.js';

export interface Targets {
  targets: Target[];
  java: { tool: string; wrapper: boolean; wants: number; spring: boolean; android: boolean; version: number } | null;
  needs: { kind: string; title: string; why: string }[];
  setup: SetupJob | null;
  helper: string;
}
export interface Running {
  root: string;
  term: string;
  target: Target;
  /** Where the app answers, once it said so. */
  url: string;
  /** The last lines it printed, without colours. */
  tail: string;
  state: 'starting' | 'up' | 'ended';
  since: number;
}
interface State { root: string; list: Targets | null; picked: string; app: Running | null }

let now: State = { root: '', list: null, picked: '', app: null };
const subs = new Set<() => void>();
const set = (p: Partial<State>): void => { now = { ...now, ...p }; subs.forEach((f) => f()); };
export const useRun = (): State => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => now);

const pickKey = (root: string): string => `cv.run:${root}`;

export async function loadTargets(root: string): Promise<void> {
  if (now.root !== root) set({ root, list: null, picked: localStorage.getItem(pickKey(root)) ?? '' });
  try {
    const list = await api<Targets>('/api/run/targets', { path: root });
    if (now.root === root) set({ list });
  } catch {
    if (now.root === root) set({ list: { targets: [], java: null, needs: [], setup: null, helper: '' } });
  }
}

/** What the Run button does: what the person ran last, else the app itself. */
export const chosen = (s: State): Target | null => s.list?.targets.find((t) => t.id === s.picked) ?? s.list?.targets[0] ?? null;

// eslint-disable-next-line no-control-regex
const COLOURS = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)|\u001b[()][A-Z0-9]|\r(?!\n)/g;
const ADDRESS = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::(\d{2,5}))?/;
/** Spring and others only name the port. */
const PORT = /(?:started on|listening (?:on|at)|running (?:on|at)|serving at)[^\n]{0,24}?\bports?\b\D{0,8}(\d{4,5})\b/i;

export function addressIn(text: string): string {
  const m = ADDRESS.exec(text);
  const port = m ? (m[1] ?? '80') : PORT.exec(text)?.[1];
  return port ? `http://localhost:${port}` : '';
}

let quiet = 0;
onTerm((p) => {
  const a = now.app;
  if (!a || p.term !== a.term) return;
  // Everything after the typed command counts; the command itself can hold an address too.
  const tail = (a.tail + p.data.replace(COLOURS, '')).slice(-6000);
  const url = a.url || addressIn(tail.slice(tail.indexOf('\n') + 1));
  a.tail = tail; // it changes many times a second: the screen follows below
  if (p.ended || url !== a.url) set({ app: { ...a, url, state: p.ended ? 'ended' : url ? 'up' : a.state } });
  else if (!quiet) quiet = window.setTimeout(() => { quiet = 0; if (now.app === a) set({ app: { ...a } }); }, 400);
});

let watch = 0;
/** The shell says when the program in it is over. Windows does not, there it counts as running until it is stopped. */
function follow(term: string): void {
  window.clearInterval(watch);
  let seen = false;
  watch = window.setInterval(() => {
    const a = now.app;
    if (!a || a.term !== term || a.state === 'ended') return window.clearInterval(watch);
    void api<{ busy: boolean | null }>('/api/term', { id: term }).then(({ busy }) => {
      if (busy) seen = true;
      if (busy === false && (seen || Date.now() - a.since > 4000) && now.app?.term === term) set({ app: { ...now.app, state: 'ended' } });
    }).catch(() => { if (now.app?.term === term) set({ app: { ...now.app, state: 'ended' } }); });
  }, 1500);
}

export async function start(root: string, t: Target): Promise<void> {
  if (t.kind !== 'test' && t.kind !== 'build') { localStorage.setItem(pickKey(root), t.id); set({ picked: t.id }); }
  try {
    if (now.app && now.app.root === root) await stop();
    const term = await api<{ id: string }>('/api/term/open', { path: root, cols: 110, rows: 16 });
    set({ app: { root, term: term.id, target: t, url: '', tail: '', state: 'starting', since: Date.now() } });
    window.dispatchEvent(new CustomEvent('cv:term', { detail: term }));
    await api('/api/term', { id: term.id, data: `${t.cwd ? `cd "${t.cwd}"\r` : ''}${t.command}\r` });
    follow(term.id);
  } catch (err) {
    set({ app: null });
    sayError(err);
  }
}

export async function stop(): Promise<void> {
  const a = now.app;
  set({ app: null });
  if (a) await api('/api/term', { id: a.term, close: true }).catch(() => undefined);
}
