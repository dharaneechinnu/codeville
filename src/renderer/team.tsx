/** The development team: a Lead that is always on, and nine specialists it calls only when a request needs them.
 * This file holds the Team page (who is on the team and what each may do) and the run card the Chat shows. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { TeamRun, TeamStage, TeamTask } from '../shared/types.js';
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

export const SPECIALISTS = ['analyst', 'architect', 'ux', 'developer', 'tester', 'reviewer', 'security', 'docs', 'deployment'];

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
  questions: 'Waiting for you: questions',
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
  const [replies, setReplies] = useState<string[]>([]);
  useEffect(() => {
    setChosen(null);
    setReplies([]);
  }, [run.id, run.state]);
  const work = run.work ?? [];
  const queue = run.queue ?? [];
  const unqueue = async (id: string): Promise<void> => {
    await api('/api/team/unqueue', { id }).catch((e: unknown) => setErr(problemOf(e)));
  };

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
              {typeof s.task === 'number' && work.length > 1 && <span className="trtaskno">T{s.task + 1}</span>}
              {s.label}
            </li>
          ))}
        </ol>
      )}

      {work.length > 1 || work.some((t) => t.criteria.length) ? <TaskList work={work} /> : null}

      {run.state === 'questions' && (run.questions ?? []).length > 0 && (
        <form
          className="trgate ask"
          onSubmit={(e) => {
            e.preventDefault();
            void answer({ gate: 'questions', answers: (run.questions ?? []).map((_, k) => replies[k] ?? '') });
          }}
        >
          <p><b>The team needs your decision.</b> You own this project, so it asks instead of guessing. Your answers are saved in the project brief.</p>
          {(run.questions ?? []).map((q, k) => (
            <label key={k} className="trq">
              <span><i>{q.from}</i>{q.q}</span>
              <textarea
                id={`team-answer-${k}`}
                rows={2}
                value={replies[k] ?? ''}
                placeholder="Your answer. Leave it empty to let the team decide."
                onChange={(e) => setReplies((old) => Object.assign([...old], { [k]: e.target.value }))}
              />
            </label>
          ))}
          <div className="mbtn">
            <button type="submit" className="big" disabled={busy}>Send answers</button>
            <button type="button" className="btn sm" disabled={busy} onClick={() => void stop()}>Stop</button>
          </div>
        </form>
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

      {queue.length > 0 && (
        <div className="trqueue">
          <span className="trlabel">Next up · {queue.length} waiting</span>
          <ol>
            {queue.map((q) => (
              <li key={q.id}>
                <span>{q.request}</span>
                <button className="lnk" onClick={() => void unqueue(q.id)} aria-label={`Remove from the queue: ${q.request}`}>Remove</button>
              </li>
            ))}
          </ol>
          {run.state === 'stopped' && <p className="small mut">The team was stopped, so the queue waits. Send a new request to start again.</p>}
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
          {run.commit?.hash && <p className="small okmsg">Committed as {run.commit.hash} on {run.commit.branch}. Push it from Source control when you are ready.</p>}
          {run.commit?.error && <p className="small badmsg">Not committed: {run.commit.error}. {run.commit.next}</p>}
          <button className="lnk" onClick={() => open(`${run.notes}/summary.md`)}>Open the team's notes</button>
        </div>
      )}
    </section>
  );
}

const TASK_MARK: Record<TeamTask['status'], string> = { waiting: '·', working: '…', done: '✓', untested: '?', failing: '✕' };
const TASK_LABEL: Record<TeamTask['status'], string> = { waiting: 'waiting', working: 'working', done: 'done', untested: 'not tested', failing: 'still failing a check' };

/** The tasks the work is split into, each with its acceptance criteria and where it stands. */
function TaskList({ work }: { work: TeamTask[] }): JSX.Element {
  return (
    <ol className="trtasks" aria-label="Tasks">
      {work.map((t, k) => (
        <li key={k} className={`tk-${t.status}`}>
          <details open={t.status === 'working' || t.status === 'failing'}>
            <summary>
              <i aria-hidden="true">{TASK_MARK[t.status]}</i>
              <span className="tt">{t.title}</span>
              <span className="ts">{TASK_LABEL[t.status]}</span>
            </summary>
            {t.criteria.length > 0 ? (
              <ul>{t.criteria.map((c, n) => <li key={n}>{c}</li>)}</ul>
            ) : (
              <p className="small mut">No criteria written: the request is the check.</p>
            )}
          </details>
        </li>
      ))}
    </ol>
  );
}

