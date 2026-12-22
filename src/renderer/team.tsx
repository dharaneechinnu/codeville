/** The development team: a Lead that is always on, and six specialists it calls only when a request needs them.
 * This file holds the Team page (who is on the team and what each may do) and the run card the Chat shows. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DomainFile, DomainPack, TeamRun, TeamStage } from '../shared/types.js';
import { api } from './api.js';
import { useAgentLink } from './agentlink.js';
import { Ico } from './icons.js';
import { useCv } from './state.js';

export interface TeamRole {
  id: string;
  label: string;
  color: string;
  job: string;
  may: string;
  instructions: string;
  enabled: boolean;
  model: string;
  extra: string;
}

interface TeamInfo {
  roles: TeamRole[];
  approveDesign: boolean;
  engine: string;
  run: TeamRun | null;
}

interface Problem {
  what: string;
  next: string;
}

const problemOf = (e: unknown): Problem => {
  const p = (e as { problem?: Problem }).problem;
  return p ?? { what: e instanceof Error ? e.message : 'That did not work', next: 'Try again.' };
};

export const SPECIALISTS = ['domain', 'architect', 'ux', 'developer', 'tester', 'security', 'deployment'];

/** Opens the Team page (App listens for this). */
export function openTeam(): void {
  window.dispatchEvent(new CustomEvent('cv:open-team'));
}

/** The team's roles and settings, and the latest run: from the backend once, then from the live event stream. */
export function useTeam(): { info: TeamInfo | null; run: TeamRun | null; reload: () => Promise<void>; save: (b: Record<string, unknown>) => Promise<void> } {
  const { events } = useCv();
  const [info, setInfo] = useState<TeamInfo | null>(null);
  const reload = useCallback(async () => {
    setInfo(await api<TeamInfo>('/api/team'));
  }, []);
  const save = useCallback(async (body: Record<string, unknown>) => {
    const r = await api<TeamInfo>('/api/team/settings', body);
    setInfo((old) => ({ ...r, run: old?.run ?? null }));
  }, []);
  useEffect(() => {
    void reload().catch(() => undefined);
  }, [reload]);
  const live = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if (e.type === 'team.run') return e.run;
    }
    return null;
  }, [events]);
  const run = live && (!info?.run || live.started >= info.run.started) ? live : (info?.run ?? null);
  return { info, run, reload, save };
}

const same = (a: string, b: string): boolean => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();

const STATE_LABEL: Record<TeamRun['state'], string> = {
  picking: 'The Lead is reading your request',
  pick: 'Waiting for you: agree the team',
  running: 'Working',
  domain: 'Waiting for you: the Domain Expert asks',
  design: 'Waiting for you: approve the design',
  security: 'Waiting for you: a serious security finding',
  done: 'Done',
  stopped: 'Stopped',
  failed: 'Stopped with a problem',
};

const STATUS_MARK: Record<TeamStage['status'], string> = { waiting: '·', working: '…', done: '✓', failed: '✕', stopped: '■' };

