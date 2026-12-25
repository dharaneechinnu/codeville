/** The development team: a Lead that is always on, eight specialists and the person's own agents, called only when a request needs them.
 * This file holds the Team page (who is on the team and what each may do) and the run card the Chat shows. */
import { GoBack } from './checkpoint.js';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { OwnAgent, TeamRun, TeamStage } from '../shared/types.js';
import { AgentForm } from './agentform.js';
import { api } from './api.js';
import { useAgentLink } from './agentlink.js';
import { keep, useKept } from './guide.js';
import { Ico, type IconName } from './icons.js';
import { openSkills } from './skills.js';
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
  /** What this agent runs on; empty means the same as the rest of the team. */
  engine: string;
  /** Set for an agent the person added. */
  own?: OwnAgent;
}

interface TeamInfo {
  roles: TeamRole[];
  approveDesign: boolean;
  autoCheck: boolean;
  buildSkills: boolean;
  fixRounds: number;
  engine: string;
  engineLabel: string;
  /** What the person chose: auto, claude or key:<provider>. */
  engineSetting: string;
  engines: { id: string; label: string }[];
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

/** What to type after @ in the Chat to give a request straight to this agent. */
export const handleOf = (r: TeamRole): string => r.own?.name ?? r.id;

/** Opens the Team page (App listens for this). */
export function openTeam(): void {
  window.dispatchEvent(new CustomEvent('cv:open-team'));
}

/** The team's roles and settings, and the latest run: from the backend once, then from the live event stream. */
export function useTeam(): { info: TeamInfo | null; run: TeamRun | null; reload: () => Promise<void>; save: (b: Record<string, unknown>) => Promise<void> } {
  const { events, root } = useCv();
  const [info, setInfo] = useState<TeamInfo | null>(null);
  const reload = useCallback(async () => {
    setInfo(await api<TeamInfo>(`/api/team${root ? `?path=${encodeURIComponent(root)}` : ''}`));
  }, [root]);
  const save = useCallback(async (body: Record<string, unknown>) => {
    const r = await api<TeamInfo>('/api/team/settings', { ...body, path: root });
    setInfo((old) => ({ ...r, run: old?.run ?? null }));
    window.dispatchEvent(new Event('cv:team-changed'));
  }, [root]);
  useEffect(() => {
    // The Chat and the Team page both show the team, so a change in one reaches the other.
    const load = (): void => void reload().catch(() => undefined);
    load();
    window.addEventListener('cv:team-changed', load);
    return () => window.removeEventListener('cv:team-changed', load);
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
  design: 'Waiting for you: approve the design',
  security: 'Waiting for you: a serious security finding',
  done: 'Done',
  stopped: 'Stopped',
  failed: 'Stopped with a problem',
};

const STATUS_MARK: Partial<Record<TeamStage['status'], IconName>> = { done: 'check', failed: 'close', stopped: 'stop' };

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
        <span className={`chip ${run.state === 'done' ? (run.unfixed?.length ? 'bad' : run.untested ? 'warn' : 'ok') : run.state === 'failed' ? 'bad' : ''}`}>{run.state === 'done' && run.unfixed?.length ? 'Done, checks fail' : run.state === 'done' && run.untested ? 'Done, not tested' : STATE_LABEL[run.state]}</span>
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
              {STATUS_MARK[s.status] && <Ico name={STATUS_MARK[s.status]!} size={12} />}
              {s.label}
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
            {(info?.roles ?? []).filter((r) => r.id !== 'lead').map(({ id }) => {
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

      {run.checking && (
        <div className="trlive" role="status">
          <span className="who">Codeville · checking</span>
          Running the project's own checks…
        </div>
      )}

      {working && !ended && run.state !== 'pick' && (
        <div className="trlive">
          <span className="who" style={{ ['--c' as string]: working.color }}>{working.label} · working</span>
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
          {!!run.unfixed?.length && (
            <div className="cc err" role="alert">
              <b>The change broke checks the team could not fix</b>
              <div>{run.unfixed.join('. ')}</div>
              <div><i>Next</i>Ask the team to fix this, or go back to before this with the button below.</div>
            </div>
          )}
          {!!run.checks?.length && (
            <details>
              <summary className="trlabel">Checks Codeville ran ({run.checks.length})</summary>
              <ul className="trchecks">
                {run.checks.map((c, i) => (
                  <li key={i} className={c.status}><b>{c.kind} {c.status === 'pass' ? 'passed' : c.status === 'fail' ? 'failed' : 'could not run'}</b><span>{c.when}{c.what ? `: ${c.what}` : ''}</span></li>
                ))}
              </ul>
            </details>
          )}
          {!!run.learned?.length && <p className="small okmsg">Learned for next time: {run.learned.join('. ')}. <button className="lnk" onClick={openSkills}>See skills</button></p>}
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
          {run.checkpoint && <GoBack id={run.checkpoint} />}
        </div>
      )}
    </section>
  );
}

/** The Team page: who is on the team, what each may do, and this computer's settings for them. */
export function TeamPage({ onBack }: { onBack: () => void }): JSX.Element {
  const { info, run, save } = useTeam();
  const { root, openEditor } = useCv();
  // The agent being made or changed: null when the form is closed, 'new' for a new one.
  const formKey = `teampage:${root}`;
  const form = useKept<OwnAgent | 'new'>(formKey) ?? null;
  const setForm = (v: OwnAgent | 'new' | null): void => keep(formKey, v ?? undefined);
  const [removing, setRemoving] = useState('');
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
  const byKey = !!info?.engine.startsWith('key:');
  const ready = byKey || (link.claudeFound && link.signedIn);
  return (
    <div className="page" role="region" aria-label="Team">
      <header className="pagehead">
        <button className="btn ib" onClick={onBack} title="Back to the project (Esc)" aria-label="Back to the project"><Ico name="back" size={15} /></button>
        <h1>Team</h1>
        <span className={`chip ${ready ? 'ok' : 'bad'}`}>{ready ? `Ready on ${info?.engineLabel ?? 'Claude Code'}` : !link.claudeFound ? 'Claude Code is not installed' : 'Claude Code is not signed in'}</span>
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
            <label className="teamopt">
              <input id="team-approve-design" type="checkbox" checked={info.approveDesign} onChange={(e) => void act({ approveDesign: e.target.checked }, e.target.checked ? 'You will approve each design before code is written.' : 'The team will build without waiting for design approval.')} />
              <span><b>Approve the design before code is written.</b> When the Architect is called, the team waits for you before anyone changes a file.</span>
            </label>
            <label className="teamopt">
              <input id="team-auto-check" type="checkbox" checked={info.autoCheck} onChange={(e) => void act({ autoCheck: e.target.checked }, e.target.checked ? 'Codeville will check the code after each change.' : 'The team will not check its own work.')} />
              <span><b>Check and correct.</b> After the Developer works, Codeville runs the project's own type check, lint and tests. What the change broke goes straight back to the Developer.</span>
            </label>
            <label className="teamopt">
              <input id="team-build-skills" type="checkbox" checked={info.buildSkills} onChange={(e) => void act({ buildSkills: e.target.checked }, e.target.checked ? 'The first run in a project will build its skills.' : 'The team will not build skills by itself.')} />
              <span><b>Build this project's skills.</b> The first run in a project writes its first <button type="button" className="lnk" onClick={openSkills}>skills</button>.</span>
            </label>
            <div className="teamset">
              <label>
                <span>The team runs on</span>
                <select id="team-engine" value={info.engineSetting} onChange={(e) => void act({ engine: e.target.value }, 'Saved.')}>
                  <option value="auto">Automatic (Claude Code, else your key)</option>
                  {info.engines.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                  {info.engineSetting !== 'auto' && !info.engines.some((x) => x.id === info.engineSetting) && <option value={info.engineSetting}>{info.engineSetting.slice(4)} (no key)</option>}
                </select>
              </label>
              <label>
                <span>Fix rounds before it stops</span>
                <select id="team-fix-rounds" value={info.fixRounds} onChange={(e) => void act({ fixRounds: Number(e.target.value) }, 'Saved.')}>
                  {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
            <h2>Your own agents</h2>
            <p className="mut small">
              Add the specialist you miss. The Lead calls it when its line fits, or start a message with <code>@its-name</code> to give it the work directly.
            </p>
            {form ? (
              <AgentForm
                key={form === 'new' ? 'new' : form.id}
                agent={form === 'new' ? null : form}
                writer={info.engineLabel}
                onClose={(saved) => {
                  setForm(null);
                  if (saved) setMsg({ ok: true, text: `${saved.label} is on the team.` });
                }}
              />
            ) : (
              <button className="big ib" disabled={!root} onClick={() => setForm('new')}><Ico name="plus" size={14} /> Add an agent</button>
            )}
            <div className="teamgrid">
              {info.roles.filter((r) => r.own).map((r) => (
                <RoleCard
                  key={r.id} r={r} engines={info.engines} onSave={act}
                  onAllow={() => void api('/api/agents/allow', { path: root, name: r.own!.name, scope: r.own!.scope, commands: r.own!.commands })
                    .then(() => setMsg({ ok: true, text: `${r.label} can run its commands.` }))
                    .catch((e: unknown) => setMsg({ ok: false, text: problemOf(e).what }))
                    .finally(() => window.dispatchEvent(new Event('cv:team-changed')))}
                >
                  <button className="btn sm" onClick={() => setForm(r.own!)}>Edit or try</button>
                  {r.own!.scope === 'project' && <button className="btn sm" onClick={() => { onBack(); openEditor(r.own!.file); }}>Open the file</button>}
                  {removing === r.id ? (
                    <>
                      <button
                        className="btn sm"
                        onClick={() => {
                          setRemoving('');
                          api('/api/agents/remove', { path: root, name: r.own!.name, scope: r.own!.scope })
                            .then(() => setMsg({ ok: true, text: `${r.label} left the team.` }))
                            .catch((e: unknown) => setMsg({ ok: false, text: problemOf(e).what }))
                            .finally(() => window.dispatchEvent(new Event('cv:team-changed')));
                        }}
                      >
                        Delete its file
                      </button>
                      <button className="btn sm" onClick={() => setRemoving('')}>Keep</button>
                    </>
                  ) : (
                    <button className="btn sm" onClick={() => setRemoving(r.id)}>Remove</button>
                  )}
                </RoleCard>
              ))}
            </div>
            <h2>The team</h2>
            <div className="teamgrid">
              {info.roles.filter((r) => !r.own).map((r) => (
                <RoleCard key={r.id} r={r} engines={info.engines} onSave={act} />
              ))}
            </div>
            <h2>Rules Codeville enforces</h2>
            <ul className="pagenotes">
              <li>Each agent is started with its own tool list. The Lead, Product manager, Architect, UI and UX designer, Code reviewer and Security reviewer cannot change files at all.</li>
              <li>Before each agent works, Codeville takes a picture of the project. Afterwards it puts back any file that agent may not change: the Tester only test files, Deployment only build and CI files, your own agents only what you allowed, nobody .env files or the files that say who the agents are.</li>
              <li>No agent can run a shell. The Tester and Deployment can only run the project's own test and build commands, and your own agents only the exact commands you gave them. Commands in a file that came with the project wait until you allow them.</li>
              <li>Security always reviews changes that touch sign-in, payments, user input, uploaded files, secrets or packages, even when it is switched off here.</li>
              <li>Broken checks, failed tests and a Code reviewer's findings send the Developer back, up to the number of fix rounds above. Deployment commits the team's files only when the checks pass; you push.</li>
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

function RoleCard({ r, engines, onSave, onAllow, children }: { r: TeamRole; engines: TeamInfo['engines']; children?: ReactNode; onAllow?: () => void; onSave: (b: Record<string, unknown>, text: string) => Promise<void> }): JSX.Element {
  const [model, setModel] = useState(r.model);
  const [extra, setExtra] = useState(r.extra);
  const [engine, setEngine] = useState(r.engine);
  useEffect(() => {
    setEngine(r.engine);
    setModel(r.model);
    setExtra(r.extra);
  }, [r.model, r.extra, r.engine]);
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
      {r.own && (
        <p className="mut small">
          <b>Works:</b> {r.own.turn} the Developer{r.own.always ? ', on every request' : ''}{r.own.sendsBack ? '. Can send the Developer back' : ''}. <b>Call it:</b> <code>@{r.own.name}</code> · {r.own.scope === 'project' ? 'in this project' : 'in all your projects'}
        </p>
      )}
      {r.own?.undecided && <p className="small badmsg">Its file does not say what it may change, so it may only read. Press Edit to decide.</p>}
      {!!r.own?.commands.length && !r.own.commandsOk && (
        <div className="cc warn">
          <b>It wants to run {r.own.commands.length === 1 ? 'a command' : 'commands'} on this computer</b>
          <pre className="asked">{r.own.commands.join('\n')}</pre>
          <div>They come from its file, and you have not allowed them here. Until you do, it works without them.</div>
          <div className="mbtn"><button type="button" onClick={onAllow}>Allow {r.own.commands.length === 1 ? 'this command' : 'these commands'}</button></div>
        </div>
      )}
      {!!r.own?.commands.length && r.own.commandsOk && <p className="mut small"><b>Runs:</b> {r.own.commands.map((c, i) => <span key={c}>{i > 0 && ', '}<code>{c}</code></span>)}</p>}
      {!!r.own?.skills.length && <p className="mut small"><b>Reads first:</b> {r.own.skills.join(', ')}</p>}
      {children && <div className="aiprovacts">{children}</div>}
      <details>
        <summary>Instructions and model</summary>
        <pre className="trnote">{r.instructions}</pre>
        <form
          className="aiprovb"
          onSubmit={(e) => {
            e.preventDefault();
            void onSave({ roles: { [r.id]: { model, extra, engine } } }, `Saved the ${r.label}'s settings.`);
          }}
        >
          <label>
            <span>Runs on</span>
            <select id={`team-ai-${r.id}`} value={engine} onChange={(e) => setEngine(e.target.value)}>
              <option value="">Same as the team</option>
              {engines.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              {engine && !engines.some((x) => x.id === engine) && <option value={engine}>{engine.replace('key:', '')} (no key)</option>}
            </select>
          </label>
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
    <button className="ch team" aria-pressed={on} aria-label="Team" onClick={() => onChange(!on)} title={on ? 'Team is on: the Lead picks who works on your request' : 'Send to the team instead of one agent'}>
      <Ico name="team" size={13} /> <span>Team</span>
    </button>
  );
}

export const teamModels = (
  <datalist id="team-models">
    {['default', 'sonnet', 'opus', 'haiku'].map((m) => <option key={m} value={m} />)}
  </datalist>
);
