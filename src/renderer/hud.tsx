/** The status bar's facts about the project, and toasts when something happens. */
import { useEffect, useRef, useState } from 'react';
import type { CvEvent } from '../shared/events.js';
import { Ico, type IconName } from './icons.js';
import { useCv } from './state.js';
import { openAgents } from './agents.js';
import { noticeOf } from '../shared/notice.js';

function Res({ icon, value, tip, tone = '', onClick }: { icon: IconName; value: React.ReactNode; tip: string; tone?: string; onClick?: () => void }): JSX.Element {
  const body = (
    <>
      <Ico name={icon} size={13} />
      <b>{value}</b>
    </>
  );
  return onClick ? (
    <button className={`res ${tone}`} title={tip} aria-label={tip} onClick={onClick}>{body}</button>
  ) : (
    <span className={`res ${tone}`} title={tip} aria-label={tip} role="img">{body}</span>
  );
}

type RunEnd = Extract<CvEvent, { type: 'run.end' }>;

/** The left of the status bar: branch and changes, the last test run, the agents. */
export function HudBar({ withViz }: { withViz: boolean }): JSX.Element | null {
  const cv = useCv();
  const a = cv.analysis;
  if (!a) return null;
  const lastTest = [...cv.events].reverse().find((e): e is RunEnd => e.type === 'run.end' && e.kind === 'test');
  const changes = cv.git?.files.length ?? 0;
  return (
    <div className="hud" role="group" aria-label="Project status">
      {cv.git && <Res icon="branch" value={`${cv.git.branch}${changes ? ` · ${changes} changed` : ''}`} tip={changes ? `${changes} changed files on ${cv.git.branch}` : `No changes on ${cv.git.branch}`} />}
      <Res
        icon="flask"
        value={lastTest ? (lastTest.failed ? `${lastTest.failed} failed` : `${lastTest.passed} passed`) : 'No tests run'}
        tip={lastTest ? `Last test run: ${lastTest.passed} passed, ${lastTest.failed} failed` : 'No test run yet'}
        tone={!lastTest ? '' : lastTest.failed ? 'bad' : 'go'}
      />
      <AgentsRes />
      <Res icon="files" value={`${a.totalFiles} files`} tip={`${a.totalFiles} files`} tone="opt-wide" />
      {withViz && <Res icon="flag" value={`${a.features.length} features`} tip={`${a.features.length} features`} tone="opt-wide" />}
    </div>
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
    case 'git.commit':
      return { id: e.id, tone: 'info', icon: 'commitPush', title: 'Committed', sub: e.message };
    case 'git.push':
      return { id: e.id, tone: 'info', icon: 'push', title: `Pushed ${e.commits} commit${e.commits === 1 ? '' : 's'}`, sub: e.branch };
    case 'turn.end':
      return e.failed ? { id: e.id, tone: 'bad', icon: 'bot', title: 'The agent stopped with an error' } : { id: e.id, tone: 'go', icon: 'bot', title: 'The agent finished' };
    case 'agent.run': {
      // A chat turn has its own line above, unless it ended because it needs an OK. A drafted agent shows in its form.
      const n = (e.run.kind !== 'chat' || e.run.asks) && e.run.kind !== 'agents' ? noticeOf(e.run) : null;
      return n && { id: `${e.run.id}${e.run.state}${e.run.need}`, tone: n.kind === 'done' ? 'go' : n.kind === 'failed' ? 'bad' : 'info', icon: 'bot', title: n.title, sub: n.body };
    }
    default:
      return null;
  }
}

/** The conversation is on the screen and says it already. */
const chatShows = (e: CvEvent): boolean =>
  (e.type === 'turn.end' || (e.type === 'agent.run' && (e.run.kind === 'chat' || e.run.kind === 'team'))) && !!document.querySelector<HTMLElement>('.chat')?.offsetParent;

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
    const made = fresh.filter((e) => e.ts >= opened.current && !chatShows(e)).map(toastOf).filter((t): t is Toast => !!t);
    if (!made.length) return;
    setList((l) => [...l.filter((x) => !made.some((m) => m.id === x.id)), ...made].slice(-3));
    for (const t of made) window.setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), t.tone === 'bad' ? 9000 : 5000);
  }, [events]);
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`} role="status">
          <span className="tico"><Ico name={t.icon} size={16} /></span>
          <div>
            <b>{t.title}</b>
            {t.sub && <span>{t.sub}</span>}
          </div>
          <button className="tx" aria-label="Dismiss" onClick={() => setList((l) => l.filter((x) => x.id !== t.id))}>
            <Ico name="close" size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
