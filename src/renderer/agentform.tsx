/** Making or changing one of the person's own agents: what it does, which commands and skills it has, and a trial before
 * it joins. AI can fill the form from a sentence; the person always saves it. */
import { useEffect, useState } from 'react';
import type { OwnAgent } from '../shared/types.js';
import { api } from './api.js';
import { AGENT_HINTS, AGENT_PARTS, Instructions, LiveLine, TryRow, Trouble, keep, keptAt, problemOf, useKept, type Problem } from './guide.js';
import { Ico } from './icons.js';
import { Md } from './md.js';
import { useCv } from './state.js';

type Draft = Pick<OwnAgent, 'label' | 'description' | 'body' | 'may' | 'turn' | 'checks' | 'sendsBack' | 'always' | 'color' | 'commands' | 'skills'>;
interface Answer {
  agents: OwnAgent[];
  /** Commands of the project that an agent could be given. */
  scripts: string[];
  starters: (Partial<Draft> & { name: string; label: string })[];
  saved?: OwnAgent;
  draft?: Partial<Draft> & { example?: string };
  told?: { prompt: string; may: string };
  answer?: string;
}
/** What is in the form, kept while the person looks at something else. */
interface Form {
  d: Draft;
  commands: string;
  scope: OwnAgent['scope'];
  idea: string;
  task: string;
  busy: string;
  err: Problem | null;
  answer: string;
}

const EMPTY: Draft = { label: '', description: '', body: '', may: 'read', turn: 'after', checks: false, sendsBack: false, always: false, color: '#4dd6c1', commands: [], skills: [] };
const COLORS = ['#4dd6c1', '#f78fb3', '#c5a3ff', '#ffb86b', '#8fd16f', '#6fb7ff', '#ff8f70', '#e0d06b'];
const MAY: { id: OwnAgent['may']; name: string; about: string }[] = [
  { id: 'read', name: 'Nothing', about: 'It reads and gives advice' },
  { id: 'tests', name: 'Test files', about: 'It writes and changes tests' },
  { id: 'build', name: 'Docs and build files', about: 'README, CI, release files' },
  { id: 'code', name: 'Project files', about: 'All code, except .env files' },
];