/** One team run in the Chat: the Lead's pick, the stage bar, the gates, the live output, and the result. */
export function TeamRunCard({ run }: { run: TeamRun }): JSX.Element {
  const { output, openEditor, root } = useCv();
  const { info } = useTeam();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Problem | null>(null);
  const [chosen, setChosen] = useState<string[] | null>(null);
  useEffect(() => setChosen(null), [run.id, run.state]);

  const roleOf = (id: string): TeamRole | undefined => info?.roles.find((r) => r.id === id);
  const answer = async (body: Record<string, unknown>): Promise<void> => {
    setBusy(true);
    setErr(null);
    try {
      await api('/api/team/answer', { runId: run.id, ...body });
    } catch (e) {
      setErr(problemOf(e));
    } finally {
      setBusy(false);
    }
  };
  const stop = async (): Promise<void> => {
    await api('/api/team/stop', { runId: run.id }).catch(() => undefined);
  };

  const working = run.state === 'picking' ? run.lead : run.stages.find((s) => s.status === 'working');
  const lines = useMemo(() => (working?.outputId ? output.filter((o) => o.runId === working.outputId).map((o) => o.line).slice(-8) : []), [output, working?.outputId]);
  const pickedRoles = chosen ?? run.pick.map((p) => p.role);
  const locked = new Set(run.pick.filter((p) => p.locked).map((p) => p.role));
  const toggle = (id: string): void => {
    if (locked.has(id)) return;
    setChosen(pickedRoles.includes(id) ? pickedRoles.filter((r) => r !== id) : [...pickedRoles, id]);
  };
  const lastNote = (role: string): TeamStage | undefined => [...run.stages].reverse().find((s) => s.role === role && s.status === 'done');
  const open = (rel: string): void => {
    if (root && same(root, run.root)) openEditor(rel);
  };
  const ended = run.state === 'done' || run.state === 'stopped' || run.state === 'failed';

  return (
    <section className={`teamrun s-${run.state}`} aria-label="Team run">
      <header className="trh">
        <b>Team</b>
        <span className="trreq">{run.request}</span>
        <span className={`chip ${run.state === 'done' ? (run.untested ? 'warn' : 'ok') : run.state === 'failed' ? 'bad' : ''}`}>{run.state === 'done' && run.untested ? 'Done, not tested' : STATE_LABEL[run.state]}</span>
        {!ended && (
          <button className="btn sm" onClick={() => void stop()} title="Stop the team">
            Stop
          </button>
        )}
      </header>

      {run.plan && <p className="trplan">{run.plan}</p>}

      {run.stages.length > 0 && (
        <ol className="trbar" aria-label="Who works, in order">
          {run.stages.map((s, i) => (
            <li key={i} className={`st-${s.status}`} style={{ ['--c' as string]: s.color }} title={s.added || s.why}>
              <i aria-hidden="true">{STATUS_MARK[s.status]}</i>
              {s.mode === 'check' ? `${s.label} · check` : s.label}
            </li>
          ))}
        </ol>
      )}

      {run.state === 'pick' && (
        <div className="trgate">
          <p>
            <b>The Lead picked {run.pick.length === 1 ? 'one specialist' : `${run.pick.length} specialists`}.</b> Add or remove one, then start.
          </p>
          <ul className="trpick">
            {SPECIALISTS.map((id) => {
              const p = run.pick.find((x) => x.role === id);
              const on = pickedRoles.includes(id);
              const r = roleOf(id);
              return (
                <li key={id} style={{ ['--c' as string]: r?.color ?? '#888' }}>
                  <label className={`trchoice ${on ? 'on' : ''} ${locked.has(id) ? 'locked' : ''}`}>
                    <input id={`team-pick-${id}`} type="checkbox" checked={on} disabled={locked.has(id)} onChange={() => toggle(id)} />
                    <b>{r?.label ?? id}</b>
                    <span>{locked.has(id) ? `Always runs here. ${p?.why ?? ''}` : on ? (p?.why || 'Added by you') : r?.job}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="mbtn">
            <button className="big" disabled={busy || pickedRoles.length === 0} onClick={() => void answer({ gate: 'pick', roles: pickedRoles })}>
              Start with {pickedRoles.length} {pickedRoles.length === 1 ? 'agent' : 'agents'}
            </button>
            <button className="btn sm" disabled={busy} onClick={() => void stop()}>Cancel</button>
          </div>
        </div>
      )}

      {run.state === 'domain' && run.ask && (
        <DomainAsk run={run} brief={[...run.stages].reverse().find((s) => s.role === 'domain' && s.status === 'done')?.note ?? ''} busy={busy} onAnswer={(b) => void answer({ gate: 'domain', ...b })} />
      )}

      {run.state === 'design' && (
        <div className="trgate">
          <p><b>The Architect's design.</b> Nothing has been changed yet. Approve it to let the team build it.</p>
          <pre className="trnote">{lastNote('architect')?.note}</pre>
          <div className="mbtn">
            <button className="big" disabled={busy} onClick={() => void answer({ gate: 'design', approve: true })}>Approve and build</button>
            <button className="btn sm" disabled={busy} onClick={() => void answer({ gate: 'design', approve: false })}>Stop</button>
          </div>
        </div>
      )}

      {run.state === 'security' && (
        <div className="trgate bad">
          <p><b>The Security reviewer found a serious problem.</b> Read it before the team carries on.</p>
          <pre className="trnote">{lastNote('security')?.note}</pre>
          <div className="mbtn">
            <button className="btn sm" disabled={busy} onClick={() => void answer({ gate: 'security', proceed: true })}>Carry on anyway</button>
            <button className="big" disabled={busy} onClick={() => void answer({ gate: 'security', proceed: false })}>Stop here</button>
          </div>
        </div>
      )}

      {working && !ended && run.state !== 'pick' && (
        <div className="trlive">
          <span className="who" style={{ color: working.color }}>{working.label} · working</span>
          {lines.length ? lines.join('\n') : 'Starting…'}
        </div>
      )}

      {err && (
        <div className="cc err" role="alert">
          <b>{err.what}</b>
          <div><i>Next</i>{err.next}</div>
        </div>
      )}

      {ended && (
        <div className="trend">
          {run.problem && (
            <div className="cc err" role="alert">
              <b>{run.problem.what}</b>
              <div><i>Next</i>{run.problem.next}</div>
            </div>
          )}
          {[...new Set(run.stages.flatMap((s) => s.result.didNotRun ?? []))].length > 0 && (
            <div className="cc warn" role="status">
              <b>{run.untested ? 'The tests could not run, so this change is not tested' : 'Some checks could not run'}</b>
              <div>{[...new Set(run.stages.flatMap((s) => s.result.didNotRun ?? []))].join('. ')}</div>
              <div><i>Next</i>Install what is missing, or add a test command, then ask the team to test again. The team cannot install packages.</div>
            </div>
          )}
          {run.stages.filter((s) => s.putBack.length).map((s, i) => (
            <p key={i} className="small badmsg">Codeville put back {s.putBack.join(', ')}: the {s.label} may not change them.</p>
          ))}
          {run.changed.length > 0 && (
            <>
              <span className="trlabel">Files changed</span>
              <ul className="trfiles">
                {run.changed.map((p) => (
                  <li key={p}><button className="lnk" onClick={() => open(p)}>{p}</button></li>
                ))}
              </ul>
            </>
          )}
          {(run.decisions?.length ?? 0) > 0 && (
            <>
              <span className="trlabel">Your decisions</span>
              <ul className="trfiles">{run.decisions!.map((d, i) => <li key={i}>{d}</li>)}</ul>
            </>
          )}
          {(run.learned?.length ?? 0) > 0 && <DomainLearned run={run} />}
          {run.commit?.hash && <p className="small okmsg">Committed as {run.commit.hash} on {run.commit.branch}. Push it from Source control when you are ready.</p>}
          {run.commit?.error && <p className="small badmsg">Not committed: {run.commit.error}. {run.commit.next}</p>}
          <button className="lnk" onClick={() => open(`${run.notes}/summary.md`)}>Open the team's notes</button>
        </div>
      )}
    </section>
  );
}

/** The Team page: who is on the team, what each may do, and this computer's settings for them. */
export function TeamPage({ onBack }: { onBack: () => void }): JSX.Element {
  const { info, run, save } = useTeam();
  const link = useAgentLink();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (body: Record<string, unknown>, text: string): Promise<void> => {
    try {
      await save(body);
      setMsg({ ok: true, text });
    } catch (e) {
      const p = problemOf(e);
      setMsg({ ok: false, text: `${p.what}. ${p.next}` });
    }
  };
  const ready = link.claudeFound && link.signedIn;
  return (
    <div className="page" role="dialog" aria-modal="true" aria-label="Team">
      <header className="pagehead">
        <button className="btn" onClick={onBack} aria-label="Back to the project">← Back</button>
        <h1>Team</h1>
        <span className={`chip ${ready ? 'ok' : 'bad'}`}>{ready ? 'Ready on Claude Code' : !link.claudeFound ? 'Claude Code is not installed' : 'Claude Code is not signed in'}</span>
        <span className="sp" />
        {msg && <span className={`small ${msg.ok ? 'okmsg' : 'badmsg'}`} role="status">{msg.text}</span>}
      </header>
      <div className="pagebody">
        <p className="pagelead">
          The <b>Lead</b> is always on. For each request it picks the smallest team that can do the job and shows you its pick before anyone
          starts. A typo fix uses one agent; a new sign-in feature may use five. Turn on <b>Team</b> in the Chat to use it.
        </p>
        {!info && <p className="mut">Loading the team…</p>}
        {info && (
          <>
            <DomainPanel />
            <label className="teamopt">
              <input id="team-approve-design" type="checkbox" checked={info.approveDesign} onChange={(e) => void act({ approveDesign: e.target.checked }, e.target.checked ? 'You will approve each design before code is written.' : 'The team will build without waiting for design approval.')} />
              <span><b>Approve the design before code is written.</b> When the Architect is called, the team waits for you before anyone changes a file.</span>
            </label>
            <h2>The team</h2>
            <div className="teamgrid">
              {info.roles.map((r) => (
                <RoleCard key={r.id} r={r} onSave={act} />
              ))}
            </div>
            <h2>Rules Codeville enforces</h2>
            <ul className="pagenotes">
              <li>Each agent is started with its own tool list. The Lead, Architect, UI and UX designer and Security reviewer cannot change files at all.</li>
              <li>Before each agent works, Codeville takes a picture of the project. Afterwards it puts back any file that agent may not change: the Tester only test files, Deployment only build and CI files, nobody .env files.</li>
              <li>The Domain Expert never edits files. What it learns waits in the domain pack until you approve it, and joins the team whenever a request uses the pack's words.</li>
              <li>No agent can run a shell. The Tester and Deployment can only run the project's own test and build commands.</li>
              <li>Security always reviews changes that touch sign-in, payments, user input, uploaded files, secrets or packages, even when it is switched off here.</li>
              <li>Failed tests send the Developer back at most twice. Deployment commits the team's files; you push.</li>
            </ul>
            {run && (
              <>
                <h2>Last run</h2>
                <p className="mut">{run.request} · {STATE_LABEL[run.state]}</p>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function RoleCard({ r, onSave }: { r: TeamRole; onSave: (b: Record<string, unknown>, text: string) => Promise<void> }): JSX.Element {
  const [model, setModel] = useState(r.model);
  const [extra, setExtra] = useState(r.extra);
  useEffect(() => {
    setModel(r.model);
    setExtra(r.extra);
  }, [r.model, r.extra]);
  const lead = r.id === 'lead';
  return (
    <section className={`teamrole ${r.enabled ? '' : 'off'}`} style={{ ['--c' as string]: r.color }} aria-label={r.label}>
      <div className="trrh">
        <i aria-hidden="true" />
        <b>{r.label}</b>
        {lead ? (
          <span className="chip ok">Always on</span>
        ) : (
          <label className="switch">
            <input id={`team-on-${r.id}`} type="checkbox" checked={r.enabled} onChange={(e) => void onSave({ roles: { [r.id]: { enabled: e.target.checked } } }, `${r.label} ${e.target.checked ? 'can be called' : 'is switched off'}.`)} />
            <span>{r.enabled ? 'On' : 'Off'}</span>
          </label>
        )}
      </div>
      <p>{r.job}</p>
      <p className="mut small"><b>May:</b> {r.may}</p>
      <details>
        <summary>Instructions and model</summary>
        <pre className="trnote">{r.instructions}</pre>
        <form
          className="aiprovb"
          onSubmit={(e) => {
            e.preventDefault();
            void onSave({ roles: { [r.id]: { model, extra } } }, `Saved the ${r.label}'s settings.`);
          }}
        >
          <label>
            <span>Model</span>
            <input id={`team-model-${r.id}`} type="text" list="team-models" value={model} placeholder="default" spellCheck={false} onChange={(e) => setModel(e.target.value)} />
          </label>
          <label>
            <span>Extra instructions</span>
            <textarea id={`team-extra-${r.id}`} rows={3} value={extra} placeholder="For example: use our design system in src/ui." onChange={(e) => setExtra(e.target.value)} />
          </label>
          <div className="aiprovacts">
            <button type="submit" className="btn sm">Save</button>
          </div>
        </form>
      </details>
    </section>
  );
}

/** Small helpers the Chat uses. */
export function TeamToggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }): JSX.Element {
  return (
    <button className="ch team" aria-pressed={on} onClick={() => onChange(!on)} title={on ? 'Team is on: the Lead picks who works on your request' : 'Send to the team instead of one agent'}>
      <Ico name="team" size={13} /> Team
    </button>
  );
}

export const teamModels = (
  <datalist id="team-models">
    {['default', 'sonnet', 'opus', 'haiku'].map((m) => <option key={m} value={m} />)}
  </datalist>
);

// ---------------------------------------------------------------------------------------------- the Domain Expert

const FILE_LABEL: Record<DomainFile, string> = { brief: 'Brief', rules: 'Rules', glossary: 'Words', checks: 'Always test' };
const DOMAIN_FILES: DomainFile[] = ['brief', 'rules', 'glossary', 'checks'];

interface DomainInfo {
  pack: DomainPack | null;
  detect: { domain: string; label: string; confidence: 'low' | 'medium' | 'high'; evidence: string[]; also: { domain: string; label: string }[] };
  starters: { id: string; label: string; rules: string[] }[];
  questions: { id: string; q: string; hint: string }[];
}

/** The project's domain pack, kept fresh when it changes (from the Team page, a team run, or another window). */
export function useDomain(root: string | null): { info: DomainInfo | null; set: (d: DomainInfo) => void; reload: () => Promise<void> } {
  const { events } = useCv();
  const [info, set] = useState<DomainInfo | null>(null);
  const reload = useCallback(async () => {
    if (!root) return set(null);
    set(await api<DomainInfo>(`/api/team/domain?path=${encodeURIComponent(root)}`));
  }, [root]);
  useEffect(() => {
    void reload().catch(() => undefined);
  }, [reload]);
  const last = events.length ? events[events.length - 1] : undefined;
  useEffect(() => {
    if (last?.type === 'domain.pack' && root && same(last.root, root)) set((old) => (old ? { ...old, pack: last.pack } : old));
    if (last?.type === 'team.run' && (last.run.state === 'done' || last.run.state === 'stopped')) void reload().catch(() => undefined);
  }, [last, root, reload]);
  return { info, set, reload };
}

/** The run waits: the request breaks a rule, or a word can mean two things. */
function DomainAsk({ run, brief, busy, onAnswer }: { run: TeamRun; brief: string; busy: boolean; onAnswer: (b: Record<string, unknown>) => void }): JSX.Element {
  const ask = run.ask!;
  const [own, setOwn] = useState('');
  const blocked = ask.kind === 'blocked';
  return (
    <div className={`trgate ${blocked ? 'bad' : ''}`}>
      <p>
        <b>{blocked ? 'The Domain Expert stopped this before any code was written.' : 'The Domain Expert has a question.'}</b> {ask.text}
      </p>
      {brief && (
        <details>
          <summary>Read the Domain Expert's brief</summary>
          <pre className="trnote">{brief}</pre>
        </details>
      )}
      <div className="domopts" role="group" aria-label={blocked ? 'How to go on' : 'Your answer'}>
        {ask.options.map((o, i) => (
          <button key={i} className={i === 0 ? 'big' : 'btn'} disabled={busy} onClick={() => onAnswer({ choice: i })}>{o}</button>
        ))}
      </div>
      {!blocked && (
        <form className="domown" onSubmit={(e) => { e.preventDefault(); if (own.trim()) onAnswer({ text: own.trim() }); }}>
          <label htmlFor="domain-own">Or answer in your own words</label>
          <input id="domain-own" type="text" value={own} maxLength={400} onChange={(e) => setOwn(e.target.value)} />
          <button type="submit" className="btn sm" disabled={busy || !own.trim()}>Answer</button>
        </form>
      )}
      <div className="mbtn">
        <button className="btn sm" disabled={busy} onClick={() => onAnswer({ stop: true })}>Stop the run</button>
      </div>
    </div>
  );
}

/** What the Domain Expert learned in a run. Saved into the pack only when the person says so. */
function DomainLearned({ run }: { run: TeamRun }): JSX.Element {
  const { info, set } = useDomain(run.root);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [off, setOff] = useState<Set<number>>(new Set());
  const items = run.learned ?? [];
  const waiting = new Set((info?.pack?.pending ?? []).map((p) => p.id));
  const hasPack = items.every((x) => x.id);
  const open = hasPack ? items.filter((x) => waiting.has(x.id)) : items;
  const act = async (fn: () => Promise<DomainInfo>, text: string): Promise<void> => {
    try {
      set(await fn());
      setMsg({ ok: true, text });
    } catch (e) {
      const p = problemOf(e);
      setMsg({ ok: false, text: `${p.what}. ${p.next}` });
    }
  };
  const picked = open.filter((_, i) => !off.has(i));
  const saveAll = (): void => {
    if (hasPack) {
      const reject = open.filter((_, i) => off.has(i)).map((x) => x.id);
      void act(() => api<DomainInfo>('/api/team/domain/decide', { path: run.root, approve: picked.map((x) => x.id), reject }), `Saved ${picked.length} to the domain pack. The skill was updated.`);
    } else {
      void act(() => api<DomainInfo>('/api/team/domain/setup', { path: run.root, domain: info?.detect.domain ?? 'general', learn: picked.map(({ file, text }) => ({ file, text })) }), 'Made the domain pack. Fill in the rest on the Team page.');
    }
  };
  return (
    <div className="domlearn" style={{ ['--c' as string]: '#ffc93c' }}>
      <span className="trlabel">{hasPack ? 'The Domain Expert wants to remember' : 'The Domain Expert suggests a domain pack for this project'}</span>
      {open.length === 0 && !msg && <p className="small mut">Already decided.</p>}
      {open.length > 0 && (
        <>
          <ul>
            {open.map((x, i) => (
              <li key={`${x.id}-${i}`}>
                <label>
                  <input id={`domain-learn-${i}`} type="checkbox" checked={!off.has(i)} onChange={() => setOff((o) => { const n = new Set(o); if (n.has(i)) n.delete(i); else n.add(i); return n; })} />
                  <span className="chip">{FILE_LABEL[x.file]}</span> {x.text}
                  {x.why && <span className="mut small"> · {x.why}</span>}
                </label>
              </li>
            ))}
          </ul>
          <div className="mbtn">
            <button className="big" disabled={!picked.length} onClick={saveAll}>{hasPack ? `Save ${picked.length} to the pack` : 'Make the domain pack'}</button>
            {hasPack && (
              <button className="btn sm" onClick={() => void act(() => api<DomainInfo>('/api/team/domain/decide', { path: run.root, reject: open.map((x) => x.id) }), 'Not saved.')}>Don't save</button>
            )}
          </div>
        </>
      )}
      {msg && <p className={`small ${msg.ok ? 'okmsg' : 'badmsg'}`} role="status">{msg.text}</p>}
    </div>
  );
}

/** The Team page's Domain pack: make it from five questions, read and edit it, and approve what the Domain Expert learned. */
function DomainPanel(): JSX.Element {
  const { root } = useCv();
  const { info, set } = useDomain(root);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (fn: () => Promise<DomainInfo>, text: string): Promise<void> => {
    try {
      set(await fn());
      setMsg({ ok: true, text });
    } catch (e) {
      const p = problemOf(e);
      setMsg({ ok: false, text: `${p.what}. ${p.next}` });
    }
  };
  return (
    <section className="dompanel" aria-labelledby="domain-h">
      <h2 id="domain-h">Domain pack</h2>
      {!root && <p className="mut">Open a project to give the Domain Expert its rules.</p>}
      {root && !info && <p className="mut">Reading the project…</p>}
      {root && info && !info.pack && <DomainSetup info={info} root={root} act={act} />}
      {root && info?.pack && <DomainView pack={info.pack} root={root} act={act} />}
      {msg && <p className={`small ${msg.ok ? 'okmsg' : 'badmsg'}`} role="status">{msg.text}</p>}
    </section>
  );
}

type Act = (fn: () => Promise<DomainInfo>, text: string) => Promise<void>;

function DomainSetup({ info, root, act }: { info: DomainInfo; root: string; act: Act }): JSX.Element {
  const [dom, setDom] = useState(info.detect.domain);
  const [name, setName] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const d = info.detect;
  const starter = info.starters.find((s) => s.id === dom);
  return (
    <form
      className="domsetup"
      onSubmit={(e) => {
        e.preventDefault();
        void act(() => api<DomainInfo>('/api/team/domain/setup', { path: root, domain: dom, name, answers }), 'Made the domain pack. The whole team uses it from the next request.');
      }}
    >
      <p className="pagelead">
        The <b>Domain Expert</b> knows your business: its rules, its words and what must never go wrong. It briefs the team before work starts, stops
        requests that break a rule, and checks the result. Answer five questions once to give it the rules.
      </p>
      <p className="domguess">
        {d.evidence.length ? (
          <>Best guess: <b>{d.label}</b> <span className={`chip ${d.confidence === 'high' ? 'ok' : ''}`}>{d.confidence} confidence</span> <span className="mut small">from {d.evidence.slice(0, 5).join(', ')}</span></>
        ) : (
          <>The Domain Expert could not tell what this project does. Pick the closest.</>
        )}
      </p>
      <div className="domrow">
        <label>
          <span>Kind of project</span>
          <select id="domain-kind" value={dom} onChange={(e) => setDom(e.target.value)}>
            {info.starters.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <label>
          <span>Name</span>
          <input id="domain-name" type="text" value={name} maxLength={80} placeholder={starter?.label} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      {starter && starter.rules.length > 0 && <p className="mut small">Starts with {starter.rules.length} rules for {starter.label.toLowerCase()} projects, such as: {starter.rules[0]}</p>}
      <ol className="domqs">
        {info.questions.map((q) => (
          <li key={q.id}>
            <label htmlFor={`domain-q-${q.id}`}><b>{q.q}</b></label>
            {q.id === 'words' ? (
              <textarea id={`domain-q-${q.id}`} rows={3} placeholder={q.hint} value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
            ) : (
              <input id={`domain-q-${q.id}`} type="text" placeholder={q.hint} value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
            )}
          </li>
        ))}
      </ol>
      <div className="mbtn">
        <button type="submit" className="big">Make the domain pack</button>
      </div>
    </form>
  );
}

function DomainView({ pack, root, act }: { pack: DomainPack; root: string; act: Act }): JSX.Element {
  const { openEditor } = useCv();
  const [tab, setTab] = useState<DomainFile>('rules');
  const [edit, setEdit] = useState<string | null>(null);
  const [teach, setTeach] = useState('');
  const [teachTo, setTeachTo] = useState<DomainFile>('rules');
  useEffect(() => setEdit(null), [tab, pack.version]);
  const lines = pack.files[tab];
  const decide = (approve: string[], reject: string[], text: string): void => void act(() => api<DomainInfo>('/api/team/domain/decide', { path: root, approve, reject }), text);
  return (
    <div className="domview">
      <div className="domhead">
        <b>{pack.name}</b>
        <span className="chip ok">Version {pack.version}</span>
        <button className="lnk" onClick={() => openEditor(pack.skill)}>{pack.skill}</button>
      </div>
      <p className="mut small">Every agent reads this pack. It is saved in <code>{pack.dir}</code> and exported as a Claude Code skill, so commit it with your code to share it.</p>

      {pack.pending.length > 0 && (
        <div className="dompending">
          <span className="trlabel">Waiting for your OK ({pack.pending.length})</span>
          <ul>
            {pack.pending.map((p) => (
              <li key={p.id}>
                <span className="chip">{FILE_LABEL[p.file]}</span>
                <span className="t">{p.text}{p.from && <span className="mut small"> · {p.from}</span>}</span>
                <button className="btn sm" onClick={() => decide([p.id], [], 'Saved. The skill was updated.')}>Save</button>
                <button className="btn sm" onClick={() => decide([], [p.id], 'Dropped.')}>Drop</button>
              </li>
            ))}
          </ul>
          {pack.pending.length > 1 && <button className="big" onClick={() => decide(pack.pending.map((p) => p.id), [], `Saved ${pack.pending.length}. The skill was updated.`)}>Save all</button>}
        </div>
      )}

      <div className="domtabs" role="tablist" aria-label="Pack files">
        {DOMAIN_FILES.map((f) => (
          <button key={f} role="tab" aria-selected={tab === f} className="btn sm" onClick={() => setTab(f)}>
            {FILE_LABEL[f]} <span className="mut">{pack.files[f].length}</span>
          </button>
        ))}
      </div>
      {edit === null ? (
        <>
          {lines.length ? <ul className="domlines">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : <p className="mut small">Nothing here yet.</p>}
          <button className="btn sm" onClick={() => setEdit(lines.join('\n'))}>Edit {FILE_LABEL[tab].toLowerCase()}</button>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void act(() => api<DomainInfo>('/api/team/domain/save', { path: root, files: { [tab]: edit.split('\n').map((x) => x.trim()).filter(Boolean) } }), 'Saved. The skill was updated.'); }}>
          <label className="mut small" htmlFor="domain-edit">One per line</label>
          <textarea id="domain-edit" className="domedit" rows={Math.min(14, Math.max(4, lines.length + 2))} value={edit} onChange={(e) => setEdit(e.target.value)} />
          <div className="mbtn">
            <button type="submit" className="big">Save</button>
            <button type="button" className="btn sm" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </form>
      )}

      <form className="domteach" onSubmit={(e) => { e.preventDefault(); if (!teach.trim()) return; void act(() => api<DomainInfo>('/api/team/domain/learn', { path: root, file: teachTo, text: teach.trim() }), 'Added to the list. Save it to use it.').then(() => setTeach('')); }}>
        <label htmlFor="domain-teach"><b>Teach the Domain Expert</b> <span className="mut small">For example: refunds over $500 need a manager.</span></label>
        <div className="domrow">
          <select id="domain-teach-to" aria-label="Where it goes" value={teachTo} onChange={(e) => setTeachTo(e.target.value as DomainFile)}>
            {DOMAIN_FILES.map((f) => <option key={f} value={f}>{FILE_LABEL[f]}</option>)}
          </select>
          <input id="domain-teach" type="text" maxLength={400} value={teach} onChange={(e) => setTeach(e.target.value)} />
          <button type="submit" className="btn" disabled={!teach.trim()}>Add</button>
        </div>
      </form>

      {pack.history.length > 0 && (
        <details>
          <summary>History</summary>
          <ul className="domlines">{[...pack.history].reverse().map((h, i) => <li key={i}>Version {h.version}: {h.what}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

