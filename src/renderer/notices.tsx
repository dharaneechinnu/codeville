/** News from the agents: the list behind the bell, short messages in the window, and notifications of the system. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Noticer, type Notice } from '../shared/notice.js';
import type { AgentRun } from '../shared/types.js';
import { bridge } from './api.js';
import { openAgents } from './agents.js';
import { Ico } from './icons.js';
import { useCv } from './state.js';
import { work } from './work.js';

export interface Kept extends Pick<Notice, 'id' | 'kind' | 'level' | 'title' | 'body'> {
  at: number;
  read: boolean;
  run: Pick<AgentRun, 'id' | 'kind' | 'root'>;
}

const PLACE = 'cv.notices';
const MOST = 40;
const load = (): Kept[] => {
  try {
    const v = JSON.parse(localStorage.getItem(PLACE) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as Kept[]).filter((n) => n && typeof n.id === 'string' && typeof n.title === 'string' && !!n.run).slice(0, MOST) : [];
  } catch {
    return [];
  }
};
let list = load();
const subs = new Set<() => void>();
const put = (next: Kept[]): void => {
  list = next.slice(0, MOST);
  try {
    localStorage.setItem(PLACE, JSON.stringify(list));
  } catch {
    // The list is still right in this window.
  }
  bridge().badge?.(list.filter((n) => !n.read && n.kind === 'needs').length);
  subs.forEach((f) => f());
};
export const useNotices = (): Kept[] => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => list);
const markRead = (is: (n: Kept) => boolean): void => {
  if (list.some((n) => !n.read && is(n))) put(list.map((n) => (is(n) ? { ...n, read: true } : n)));
};

export const same = (a: string, b: string): boolean => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();

/** Whether the place where this run shows itself is on the screen. */
const inView = (kind: AgentRun['kind']): boolean => !!document.querySelector<HTMLElement>(kind === 'skills' ? '.skillform' : kind === 'agents' ? '.agentform:not(.skillform)' : '.chat')?.offsetParent;

/** Where to read about a run and answer it: the Chat, or the form that asked for it. */
export function useGoTo(): (n: Kept) => void {
  const { root, openProject } = useCv();
  return (n) => {
    markRead((x) => x.run.id === n.run.id);
    if (!same(n.run.root, root)) void openProject(n.run.root);
    if (n.run.kind === 'skills' || n.run.kind === 'agents') window.dispatchEvent(new Event(n.run.kind === 'skills' ? 'cv:open-skills' : 'cv:open-team'));
    else {
      window.dispatchEvent(new Event('cv:open-chat'));
      work.put({ chat: true });
    }
  };
}

/** Listens to the runs. Keeps each moment in the list, and tells it as loud as the person asked for. */
export function Notifier(): null {
  const { events, activity, root } = useCv();
  const opened = useRef(Date.now());
  const seen = useRef(new Set<string>());
  const noticer = useRef(new Noticer());
  const go = useGoTo();
  const goNow = useRef(go);
  goNow.current = go;
  const wants = activity?.notify;
  useEffect(() => bridge().onNotice?.((id) => { const n = list.find((x) => x.id === id); if (n) goNow.current(n); }), []);
  useEffect(() => {
    if (!wants) return;
    const b = bridge();
    for (const e of events) {
      if (e.type !== 'agent.run' || seen.current.has(e.id)) continue;
      seen.current.add(e.id);
      const over = e.run.state !== 'waiting';
      const n = noticer.current.next(e.run, wants);
      // Once the run goes on, nobody has to answer it any more.
      if (over && list.some((x) => x.kind === 'needs' && !x.read && x.run.id === e.run.id && x.id !== n?.id)) {
        markRead((x) => x.kind === 'needs' && x.run.id === e.run.id && x.id !== n?.id);
        window.dispatchEvent(new CustomEvent('cv:answered', { detail: e.run.id }));
      }
      if (!n || list.some((x) => x.id === n.id)) continue;
      const fresh = e.ts >= opened.current;
      const front = document.hasFocus();
      // What the person is looking at is no news. It is still in the list.
      const watched = front && same(e.run.root, root) && inView(e.run.kind);
      const item: Kept = { id: n.id, kind: n.kind, level: n.level, title: n.title, body: n.body, at: e.ts, read: watched || (!fresh && n.kind !== 'needs' && n.kind !== 'failed'), run: { id: e.run.id, kind: e.run.kind, root: e.run.root } };
      put([item, ...list]);
      if (!fresh || b.host === 'vscode') continue; // the extension tells it in VS Code's own way, also when this page is closed
      if (!watched) window.dispatchEvent(new CustomEvent<Kept>('cv:notice', { detail: item }));
      if (n.level === 'app' || (front && !wants.always)) continue;
      showOnDesktop(item, wants.sound, () => goNow.current(item));
    }
    if (seen.current.size > 2000) seen.current = new Set([...seen.current].slice(-1000));
  }, [events, wants, root]);
  return null;
}

