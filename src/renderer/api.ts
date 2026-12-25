import { useEffect, useRef, useState } from 'react';
import type { CvEvent } from '../shared/events.js';
import type { Notice } from '../shared/notice.js';

export interface CvBridge {
  baseUrl: string;
  token: string;
  pluginPath?: string;
  serverMode?: 'local' | 'remote';
  serverNote?: string;
  getServer?: () => Promise<{ mode: 'local' | 'remote'; url: string; hasToken: boolean; fingerprint?: string; configPath: string }>;
  setServer?: (choice: { mode: 'local' | 'remote'; url?: string; token?: string; fingerprint?: string }) => Promise<{ ok: boolean; error?: string }>;
  pickFolder?: () => Promise<string | null>;
  openFile?: (root: string, rel: string) => Promise<boolean>;
  /** Shows a notification of the system. The desktop app has one; VS Code shows its own. */
  notify?: (n: Pick<Notice, 'id' | 'kind' | 'title' | 'body'> & { sound: boolean; urgent: boolean }) => void;
  /** A click on one of those. Returns how to stop listening. */
  onNotice?: (on: (id: string) => void) => () => void;
  /** How many agents wait for the person, for the icon in the dock or the taskbar. */
  badge?: (n: number) => void;
  /** Tells the desktop app which theme its own parts use. */
  theme?: (t: 'system' | 'light' | 'dark') => void;
  /** Set when the window lives inside another program. VS Code's extension talks to the server for the page, so the
   * token never enters the page and it also works when the project is on another computer. */
  host?: 'vscode';
  root?: string;
  /** Opens the server's settings page in the browser, when the window cannot do that itself. */
  openServerPage?: (admin?: boolean) => void;
  request?: (path: string, body?: unknown) => Promise<{ status: number; data: unknown }>;
  stream?: (on: { state: (open: boolean) => void; message: (data: string) => void; output: (data: string) => void }) => () => void;
}

declare global {
  interface Window {
    cv?: CvBridge;
  }
}

/** Inside VS Code or Cursor: the editor has the files, the terminal and source control, so only Codeville's own parts show. */
export const inEditor = (): boolean => bridge().host === 'vscode';

/** Inside the Windows app the bridge comes from the preload script. In a browser (development) it comes from the page address. */
export function bridge(): CvBridge {
  if (window.cv && (window.cv.baseUrl || window.cv.request)) return window.cv;
  const hash = new URLSearchParams(window.location.hash.slice(1));
  return { baseUrl: hash.get('base') ?? 'http://127.0.0.1:4317', token: hash.get('token') ?? '' };
}

/** Which of Codeville's windows this is. */
const appKind = (): string => (bridge().host === 'vscode' ? 'vscode' : window.cv?.getServer ? 'desktop' : 'browser');
let made = '';
/** A number this window made up. On a server that several people share, the admin can tell them apart by it. */
function person(): string {
  if (made) return made;
  try {
    made = localStorage.getItem('cv.person') ?? '';
    if (!made) localStorage.setItem('cv.person', (made = crypto.randomUUID()));
  } catch {
    made ||= crypto.randomUUID();
  }
  return made;
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const b = bridge();
  let status: number;
  let data: T & { error?: string };
  if (b.request) {
    const r = await b.request(path, body);
    status = r.status;
    data = (r.data ?? {}) as T & { error?: string };
  } else {
    const res = await fetch(b.baseUrl + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', 'x-cv-token': b.token, 'x-cv-app': appKind(), 'x-cv-person': person() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    status = res.status;
    data = (await res.json().catch(() => ({}))) as T & { error?: string };
  }
  if (status < 200 || status > 299) {
    const err = new Error(data.error ?? `The app answered with ${status}`) as Error & { problem?: unknown };
    err.problem = (data as { problem?: unknown }).problem;
    throw err;
  }
  return data;
}

/** What a real terminal printed, or that it ended. */
export interface TermPart {
  term: string;
  n: number;
  data: string;
  ended?: boolean;
  code?: number | null;
}
const termSubs = new Set<(p: TermPart) => void>();
export function onTerm(f: (p: TermPart) => void): () => void {
  termSubs.add(f);
  return () => void termSubs.delete(f);
}

export interface OutputLine {
  runId: string;
  line: string;
  /** out and err are whole lines. delta is a piece of an answer as it is written; tool is one thing an agent did. */
  stream: 'out' | 'err' | 'delta' | 'tool';
}

/** One piece of an answer that is being written: words, something the agent did, or an error it printed. */
export interface LivePart {
  kind: 'text' | 'tool' | 'err';
  text: string;
}

/** Follows the live event stream and the terminal output. Reconnects by itself. */
export function useEventStream(onEvent: (e: CvEvent) => void): { events: CvEvent[]; output: OutputLine[]; live: Record<string, LivePart[]>; connected: boolean } {
  const [events, setEvents] = useState<CvEvent[]>([]);
  const [output, setOutput] = useState<OutputLine[]>([]);
  // What each run has said so far, for the chat. Words arrive many times a second, so the screen follows in small steps.
  const [live, setLive] = useState<Record<string, LivePart[]>>({});
  const runs = useRef(new Map<string, { parts: LivePart[]; streamed: boolean }>());
  const paint = useRef(0);
  const [connected, setConnected] = useState(false);
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    const b = bridge();
    const onMessage = (data: string): void => {
      try {
        const e = JSON.parse(data) as CvEvent;
        setEvents((prev) => [...prev.slice(-499), e]);
        handler.current(e);
      } catch {
        // Ignore a broken message and keep listening.
      }
    };
    const onOutput = (data: string): void => {
      try {
        const o = JSON.parse(data) as OutputLine;
        let run = runs.current.get(o.runId);
        if (!run) {
          run = { parts: [], streamed: false };
          runs.current.set(o.runId, run);
          if (runs.current.size > 6) runs.current.delete(runs.current.keys().next().value as string);
        }
        const say = (text: string): void => {
          const end = run!.parts[run!.parts.length - 1];
          if (end?.kind === 'text') end.text += text;
          else run!.parts.push({ kind: 'text', text });
        };
        if (o.stream === 'delta') {
          run.streamed = true;
          say(o.line);
        } else if (o.stream === 'tool') run.parts.push({ kind: 'tool', text: o.line });
        else if (o.stream === 'err') run.parts.push({ kind: 'err', text: o.line });
        else if (!run.streamed) say(`${o.line}\n`); // an engine that prints whole lines
        if (run.parts.length > 400) run.parts.splice(0, run.parts.length - 400);
        if (!paint.current) {
          paint.current = window.setTimeout(() => {
            paint.current = 0;
            setLive(Object.fromEntries([...runs.current].map(([id, r]) => [id, r.parts.map((p) => ({ ...p }))])));
          }, 50);
        }
        if (o.stream !== 'delta') setOutput((prev) => [...prev.slice(-299), o]);
      } catch {
        // Ignore.
      }
    };
    if (b.stream) return b.stream({ state: setConnected, message: onMessage, output: onOutput });
    const es = new EventSource(`${b.baseUrl}/stream?terms=1&token=${encodeURIComponent(b.token)}&app=${appKind()}&person=${person()}`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (m: MessageEvent<string>) => onMessage(m.data);
    es.addEventListener('output', (m) => onOutput((m as MessageEvent<string>).data));
    es.addEventListener('term', (m) => {
      const p = JSON.parse((m as MessageEvent<string>).data) as TermPart;
      termSubs.forEach((f) => f(p));
    });
    return () => es.close();
  }, []);

  return { events, output, live, connected };
}
