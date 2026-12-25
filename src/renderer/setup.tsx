/** One button that installs what is missing. Shows each step, asks before it runs a command an AI proposed, and says
 * what the person has to do by hand where nobody else can. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { SetupJob } from '../shared/types.js';
import { api, bridge } from './api.js';
import { Ico } from './icons.js';
import { useCv } from './state.js';
import { sayError } from './work.js';

export type SetupKind = 'git' | 'java' | 'maven' | 'gradle' | 'node' | 'android' | 'ios';
let now: SetupJob | null = null;
const subs = new Set<() => void>();
const put = (j: SetupJob | null): void => { now = j; subs.forEach((f) => f()); };
export const useSetup = (): SetupJob | null => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => now);
const phone = (kind: string): boolean => kind === 'android' || kind === 'ios';
const at = (kind: string): string => (phone(kind) ? '/api/phones/setup' : '/api/run/setup');

let timer = 0;
function follow(root: string): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    const j = now;
    if (!j || !['working', 'asking'].includes(j.state)) return;
    void api<{ job: SetupJob | null }>(at(j.kind), { path: root, id: j.id })
      .then((r) => { if (r.job) { put(r.job); if (!['working', 'asking'].includes(r.job.state)) window.dispatchEvent(new Event('cv:setup-over')); } })
      .catch(() => undefined)
      .finally(() => follow(root));
  }, 900);
}
const send = async (root: string, kind: string, body: Record<string, unknown>): Promise<void> => {
  try {
    put((await api<{ job: SetupJob | null }>(at(kind), { path: root, ...body })).job);
    follow(root);
  } catch (err) {
    sayError(err);
  }
};
export const setUp = (root: string, kind: SetupKind, helps: boolean, licence = false): Promise<void> => send(root, kind, { kind, helps, ...(licence ? { licence } : {}) });
/** A setup that was already going when this window opened. */
export const adopt = (root: string, j: SetupJob | null): void => { if (j && j.id !== now?.id) { put(j); follow(root); } };
export const closeSetup = (): void => put(null);

/** The steps, what is asked, and how it ended. */
export function SetupCard({ onRetry }: { onRetry?: () => void }): JSX.Element | null {
  const job = useSetup();
  const { root } = useCv();
  const [open, setOpen] = useState(false);
  if (!job) return null;
  const answer = (yes: boolean): void => void send(root, job.kind, { id: job.id, yes });
  const busy = job.state === 'working' || job.state === 'asking';
  const { ask } = job;
  return (
    <section className={`setupcard is-${job.state}`} aria-label={job.title}>
      <header>
        <b>{job.title}</b>
        <span className="sp" />
        <span className="mut small" role="status">{{ working: 'Working…', asking: 'Waits for you', done: 'Ready', failed: 'Stopped', stopped: 'Stopped by you' }[job.state]}</span>
      </header>
      <ol className="setsteps">
        {job.steps.map((s) => (
          <li key={s.id} className={`st-${s.state}`}>
            <span aria-hidden="true">{s.state === 'ok' ? <Ico name="check" size={14} /> : s.state === 'fail' ? <Ico name="close" size={14} /> : s.state === 'run' ? <span className="aispin" /> : <i />}</span>
            <div>
              {s.title}
              {s.note && <em>{s.note}</em>}
              {s.state === 'run' && s.part !== null && <progress max={100} value={Math.round(s.part * 100)} aria-label={s.title} />}
            </div>
          </li>
        ))}
      </ol>
      {ask && (
        <div className="cc info" role="alert">
          <b>{ask.what}</b>
          <div>{ask.why}</div>
          {ask.command && <pre className="asked">{ask.command}</pre>}
          <div className="mbtn">
            <button className="big" onClick={() => answer(true)}>{ask.kind === 'command' ? 'Run it' : 'I did it'}</button>
            {ask.link && <a className="btn" href={ask.link} target="_blank" rel="noreferrer">Open the page <Ico name="external" size={13} /></a>}
            <button onClick={() => answer(false)}>{ask.kind === 'command' ? 'Do not run it' : 'Stop here'}</button>
          </div>
        </div>
      )}
      {job.problem && (
        <div className="cc err" role="alert">
          <b>{job.problem.what}</b>
          {job.problem.why.length > 0 && <div><i>Why</i>{job.problem.why.join('. ')}</div>}
          <div><i>Next</i>{job.problem.next}</div>
        </div>
      )}
      <div className="wacts">
        {busy && !ask && <button className="btn sm" onClick={() => void send(root, job.kind, { id: job.id, stop: true })}>Stop</button>}
        {!busy && job.state !== 'done' && onRetry && <button className="btn" onClick={onRetry}><Ico name="refresh" size={13} /> Try again</button>}
        {!busy && <button className="btn" onClick={closeSetup}>{job.state === 'done' ? 'Done' : 'Close'}</button>}
        {job.log.length > 0 && <button className="lnk" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the details' : 'Show the details'}</button>}
      </div>
      {open && <pre className="briefbox">{job.log.slice(-80).join('\n')}</pre>}
    </section>
  );
}

/** "May the connected AI help?" The person says so before anything is sent. */
export function Helps({ helper, on, set }: { helper: string; on: boolean; set: (v: boolean) => void }): JSX.Element {
  return helper ? (
    <label className="teamopt">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      <span><b>Let {helper} help when a step fails</b> It reads the error and proposes a command. You say yes before it runs.</span>
    </label>
  ) : (
    <p className="mut small">No AI is connected, so a step that fails stops with its reason. <button className="lnk" onClick={() => window.dispatchEvent(new CustomEvent('cv:open-hub', { detail: 'free' }))}>Connect an AI</button></p>
  );
}

/** The small box over the window for a missing Java, Maven, Gradle or Node. */
export function NeedCard({ need, helper, onClose }: { need: { kind: string; title: string; why: string }; helper: string; onClose: () => void }): JSX.Element {
  const { root } = useCv();
  const job = useSetup();
  const [helps, setHelps] = useState(!!helper);
  const mine = job?.kind === need.kind;
  const go = (): void => void setUp(root, need.kind as SetupKind, helps && !!helper);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  return (
    <div className="needbox" role="dialog" aria-label={need.title}>
      <div className="custh"><b>{need.title}</b><span className="sp" /><button className="ico" aria-label="Close" onClick={onClose}><Ico name="close" size={14} /></button></div>
      {mine ? <SetupCard onRetry={go} /> : (
        <>
          <p>{need.why}. Codeville can get it from its own makers and keep it in its own folder. Nothing else on this computer changes.</p>
          <Helps helper={helper} on={helps} set={setHelps} />
          <div className="wacts"><button className="big" onClick={go}>Set it up</button><button className="btn" onClick={onClose}>Not now</button></div>
        </>
      )}
    </div>
  );
}

export const openUrl = (url: string): void => { if (bridge()) window.open(url, '_blank', 'noopener'); };
