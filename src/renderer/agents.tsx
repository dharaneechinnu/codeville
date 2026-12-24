/** What every agent is doing now, how the last ones ended, and when to tell the person. */
import { useEffect, useRef, useState } from 'react';
import { Noticer } from '../shared/notice.js';
import type { AgentRun, NotifySettings } from '../shared/types.js';
import { api, bridge } from './api.js';
import { Ico } from './icons.js';
import { useCv } from './state.js';

export function openAgents(): void {
  window.dispatchEvent(new CustomEvent('cv:open-agents'));
}

const same = (a: string, b: string): boolean => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();
const folder = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

export function lasted(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

/** Tells the person about the moments they asked for, when they are not looking at this window. */
export function Notifier(): null {
  const { events, activity } = useCv();
  const opened = useRef(Date.now());
  const seen = useRef(new Set<string>());
  const noticer = useRef(new Noticer());
  const wants = activity?.notify;
  useEffect(() => {
    if (!wants || bridge().host === 'vscode') return; // VS Code's extension shows its own, also when this page is closed
    for (const e of events) {
      if (e.type !== 'agent.run' || seen.current.has(e.id)) continue;
      seen.current.add(e.id);
      const n = noticer.current.next(e.run, wants);
      if (!n || e.ts < opened.current || (!wants.always && document.hasFocus())) continue;
      const b = bridge();
      if (b.notify) b.notify({ kind: n.kind, title: n.title, body: n.body, sound: wants.sound });
      else if ('Notification' in window && Notification.permission === 'granted') new Notification(n.title, { body: n.body, silent: !wants.sound });
    }
    if (seen.current.size > 2000) seen.current = new Set([...seen.current].slice(-1000));
  }, [events, wants]);
  return null;
}

const STATE: Record<AgentRun['state'], string> = { working: 'Working', waiting: 'Needs you', done: 'Done', failed: 'Failed', stopped: 'Stopped' };
const TONE: Record<AgentRun['state'], string> = { working: '', waiting: 'warn', done: 'ok', failed: 'bad', stopped: '' };
const nameOf = (r: AgentRun): string => (r.kind === 'team' ? `Team${r.who ? ` · ${r.who}` : ''}` : r.kind === 'chat' ? r.engine : r.kind === 'skills' ? 'Skills writer' : 'Agent writer');

function RunCard({ r, now, onBack }: { r: AgentRun; now: number; onBack: () => void }): JSX.Element {
  const { output, root, openProject } = useCv();
  const [stopping, setStopping] = useState(false);
  const lines = output.filter((o) => o.runId === r.outputId && o.line.trim()).slice(-5).map((o) => o.line);
  const stop = async (): Promise<void> => {
    setStopping(true);
    await api(r.kind === 'team' ? '/api/team/stop' : '/api/stop', { runId: r.id }).catch(() => setStopping(false));
  };
  return (
    <section className={`agentrun is-${r.state}`} aria-label={r.title}>
      <div className="runtop">
        <i className="dot" aria-hidden="true" />
        <span>{nameOf(r)}</span>
        <span className="sp" />
        <span className={`chip ${TONE[r.state]}`}>{STATE[r.state]}</span>
      </div>
      <h3>{r.title}</h3>
      {r.state === 'waiting' ? <p className="runnow">{r.need}</p> : <p className="runnow">{lines.length ? lines.join('\n') : r.now || 'Starting…'}</p>}
      <div className="runfacts">
        <span><b>{lasted(now - r.started)}</b></span>
        <span><b>{r.actions}</b> {r.actions === 1 ? 'action' : 'actions'}</span>
        <span><b>{r.files.length}</b> {r.files.length === 1 ? 'file' : 'files'} changed</span>
        {r.kind === 'team' && <span>on {r.engine}</span>}
        {!same(r.root, root) && <span>in <b>{folder(r.root)}</b></span>}
      </div>
      <div className="aiprovacts">
        <button className={r.state === 'waiting' ? 'big' : 'btn sm'} onClick={() => { onBack(); if (!same(r.root, root)) void openProject(r.root); }}>{r.state === 'waiting' ? 'Answer it' : 'Show in the Chat'}</button>
        {(r.kind === 'chat' || r.kind === 'team') && <button className="btn sm ib" disabled={stopping} onClick={() => void stop()}><Ico name="stop" size={12} /> {stopping ? 'Stopping…' : 'Stop'}</button>}
      </div>
    </section>
  );
}

const WHEN: { id: keyof NotifySettings; name: string; about: string }[] = [
  { id: 'needs', name: 'It needs you', about: 'It waits for an answer, or wants to run a command.' },
  { id: 'done', name: 'It finished', about: '' },
  { id: 'failed', name: 'It stopped with a problem', about: '' },
  { id: 'always', name: 'Also while I look at Codeville', about: 'Off: only when another window is in front.' },
  { id: 'sound', name: 'With a sound', about: '' },
];

/** The list of agents: what works now, what ended, and the notification settings. */
export function AgentsPage({ onBack }: { onBack: () => void }): JSX.Element {
  const { activity, reloadActivity } = useCv();
  const [now, setNow] = useState(Date.now());
  const [err, setErr] = useState('');
  const running = activity?.running ?? [];
  const some = running.length > 0;
  useEffect(() => {
    if (!some) return undefined;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [some]);
  const inBrowser = !bridge().notify && !bridge().host;
  const set = async (id: keyof NotifySettings, on: boolean): Promise<void> => {
    try {
      if (on && inBrowser && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
      await api('/api/notify', { [id]: on });
      setErr('');
      await reloadActivity();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save that');
    }
  };
  return (
    <div className="page" role="region" aria-label="Agents">
      <header className="pagehead">
        <button className="btn ib" onClick={onBack} title="Back to the project (Esc)" aria-label="Back to the project"><Ico name="back" size={15} /></button>
        <h1>Agents</h1>
        <span className={`chip ${some ? 'ok' : ''}`}>{some ? `${running.length} at work` : 'Nobody is working'}</span>
      </header>
      <div className="pagebody">
        <h2>Now</h2>
        {!some && <p className="mut">Send a message in the Chat, and the agent that takes it shows up here.</p>}
        <div className="runlist">{running.map((r) => <RunCard key={r.id} r={r} now={now} onBack={onBack} />)}</div>
        {!!activity?.recent.length && (
          <>
            <h2>Before</h2>
            <ul className="pastruns">
              {activity.recent.map((r) => (
                <li key={r.id}>
                  <span className={`chip ${r.asks ? 'warn' : TONE[r.state]}`}>{r.asks ? 'Needs your OK' : STATE[r.state]}</span>
                  <span className="t" title={r.title}><b>{r.kind === 'team' ? 'Team' : nameOf(r)}</b> {r.title}</span>
                  <time>{lasted((r.ended ?? r.started) - r.started)}</time>
                  {(r.detail || r.files.length > 0) && <span className="d">{[r.detail, r.files.length ? `Changed ${r.files.slice(0, 4).join(', ')}${r.files.length > 4 ? ` and ${r.files.length - 4} more` : ''}` : ''].filter(Boolean).join('. ')}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
        <h2>Tell me when</h2>
        {activity && WHEN.map((w) => (
          <label key={w.id} className="teamopt">
            <input id={`notify-${w.id}`} type="checkbox" checked={activity.notify[w.id]} onChange={(e) => void set(w.id, e.target.checked)} />
            <span><b>{w.name}</b>{w.about && ` ${w.about}`}</span>
          </label>
        ))}
        {err && <p className="small badmsg" role="alert">{err}</p>}
      </div>
    </div>
  );
}