/** The project brief: what the owner wants and every decision they made. The whole team reads it first. */
function BriefEditor({ root }: { root: string }): JSX.Element {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (!root) return;
    void api<{ text: string }>(`/api/team/brief?path=${encodeURIComponent(root)}`)
      .then((r) => {
        setText(r.text);
        setSaved(r.text);
      })
      .catch(() => setText(''));
  }, [root]);
  if (!root) return <p className="mut">Open a project to write its brief.</p>;
  if (text === null) return <p className="mut">Loading the brief…</p>;
  return (
    <form
      className="brief"
      onSubmit={(e) => {
        e.preventDefault();
        void api<{ text: string }>('/api/team/brief', { path: root, text })
          .then((r) => {
            setSaved(r.text);
            setMsg('Saved. The team reads it at the start of every turn.');
          })
          .catch((err: unknown) => setMsg(problemOf(err).what));
      }}
    >
      <textarea
        id="team-brief"
        rows={12}
        value={text}
        spellCheck
        placeholder={'# Project brief\n\n## Product\nWhat it is and who it is for.\n\n## Goals\n\n## Out of scope\n\n## Decisions'}
        onChange={(e) => {
          setText(e.target.value);
          setMsg('');
        }}
      />
      <div className="aiprovacts">
        <span className="small mut">{msg || `Saved in the project as .codeville/brief.md, so it goes into git with your code.`}</span>
        <button type="submit" className="btn sm" disabled={text === saved}>Save the brief</button>
      </div>
    </form>
  );
}

/** The Team page: who is on the team, what each may do, and this computer's settings for them. */
export function TeamPage({ onBack }: { onBack: () => void }): JSX.Element {
  const { info, run, save } = useTeam();
  const { root } = useCv();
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
          You own the project; the team works for you. The <b>Lead</b> is always on: for each request it picks the smallest team that can
          do the job, splits the work into tasks and shows you its pick before anyone starts. When a decision is yours to make, the team
          stops and asks. Turn on <b>Team</b> in the Chat to use it; requests you send while it works wait in a queue.
        </p>
        {!info && <p className="mut">Loading the team…</p>}
        {info && (
          <>
            <label className="teamopt">
              <input id="team-approve-design" type="checkbox" checked={info.approveDesign} onChange={(e) => void act({ approveDesign: e.target.checked }, e.target.checked ? 'You will approve each design before code is written.' : 'The team will build without waiting for design approval.')} />
              <span><b>Approve the design before code is written.</b> When the Architect is called, the team waits for you before anyone changes a file.</span>
            </label>
            <h2>Project brief</h2>
            <p className="mut small">What the product is, who it is for, and every decision you made. Every agent reads it first. Only you and the Product analyst can change it; the team adds your answers to its Decisions.</p>
            <BriefEditor root={root} />
            <h2>The team</h2>
            <div className="teamgrid">
              {info.roles.map((r) => (
                <RoleCard key={r.id} r={r} onSave={act} />
              ))}
            </div>
            <h2>Rules Codeville enforces</h2>
            <ul className="pagenotes">
              <li>Each agent is started with its own tool list. The Lead, Architect, UI and UX designer, Code reviewer and Security reviewer cannot change files at all.</li>
              <li>Only you and the Product analyst can change the project brief. The Docs writer can change documentation only.</li>
              <li>Before each agent works, Codeville takes a picture of the project. Afterwards it puts back any file that agent may not change: the Tester only test files, Deployment only build and CI files, nobody .env files.</li>
              <li>No agent can run a shell. The Tester and Deployment can only run the project's own test and build commands.</li>
              <li>Security always reviews changes that touch sign-in, payments, user input, uploaded files, secrets or packages, even when it is switched off here.</li>
              <li>When the work is split into tasks, each task is built, tested and reviewed on its own. A failed test or review sends the Developer back at most twice per task. Deployment commits the team's files; you push.</li>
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
