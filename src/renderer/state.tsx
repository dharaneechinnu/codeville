import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Activity, Analysis, Features, Me } from '../shared/types.js';
import type { CvEvent, Problem } from '../shared/events.js';
import { api, bridge, useEventStream, type LivePart, type OutputLine } from './api.js';
import type { Town } from './town.js';
import { modeOf, useWay, type Mode } from './mode.js';
import { work } from './work.js';

export interface ChangedFile {
  path: string;
  status: 'A' | 'M' | 'D';
  staged: boolean;
  unstaged: boolean;
  add: number;
  del: number;
}

export interface GitChanges {
  branch: string;
  ahead: number;
  hasUpstream: boolean;
  files: ChangedFile[];
}

export interface Note {
  kind: 'ok' | 'err' | 'info';
  /** Where it belongs: Source control shows its own notes, the Chat shows the others. */
  from?: 'git';
  title: string;
  broke?: string;
  next?: string;
  action?: { label: string; run: () => void };
}

interface Ctx {
  root: string;
  analysis: Analysis | null;
  events: CvEvent[];
  output: OutputLine[];
  connected: boolean;
  /** What the admin has switched on. Everything is off until the server says otherwise. */
  features: Features;
  /** Who the server thinks is in front of the window, and whether the admin has paused it. */
  me: Me | null;
  setMe: (m: Me) => void;
  /** Whether the admin leaves a part on. */
  may: (part: string) => boolean;
  mode: Mode;
  busy: boolean;
  error: string;
  git: GitChanges | null;
  gitError: Problem | null;
  note: Note | null;
  setNote: (n: Note | null) => void;
  selected: string | null;
  select: (path: string | null) => void;
  editorFile: string | null;
  /** Opens a file in a tab; with { ai: true } the AI prompt is open too. { dock: true } shows it fixed to the right of
   * the town instead, for hand control; while that is so, other files open there too. */
  openEditor: (path: string, opts?: { ai?: boolean; dock?: boolean }) => void;
  /** A file is shown fixed to the right of the town (hand control). */
  editorDocked: boolean;
  setEditorDocked: (v: boolean) => void;
  /** Goes up each time the editor is opened for an AI edit. */
  editorAsk: number;
  editorOpen: boolean;
  setEditorOpen: (v: boolean) => void;
  townRef: React.MutableRefObject<Town | null>;
  openProject: (path: string) => Promise<void>;
  chooseFolder: () => Promise<void>;
  recent: string[];
  refreshGit: () => Promise<void>;
  gitAct: (path: string, body: Record<string, unknown>) => Promise<boolean>;
  run: (command: string, cwd?: string) => Promise<void>;
  /** Sends a prompt to an AI engine. Claude Code continues the project's conversation unless `fresh` starts a new one or `sessionId` names another. */
  sendPrompt: (prompt: string, model: string, opts?: { fresh?: boolean; sessionId?: string; engine?: string; allowDenied?: boolean; attach?: string[]; plan?: boolean }) => Promise<boolean>;
  /** What the agent has said and done in the prompt that is running, or that ran last. */
  agentParts: LivePart[];
  agentRunning: boolean;
  /** When the last prompt was sent. */
  agentSince: number;
  /** A prompt that was sent and has not come back from the agent yet. The chat shows it at once. */
  /** `after` is the time of the last event before it was sent, on the server's clock: what is newer belongs to it. */
  pending: { text: string; at: number; after: number } | null;
  /** Forgets the waiting prompt, when the chat moves to another conversation. */
  clearPending: () => void;
  /** Asks the connected agent to read the code and write the project map; the town rebuilds when it has. */
  askMap: () => Promise<void>;
  /** Forgets the agent's map and goes back to what the file names say. */
  clearMap: () => Promise<void>;
  /** Every agent that works or waits now, the last ones that ended, and when to notify. */
  activity: Activity | null;
  reloadActivity: () => Promise<void>;
  /** The agent is reading the code for the map right now. */
  mapping: boolean;
  stopAgent: () => Promise<void>;
}