/** A notification of the system. An urgent one stays on the screen until the person closes it. */
export function showOnDesktop(n: Pick<Kept, 'id' | 'kind' | 'level' | 'title' | 'body'>, sound: boolean, onClick: () => void): void {
  const b = bridge();
  const urgent = n.level === 'priority';
  if (b.notify) b.notify({ id: n.id, kind: n.kind, title: n.title, body: n.body, sound, urgent });
  else if ('Notification' in window && Notification.permission === 'granted') {
    const note = new Notification(n.title, { body: n.body, silent: !sound, requireInteraction: urgent, tag: n.id });
    note.onclick = () => { window.focus(); onClick(); };
  }
}

const ago = (ms: number): string => {
  const min = Math.round(ms / 60_000);
  return min < 1 ? 'now' : min < 60 ? `${min} min` : min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`;
};
const TONE: Record<Kept['kind'], string> = { needs: 'warn', done: 'ok', failed: 'bad', update: '' };

/** The bell in the title bar, with what is new, and the list behind it. */
export function Bell(): JSX.Element {
  const all = useNotices();
  const go = useGoTo();
  const { root } = useCv();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const fresh = all.filter((n) => !n.read);
  const asks = fresh.some((n) => n.kind === 'needs');
  // What was new when the list opened stays marked while it is open.
  const [was, setWas] = useState<string[]>([]);
  const show = (on: boolean): void => {
    if (on) setWas(fresh.map((n) => n.id));
    else markRead(() => true);
    setOpen(on);
  };
  const now = useRef(show);
  now.current = show;
  useEffect(() => {
    if (!open) return undefined;
    const off = (e: Event): void => { if (!box.current?.contains(e.target as Node)) now.current(false); };
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); now.current(false); box.current?.querySelector('button')?.focus(); } };
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', esc, true); };
  }, [open]);
  const tip = fresh.length ? `Notifications: ${fresh.length} new${asks ? ', an agent needs you' : ''}` : 'Notifications';
  return (
    <div className="menuwrap bell" ref={box}>
      <button className="ico" aria-haspopup="dialog" aria-expanded={open} title={tip} aria-label={tip} onClick={() => show(!open)}>
        <Ico name="bell" />{fresh.length > 0 && <b className={asks ? 'needs' : ''}>{fresh.length > 9 ? '9+' : fresh.length}</b>}
      </button>
      {open && (
        <div className="menu notes" role="dialog" aria-label="Notifications">
          <div className="noteh"><b>Notifications</b><span className="sp" />
            {all.length > 0 && <button className="lnk" onClick={() => put([])}>Clear</button>}
            <button className="ico" title="When to tell me" aria-label="When to tell me" onClick={() => { show(false); openAgents(); window.setTimeout(() => document.getElementById('tell-me')?.scrollIntoView(), 60); }}><Ico name="gear" size={14} /></button>
          </div>
          {!all.length && <p className="mut small">When an agent needs you, finishes or stops, it shows here.</p>}
          {all.length > 0 && (
            <ul>
              {all.map((n) => (
                <li key={n.id}>
                  <button className={`note ${TONE[n.kind]} ${was.includes(n.id) || !n.read ? 'new' : ''}`} onClick={() => { show(false); go(n); }}>
                    <i className="dot" aria-hidden="true" />
                    <span><b>{n.title}</b><em>{n.body}</em>{!same(n.run.root, root) && <small>{n.run.root.split(/[\\/]/).filter(Boolean).pop()}</small>}</span>
                    <time dateTime={new Date(n.at).toISOString()}>{ago(Date.now() - n.at)}</time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