export function AgentForm({ agent, writer, onClose }: { agent: OwnAgent | null; writer: string; onClose: (saved?: OwnAgent) => void }): JSX.Element {
  const { root } = useCv();
  const key = `agentform:${root}:${agent?.id ?? ''}`;
  const [start] = useState<Form>(() => ({ d: agent ?? EMPTY, commands: (agent?.commands ?? []).join('\n'), scope: agent?.scope ?? 'project', idea: '', task: '', busy: '', err: null, answer: '' }));
  const f = useKept<Form>(key) ?? start;
  const { d, scope, idea, task, busy, err, answer } = f;
  const set = (p: Partial<Form>): void => keep(key, { ...(keptAt<Form>(key) ?? start), ...p });
  const put = (p: Partial<Draft>): void => set({ d: { ...(keptAt<Form>(key) ?? start).d, ...p } });
  const [starters, setStarters] = useState<Answer['starters']>([]);
  const [skills, setSkills] = useState<{ name: string; description: string }[]>([]);
  const [scripts, setScripts] = useState<string[]>([]);
  const [told, setTold] = useState('');

  useEffect(() => {
    void api<Answer>('/api/agents', { path: root }).then((r) => { if (!agent) setStarters(r.starters); setScripts(r.scripts); }).catch(() => undefined);
    void api<{ skills: { name: string; description: string }[] }>('/api/skills', { path: root }).then((r) => setSkills(r.skills)).catch(() => undefined);
  }, [agent, root]);

  useEffect(() => void document.querySelector('.agentform')?.scrollIntoView({ block: 'start' }), []);

  const lines = f.commands.split('\n').map((x) => x.trim()).filter(Boolean);
  const whole = { ...d, name: agent?.name ?? '', commands: lines };
  const ask = async (what: string, path: string, body: Record<string, unknown>): Promise<Answer | null> => {
    set({ busy: what, err: null });
    try {
      const r = await api<Answer>(path, { path: root, ...body });
      if (keptAt(key)) set({ busy: '' });
      return keptAt(key) ? r : null; // cancelled in the meantime
    } catch (e) {
      if (keptAt(key)) set({ busy: '', err: problemOf(e) });
      return null;
    }
  };
  const write = async (): Promise<void> => {
    const r = await ask('write', '/api/agents/draft', { idea });
    if (!r?.draft) return;
    const { example, ...draft } = r.draft;
    set({ d: { ...EMPTY, ...draft, color: draft.color || d.color }, commands: (draft.commands ?? []).join('\n'), task: example ?? '', answer: '' });
  };
  const tryIt = async (): Promise<void> => {
    set({ answer: '' });
    const r = await ask('try', '/api/agents/try', { agent: whole, task });
    if (r?.answer) set({ answer: r.answer });
  };
  const show = async (): Promise<void> => {
    const r = await ask('told', '/api/agents/preview', { agent: whole });
    setTold(r?.told?.prompt ?? '');
  };
  const close = (saved?: OwnAgent): void => {
    keep(key, undefined);
    onClose(saved);
  };
  const save = async (): Promise<void> => {
    // The name in the file stays the same when the shown name changes, so @name keeps working.
    const r = await ask('save', '/api/agents/save', { scope, name: agent?.name ?? '', agent: whole });
    if (r?.saved) {
      window.dispatchEvent(new Event('cv:team-changed'));
      close(r.saved);
    }
  };

  return (
    <form className="agentform" aria-label={agent ? `Edit ${agent.label}` : 'New agent'} onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === 'Escape') e.stopPropagation(); /* it would close the page and lose what was typed */ }}>
      <h3>{agent ? `Edit ${agent.label}` : 'New agent'}</h3>
      {!agent && (
        <>
          <div>
            <label htmlFor="agent-idea"><span>Describe who you need, and AI fills in the rest</span></label>
            <div className="idea">
              <input
                id="agent-idea" type="text" value={idea} placeholder="Someone who makes sure every page works on a phone" onChange={(e) => set({ idea: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault(); // Enter here asks AI; it does not save a half-filled form
                  if (idea.trim() && !busy) void write();
                }}
              />
              <button type="button" className="big ib" disabled={!!busy || !idea.trim()} onClick={() => void write()} title={`${writer} reads the project and writes a draft. It changes no files.`}>
                <Ico name="sparkle" size={14} /> {busy === 'write' ? 'Writing…' : 'Write it'}
              </button>
            </div>
          </div>
          <div>
            <small>Or start from one of these</small>
            <div className="chips">
              {starters.map((s) => <button key={s.name} type="button" className="btn sm" onClick={() => set({ err: null, commands: '', answer: '', d: { ...EMPTY, ...s, color: d.color } })}>{s.label}</button>)}
            </div>
          </div>
        </>
      )}
      <div className="two">
        <label><span>Name</span><input id="agent-label" type="text" maxLength={40} required value={d.label} placeholder="Phone tester" onChange={(e) => put({ label: e.target.value })} /></label>
        <div role="group" aria-label="Colour">
          <label><span>Colour</span></label>
          <div className="swatches">
            {COLORS.map((c) => <button key={c} type="button" aria-label={c} aria-pressed={d.color === c} style={{ ['--c' as string]: c }} onClick={() => put({ color: c })} />)}
          </div>
        </div>
      </div>
      <label>
        <span>Call it when</span>
        <input id="agent-when" type="text" maxLength={500} required value={d.description} placeholder="A page or a form changes." onChange={(e) => put({ description: e.target.value })} />
      </label>
      <Instructions id="agent-body" label="What it should do" value={d.body} onChange={(v) => put({ body: v })} parts={AGENT_PARTS} hints={AGENT_HINTS} placeholder={'Check the changed pages at 360 px wide.\n- Nothing scrolls sideways.\n- Buttons are big enough to tap.'} />
      <fieldset>
        <legend>What it may change <small>Codeville puts back anything else.</small></legend>
        <div className="opts">
          {MAY.map((m) => (
            <label key={m.id} className={`opt ${d.may === m.id ? 'on' : ''}`}>
              <input id={`agent-may-${m.id}`} type="radio" name="agent-may" checked={d.may === m.id} onChange={() => put({ may: m.id, ...(m.id === 'read' ? {} : { sendsBack: false }) })} />
              <span>{m.name}<small>{m.about}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="agent-commands"><span>Commands it may run <small>One on each line. It can run exactly these and nothing else. Saving allows them on this computer.</small></span></label>
        <textarea id="agent-commands" className="code" rows={Math.min(6, Math.max(2, lines.length + 1))} spellCheck={false} value={f.commands} placeholder="npm run check:phone" onChange={(e) => set({ commands: e.target.value })} />
        {scripts.some((x) => !lines.includes(x)) && (
          <div className="chips" role="group" aria-label="Commands of this project">
            {scripts.filter((x) => !lines.includes(x)).map((x) => <button key={x} type="button" className="btn sm ib" onClick={() => set({ commands: [...lines, x].join('\n') })}><Ico name="plus" size={12} /> {x}</button>)}
          </div>
        )}
      </div>
      {skills.length > 0 && (
        <fieldset>
          <legend>Skills it always reads first <small>It can still open the others when they fit.</small></legend>
          <div className="chips">
            {skills.map((k) => {
              const on = d.skills.includes(k.name);
              return <button key={k.name} type="button" className="btn sm ib" aria-pressed={on} title={k.description} onClick={() => put({ skills: on ? d.skills.filter((x) => x !== k.name) : [...d.skills, k.name].slice(-10) })}>{on && <Ico name="check" size={12} />} {k.name}</button>;
            })}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend>How it works with the team</legend>
        <div className="opts">
          {(['before', 'after'] as const).map((t) => (
            <label key={t} className={`opt ${d.turn === t ? 'on' : ''}`}>
              <input id={`agent-turn-${t}`} type="radio" name="agent-turn" checked={d.turn === t} onChange={() => put({ turn: t })} />
              <span>{t === 'before' ? 'Before the Developer' : 'After the Developer'}<small>{t === 'before' ? 'It plans or advises' : 'It checks or polishes'}</small></span>
            </label>
          ))}
          <label className={`opt ${d.always ? 'on' : ''}`}>
            <input id="agent-always" type="checkbox" checked={d.always} onChange={(e) => put({ always: e.target.checked })} />
            <span>On every request<small>Otherwise the Lead decides</small></span>
          </label>
          <label className={`opt ${d.checks ? 'on' : ''}`}>
            <input id="agent-checks" type="checkbox" checked={d.checks} onChange={(e) => put({ checks: e.target.checked })} />
            <span>May run the project's checks<small>Its tests, lint and build only</small></span>
          </label>
          {d.may === 'read' && (
            <label className={`opt ${d.sendsBack ? 'on' : ''}`}>
              <input id="agent-back" type="checkbox" checked={d.sendsBack} onChange={(e) => put({ sendsBack: e.target.checked })} />
              <span>May send the Developer back<small>When something must be fixed</small></span>
            </label>
          )}
        </div>
      </fieldset>
      {!agent && (
        <fieldset>
          <legend>Where to keep it</legend>
          <div className="opts">
            <label className={`opt ${scope === 'project' ? 'on' : ''}`}><input id="agent-scope-project" type="radio" name="agent-scope" checked={scope === 'project'} onChange={() => set({ scope: 'project' })} /><span>This project<small>In .claude/agents. Commit it to share it</small></span></label>
            <label className={`opt ${scope === 'mine' ? 'on' : ''}`}><input id="agent-scope-mine" type="radio" name="agent-scope" checked={scope === 'mine'} onChange={() => set({ scope: 'mine' })} /><span>All my projects<small>Only on this computer</small></span></label>
          </div>
        </fieldset>
      )}
      <section className="trial" aria-label="See how it works">
        <h4>See how it works before you save it</h4>
        <p className="mut small">Give it a request. It answers the way it would on the team, but in a trial it only reads: no file changes and no command runs. It uses your {writer}.</p>
        <TryRow id="agent-try" task={task} onTask={(v) => set({ task: v })} busy={busy === 'try'} disabled={!!busy || !d.body.trim() || !d.description.trim()} onTry={() => void tryIt()} placeholder="Check the sign-up page" />
        {(busy === 'try' || busy === 'write') && <LiveLine kind="agents" />}
        {answer && <div className="trialout"><Md text={answer} /></div>}
        <details onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) void show(); }}>
          <summary>What it is told, word for word</summary>
          {told ? <pre className="told">{told}</pre> : <p className="mut small">Fill in what it does and when to call it first.</p>}
        </details>
      </section>
      <Trouble problem={err} />
      <div className="mbtn">
        <button type="submit" className="big" disabled={!!busy}>{busy === 'save' ? 'Saving…' : agent ? 'Save' : 'Add to the team'}</button>
        <button type="button" className="btn" onClick={() => close()}>Cancel</button>
      </div>
    </form>
  );
}
