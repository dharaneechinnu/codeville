/** What every agent is doing now, how the last ones ended, and when to tell the person. */
import { useEffect, useState } from 'react';
import type { AgentRun, NotifyLevel, NotifySettings } from '../shared/types.js';
import { api, bridge } from './api.js';
import { Ico } from './icons.js';
import { showOnDesktop } from './notices.js';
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

const STATE: Record<AgentRun['state'], string> = { working: 'Working', waiting: 'Needs you', done: 'Done', failed: 'Failed', stopped: 'Stopped' };
const TONE: Record<AgentRun['state'], string> = { working: '', waiting: 'warn', done: 'ok', failed: 'bad', stopped: '' };
const nameOf = (r: AgentRun): string => (r.kind === 'team' ? `Team${r.who ? ` · ${r.who}` : ''}` : r.kind === 'chat' ? r.engine : ({ skills: 'Skill helper', agents: 'Agent helper', handoff: 'Handoff', explain: 'How it works', setup: 'Set up' } as Record<string, string>)[r.kind] ?? 'Codeville');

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

type Moment = 'needs' | 'failed' | 'done' | 'update';
const WHEN: { id: Moment; name: string; about: string }[] = [
  { id: 'needs', name: 'It needs you', about: 'It waits for an answer, or wants to run a command' },
  { id: 'failed', name: 'It stopped with a problem', about: '' },
  { id: 'done', name: 'It finished', about: '' },
  { id: 'update', name: 'The team hands the work on', about: 'The next agent starts, or the checks run' },
];
const LEVEL: { id: NotifyLevel; name: string }[] = [
  { id: 'off', name: 'Do not tell me' },
  { id: 'app', name: 'In the app' },
  { id: 'desktop', name: 'In the app and on the desktop' },
  { id: 'priority', name: 'Priority: stays on the desktop' },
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
  const [shown, setShown] = useState('');
  const set = async (id: keyof NotifySettings, on: boolean | NotifyLevel): Promise<void> => {
    try {
      if ((on === true || on === 'desktop' || on === 'priority') && inBrowser && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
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
        <h2 id="tell-me">Tell me when</h2>
        {activity && (
          <div className="tellme">
            {WHEN.map((w) => (
              <label key={w.id}>
                <span><b>{w.name}</b>{w.about && <small>{w.about}</small>}</span>
                <select id={`notify-${w.id}`} value={activity.notify[w.id]} onChange={(e) => void set(w.id, e.target.value as NotifyLevel)}>
                  {LEVEL.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
        {activity && (
          <>
            <label className="teamopt">
              <input id="notify-always" type="checkbox" checked={activity.notify.always} onChange={(e) => void set('always', e.target.checked)} />
              <span><b>On the desktop also while I look at Codeville.</b> Off: only when another window is in front.</span>
            </label>
            <label className="teamopt">
              <input id="notify-sound" type="checkbox" checked={activity.notify.sound} onChange={(e) => void set('sound', e.target.checked)} />
              <span><b>With a sound</b></span>
            </label>
          </>
        )}
        {activity && !bridge().host && (
          <p className="aiprovacts">
            <button
              className="btn sm ib"
              onClick={() => void (async () => {
                if (inBrowser && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
                const can = !inBrowser || ('Notification' in window && Notification.permission === 'granted');
                if (can) showOnDesktop({ id: `test${Date.now()}`, kind: 'done', level: 'priority', title: 'This is a priority notification', body: 'An agent that needs you looks like this.' }, activity.notify.sound, () => undefined);
                setShown(can ? 'Sent. If you do not see it, allow notifications for Codeville in the settings of your computer.' : 'This browser does not allow notifications. Allow them for this page first.');
              })()}
            >
              <Ico name="bell" size={13} /> Show me one
            </button>
            {shown && <span className="mut small" role="status">{shown}</span>}
          </p>
        )}
        {err && <p className="small badmsg" role="alert">{err}</p>}
      </div>
    </div>
  );
}