const CvContext = createContext<Ctx | null>(null);

export function useCv(): Ctx {
  const c = useContext(CvContext);
  if (!c) throw new Error('useCv must be used inside CvProvider');
  return c;
}

const LAST = 'cv.app.lastRoot';
const RECENT = 'cv.app.recent';

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function problemOf(err: unknown): Problem | null {
  const p = (err as { problem?: Problem } | null)?.problem;
  return p ?? null;
}

export function CvProvider({ children }: { children: ReactNode }): JSX.Element {
  const townRef = useRef<Town | null>(null);
  const [root, setRoot] = useState(() => (bridge().host ? (bridge().root ?? '') : (localStorage.getItem(LAST) ?? '')));
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [git, setGit] = useState<GitChanges | null>(null);
  const [gitError, setGitError] = useState<Problem | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editorFile, setEditorFile] = useState<string | null>(null);
  const [editorAsk, setEditorAsk] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorDocked, setEditorDocked] = useState(false);
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [agentRun, setAgentRun] = useState<string | null>(null);
  const [agentSince, setAgentSince] = useState(0);
  const [pending, setPending] = useState<{ text: string; at: number; after: number } | null>(null);
  const [sending, setSending] = useState(false);
  const clearPending = useCallback(() => setPending(null), []);

  const { events, output, live, connected } = useEventStream(useCallback((e: CvEvent) => townRef.current?.handleEvent(e), []));

  const [me, setMe] = useState<Me | null>(null);
  const features = useMemo<Features>(() => me?.features ?? { visualizer: false, testVisualizer: false }, [me]);
  const may = useCallback((part: string) => features[part] !== false, [features]);
  useEffect(() => {
    // Asked again after a reconnect: a change made while the window was cut off would be missed otherwise.
    if (connected) void api<Me>('/api/features').then((r) => setMe(r)).catch(() => undefined);
  }, [connected]);
  const lastFeatures = useMemo(() => [...events].reverse().find((e) => e.type === 'features')?.id ?? '', [events]);
  useEffect(() => {
    if (lastFeatures) void api<Me>('/api/features').then((r) => setMe(r)).catch(() => undefined);
  }, [lastFeatures]);
  // While it is paused the live stream is cut off too, so ask now and then whether it goes on.
  const paused = me?.open === false;
  useEffect(() => {
    if (!paused) return undefined;
    const t = window.setInterval(() => void api<Me>('/api/features').then(setMe).catch(() => undefined), 5000);
    return () => window.clearInterval(t);
  }, [paused]);
  const chosen = useWay();
  const mode = modeOf(chosen, features);
  const greeted = useRef(false);
  useEffect(() => {
    if (!me || greeted.current) return;
    greeted.current = true;
    void api('/api/me', { mode: chosen.mode || 'developer', platform: navigator.platform }).catch(() => undefined);
  }, [me, chosen.mode]);

  const [activity, setActivity] = useState<Activity | null>(null);
  const reloadActivity = useCallback(async () => {
    try {
      setActivity(await api<Activity>('/api/activity'));
    } catch {
      // Asked again at the next change.
    }
  }, []);
  const lastRun = useMemo(() => [...events].reverse().find((e) => e.type === 'agent.run')?.id ?? '', [events]);
  useEffect(() => {
    if (connected) void reloadActivity();
  }, [connected, lastRun, reloadActivity]);
  // What an agent does inside a run is not announced, so ask while one works.
  const someoneWorks = !!activity?.running.length;
  useEffect(() => {
    if (!someoneWorks) return undefined;
    const t = window.setInterval(() => void reloadActivity(), 1000);
    return () => window.clearInterval(t);
  }, [someoneWorks, reloadActivity]);

  const openProject = useCallback(async (path: string) => {
    setError('');
    setBusy(true);
    try {
      const a = await api<Analysis>('/api/analyze', { path });
      setAnalysis(a);
      setRoot(a.root);
      setSelected(null);
      setEditorFile(null);
      if (bridge().host) return; // the editor decides which folder is open
      localStorage.setItem(LAST, a.root);
      const next = [a.root, ...readRecent().filter((r) => r !== a.root)].slice(0, 6);
      localStorage.setItem(RECENT, JSON.stringify(next));
      setRecent(next);
      townRef.current?.setProject(a);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open that folder');
    } finally {
      setBusy(false);
    }
  }, []);

  const chooseFolder = useCallback(async () => {
    const picked = await bridge().pickFolder?.();
    if (picked) await openProject(picked);
  }, [openProject]);

  useEffect(() => {
    if (root) void openProject(root);
    // Open the last project once, when the window starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshGit = useCallback(async () => {
    if (!root) return;
    try {
      setGit(await api<GitChanges>('/api/git/changes', { path: root }));
      setGitError(null);
    } catch (err) {
      setGit(null);
      setGitError(problemOf(err) ?? { what: 'Git is not available', why: [err instanceof Error ? err.message : ''], next: 'Open a project that uses git.' });
    }
  }, [root]);

  // Keep the changes list fresh: when something happens, and now and then.
  const last = events[events.length - 1];
  useEffect(() => {
    if (!last) return;
    if (last.type === 'file.change' || last.type === 'checkpoint.back' || last.type === 'git.commit' || last.type === 'git.push' || last.type === 'run.end' || last.type === 'turn.end' || last.type === 'agent.run') {
      const t = window.setTimeout(() => void refreshGit(), 600);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [last, refreshGit]);
  useEffect(() => {
    void refreshGit();
    const t = window.setInterval(() => void refreshGit(), 6000);
    const now = (): void => void refreshGit();
    window.addEventListener('cv:team-changed', now); // an agent of the project is a file
    return () => {
      window.clearInterval(t);
      window.removeEventListener('cv:team-changed', now);
    };
  }, [refreshGit]);

  const gitAct = useCallback(
    async (path: string, body: Record<string, unknown>): Promise<boolean> => {
      try {
        const res = await api<unknown>(path, { path: root, ...body });
        if (path === '/api/git/commit') {
          const r = res as { files: number; branch: string };
          setNote({ kind: 'ok', from: 'git', title: `Committed ${r.files} ${r.files === 1 ? 'file' : 'files'} on ${r.branch}`, next: 'Push to origin.' });
        } else if (path === '/api/git/push') {
          const r = res as { branch: string };
          setNote({ kind: 'ok', from: 'git', title: `Pushed to origin/${r.branch}`, next: 'Open a pull request on your git host.' });
        }
        await refreshGit();
        return true;
      } catch (err) {
        const p = problemOf(err);
        const setUp = p?.what === 'This branch is not on the server yet';
        setNote({
          kind: 'err',
          from: 'git',
          title: p?.what ?? 'That did not work',
          broke: p?.why.join('. ') ?? (err instanceof Error ? err.message : ''),
          next: p?.next,
          action: setUp ? { label: 'Push and set upstream', run: () => void gitAct('/api/git/push', { setUpstream: true }) } : undefined,
        });
        return false;
      }
    },
    [root, refreshGit],
  );

  const run = useCallback(
    async (command: string, cwd = '') => {
      if (!root || !command.trim()) return;
      if (!bridge().host) work.put({ panel: 'runs' });
      try {
        // The command runs in its own folder (for example backend), and messages stay relative to the project folder.
        await api('/api/run', { command, cwd: cwd ? `${root.replace(/[\\/]+$/, '')}/${cwd}` : root, root });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not run that command');
      }
    },
    [root],
  );

  const latest = useRef(0);
  latest.current = events[events.length - 1]?.ts ?? 0;
  const sendPrompt = useCallback(
    async (prompt: string, model: string, opts?: { fresh?: boolean; sessionId?: string; engine?: string; allowDenied?: boolean; attach?: string[]; plan?: boolean }): Promise<boolean> => {
      if (!root) return false;
      try {
        const sentAt = Date.now() - 500;
        setPending({ text: prompt, at: sentAt, after: latest.current });
        // From this moment it is working: starting the agent takes a few seconds, and the chat says so.
        setAgentRun(null);
        setSending(true);
        const r = await api<{ runId: string }>('/api/agent/send', { path: root, prompt, model, fresh: opts?.fresh ?? false, sessionId: opts?.sessionId ?? '', engine: opts?.engine ?? 'claude', allowDenied: opts?.allowDenied ?? false, attach: opts?.attach ?? [], plan: opts?.plan ?? false });
        setAgentSince(sentAt);
        setAgentRun(r.runId);
        return true;
      } catch (err) {
        setPending(null);
        const p = problemOf(err);
        setNote({ kind: 'err', title: p?.what ?? 'Could not send that', broke: p?.why.join('. '), next: p?.next ?? (err instanceof Error ? err.message : undefined) });
        return false;
      } finally {
        setSending(false);
      }
    },
    [root],
  );

  const [mapping, setMapping] = useState(false);
  const askMap = useCallback(async () => {
    if (!root) return;
    try {
      const { prompt } = await api<{ prompt: string }>('/api/map/prompt', { path: root });
      if (await sendPrompt(prompt, '')) setMapping(true);
    } catch (err) {
      setNote({ kind: 'err', title: 'Could not ask Claude', broke: err instanceof Error ? err.message : '', next: 'Check that Claude Code is connected in Extensions.' });
    }
  }, [root, sendPrompt]);
  const clearMap = useCallback(async () => {
    if (!root) return;
    await api('/api/map/clear', { path: root }).catch(() => undefined);
    await openProject(root);
  }, [root, openProject]);

  // The town follows the map: rebuild when the agent finishes reading, or whenever the map file is written.
  useEffect(() => {
    if (!last || !root) return;
    const wrote = last.type === 'file.change' && last.path.replace(/\\/g, '/').endsWith('.codeville/map.json');
    const finished = mapping && last.type === 'turn.end';
    if (!wrote && !finished) return;
    if (finished) setMapping(false);
    const t = window.setTimeout(() => void openProject(root), 400);
    return () => window.clearTimeout(t);
    // Runs once per new event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last]);

  const stopAgent = useCallback(async () => {
    if (agentRun) await api('/api/stop', { runId: agentRun }).catch(() => undefined);
  }, [agentRun]);

  const agentParts = useMemo(() => (agentRun ? (live[agentRun] ?? []) : []), [live, agentRun]);
  const agentRunning = useMemo(() => {
    if (sending) return true;
    if (!agentRun) return false;
    // The run says itself that it is over. Times do not decide it: the turn before can have ended a moment ago.
    return !events.some((e) => e.type === 'agent.run' && e.run.id === agentRun && ['done', 'failed', 'stopped'].includes(e.run.state));
  }, [events, agentRun, sending]);

  const select = useCallback((path: string | null) => {
    setSelected(path);
    townRef.current?.select(path);
  }, []);

  const openEditor = useCallback((path: string, opts?: { ai?: boolean; dock?: boolean }) => {
    const b = bridge();
    if (b.host && b.openFile) {
      void b.openFile(root, path);
      return;
    }
    if (opts?.dock || (editorDocked && editorOpen)) {
      setEditorFile(path);
      setEditorOpen(true);
      setEditorDocked(true);
      if (opts?.ai) setEditorAsk((n) => n + 1);
      return;
    }
    work.open(path);
    if (opts?.ai) work.put({ ask: { path, lines: null, n: Date.now() } });
  }, [root, editorDocked, editorOpen]);

  const value: Ctx = {
    root, analysis, events, output, connected, features, me, setMe, may, mode, busy, error, git, gitError, note, setNote, selected, select, editorFile, openEditor, editorAsk, editorDocked, setEditorDocked,
    editorOpen, setEditorOpen, townRef, openProject, chooseFolder, recent, refreshGit, gitAct, run,
    sendPrompt, agentParts, agentRunning, agentSince, pending, clearPending, stopAgent, askMap, clearMap, mapping, activity, reloadActivity,
  };
  return <CvContext.Provider value={value}>{children}</CvContext.Provider>;
}
