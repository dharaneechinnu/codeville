/** Parts of the status bar, and toasts when something happens. */
import { useEffect, useRef, useState } from 'react';
import type { CvEvent } from '../shared/events.js';
import { Ico, type IconName } from './icons.js';
import { useCv } from './state.js';
import { openAgents } from './agents.js';
import { useGoTo, type Kept } from './notices.js';

export function Res({ icon, value, tip, tone = '', onClick }: { icon?: IconName; value: React.ReactNode; tip: string; tone?: string; onClick?: () => void }): JSX.Element {
  const body = (
    <>
      {icon && <Ico name={icon} size={13} />}
      <b>{value}</b>
    </>
  );
  return onClick ? (
    <button className={`res ${tone}`} title={tip} aria-label={tip} onClick={onClick}>{body}</button>
  ) : (
    <span className={`res ${tone}`} title={tip} aria-label={tip} role="img">{body}</span>
  );
}

/** How many agents work, or that one waits for the person. Opens the list of agents. */
export function AgentsRes(): JSX.Element {
  const running = useCv().activity?.running ?? [];
  const waits = running.filter((r) => r.state === 'waiting').length;
  const n = running.length;
  return waits ? (
    <Res icon="bot" value="Needs you" tip="An agent is waiting for you. Show the agents" tone="bad" onClick={openAgents} />
  ) : (
    <Res icon="bot" value={n ? `${n} working` : 'No agent working'} tip={n ? `${n} at work. Show the agents` : 'No agent is working. Show the agents'} tone={n ? 'busy' : ''} onClick={openAgents} />
  );
}

interface Toast {
  id: string;
  tone: 'bad' | 'go' | 'info';
  icon: IconName;
  title: string;
  sub?: string;
  /** News of an agent: it opens what it is about. One that waits for an answer stays until it has it. */
  notice?: Kept;
}

function toastOf(e: CvEvent): Toast | null {
  switch (e.type) {
    case 'step.fail':
      return { id: e.id, tone: 'bad', icon: 'flask', title: `${e.name} failed`, sub: e.problem.what };
    case 'run.end': {
      if (e.kind === 'command') return null;
      const what = e.kind === 'test' ? 'Tests' : e.kind.charAt(0).toUpperCase() + e.kind.slice(1);
      return e.status === 'pass'
        ? { id: e.id, tone: 'go', icon: 'check', title: `${what} passed`, sub: e.passed ? `${e.passed} passed` : undefined }
        : { id: e.id, tone: 'bad', icon: 'close', title: `${what} failed`, sub: e.problem?.what ?? `${e.failed} failed` };
    }
    case 'git.push':
      return { id: e.id, tone: 'info', icon: 'push', title: `Pushed ${e.commits} commit${e.commits === 1 ? '' : 's'}`, sub: e.branch };
    case 'turn.end':
      return e.failed ? { id: e.id, tone: 'bad', icon: 'bot', title: 'The agent stopped with an error' } : { id: e.id, tone: 'go', icon: 'bot', title: 'The agent finished' };
    default:
      return null;
  }
}

/** The conversation is on the screen and says it already, or the turn came from the Chat and its run tells how it ended. */
const toldElsewhere = (e: CvEvent, all: CvEvent[]): boolean =>
  e.type === 'turn.end' && (!!document.querySelector<HTMLElement>('.chat')?.offsetParent
    || all.some((x) => x.type === 'agent.run' && x.run.kind === 'chat' && x.run.started <= e.ts && (x.run.ended ?? e.ts) >= e.ts - 5000));

/** Toasts for what just happened. Only events that arrive after the window opened make one. */
export function Toasts(): JSX.Element {
  const { events } = useCv();
  const [list, setList] = useState<Toast[]>([]);
  // Events from before the window opened (the server replays its history) make no toast.
  const opened = useRef(Date.now() - 2000);
  // Every event id already looked at. When the stream reconnects the server replays its history, and those copies
  // must not toast a second time.
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const fresh = events.filter((e) => !seen.current.has(e.id));
    if (!fresh.length) return;
    for (const e of fresh) seen.current.add(e.id);
    if (seen.current.size > 2000) seen.current = new Set([...seen.current].slice(-1000));
    const made = fresh.filter((e) => e.ts >= opened.current && !toldElsewhere(e, events)).map(toastOf).filter((t): t is Toast => !!t);
    if (!made.length) return;
    setList((l) => [...l.filter((x) => !made.some((m) => m.id === x.id)), ...made].slice(-3));
    for (const t of made) window.setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), t.tone === 'bad' ? 9000 : 5000);
  }, [events]);
  const go = useGoTo();
  useEffect(() => {
    const on = (e: Event): void => {
      const n = (e as CustomEvent<Kept>).detail;
      const t: Toast = { id: n.id, tone: n.kind === 'done' ? 'go' : n.kind === 'failed' ? 'bad' : 'info', icon: 'bot', title: n.title, sub: n.body, notice: n };
      setList((l) => [...l.filter((x) => x.id !== t.id && !(x.notice?.run.id === n.run.id && x.notice.kind === 'update')), t].slice(-3));
      if (n.kind !== 'needs' && n.level !== 'priority') window.setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), n.kind === 'failed' ? 9000 : 5000);
    };
    const answered = (e: Event): void => setList((l) => l.filter((x) => !(x.notice?.kind === 'needs' && x.notice.run.id === (e as CustomEvent<string>).detail)));
    window.addEventListener('cv:notice', on);
    window.addEventListener('cv:answered', answered);
    return () => {
      window.removeEventListener('cv:notice', on);
      window.removeEventListener('cv:answered', answered);
    };
  }, []);
  const close = (t: Toast): void => setList((l) => l.filter((x) => x.id !== t.id));
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`} role="status">
          <span className="tico"><Ico name={t.icon} size={16} /></span>
          <div>
            <b>{t.title}</b>
            {t.sub && <span title={t.sub}>{t.sub}</span>}
            {t.notice && t.notice.kind !== 'update' && <button className="lnk" onClick={() => { close(t); go(t.notice!); }}>{t.notice.kind === 'needs' ? 'Answer it' : 'Show it'}</button>}
          </div>
          <button className="tx" aria-label="Dismiss" onClick={() => close(t)}>
            <Ico name="close" size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
