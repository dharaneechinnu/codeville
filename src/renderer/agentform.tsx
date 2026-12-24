/** Making or changing one of the person's own agents. AI can fill the form from a sentence; the person always saves it. */
import { useEffect, useState } from 'react';
import type { OwnAgent } from '../shared/types.js';
import { api } from './api.js';
import { Ico } from './icons.js';
import { useCv } from './state.js';

type Draft = Pick<OwnAgent, 'label' | 'description' | 'body' | 'may' | 'turn' | 'checks' | 'sendsBack' | 'always' | 'color'>;
interface Answer {
  agents: OwnAgent[];
  starters: (Partial<Draft> & { name: string; label: string })[];
  saved?: OwnAgent;
  draft?: Partial<Draft>;
}
interface Problem {
  what: string;
  why?: string[];
  next: string;
}

const EMPTY: Draft = { label: '', description: '', body: '', may: 'read', turn: 'after', checks: false, sendsBack: false, always: false, color: '#4dd6c1' };
const COLORS = ['#4dd6c1', '#f78fb3', '#c5a3ff', '#ffb86b', '#8fd16f', '#6fb7ff', '#ff8f70', '#e0d06b'];
const MAY: { id: OwnAgent['may']; name: string; about: string }[] = [
  { id: 'read', name: 'Nothing', about: 'It reads and gives advice' },
  { id: 'tests', name: 'Test files', about: 'It writes and changes tests' },
  { id: 'build', name: 'Docs and build files', about: 'README, CI, release files' },
  { id: 'code', name: 'Project files', about: 'All code, except .env files' },
];

export function AgentForm({ agent, writer, onClose }: { agent: OwnAgent | null; writer: string; onClose: (saved?: OwnAgent) => void }): JSX.Element {
  const { root } = useCv();
  const [d, setD] = useState<Draft>(agent ?? EMPTY);
  const [scope, setScope] = useState<OwnAgent['scope']>(agent?.scope ?? 'project');
  const [idea, setIdea] = useState('');
  const [starters, setStarters] = useState<Answer['starters']>([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState<Problem | null>(null);
  const put = (p: Partial<Draft>): void => setD((now) => ({ ...now, ...p }));

  useEffect(() => {
    if (!agent) void api<Answer>('/api/agents', { path: root }).then((r) => setStarters(r.starters)).catch(() => undefined);
  }, [agent, root]);

  const ask = async (what: string, path: string, body: Record<string, unknown>): Promise<Answer | null> => {
    setBusy(what);
    setErr(null);
    try {
      return await api<Answer>(path, { path: root, ...body });
    } catch (e) {
      setErr((e as { problem?: Problem }).problem ?? { what: e instanceof Error ? e.message : 'That did not work', next: 'Try again.' });
      return null;
    } finally {
      setBusy('');
    }
  };
  const write = async (): Promise<void> => {
    const r = await ask('write', '/api/agents/draft', { idea });
    if (r?.draft) setD({ ...EMPTY, ...r.draft, color: r.draft.color || d.color });
  };
  const save = async (): Promise<void> => {
    // The name in the file stays the same when the shown name changes, so @name keeps working.
    const r = await ask('save', '/api/agents/save', { scope, name: agent?.name ?? '', agent: { ...d, name: agent?.name ?? '' } });
    if (r?.saved) {
      window.dispatchEvent(new Event('cv:team-changed'));
      onClose(r.saved);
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
                id="agent-idea" type="text" value={idea} placeholder="Someone who makes sure every page works on a phone" onChange={(e) => setIdea(e.target.value)}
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
              {starters.map((s) => <button key={s.name} type="button" className="btn sm" onClick={() => { setErr(null); setD({ ...EMPTY, ...s, color: d.color }); }}>{s.label}</button>)}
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
      <label>
        <span>What it should do</span>
        <textarea id="agent-body" rows={8} required value={d.body} placeholder={'Check the changed pages at 360 px wide.\n- Nothing scrolls sideways.\n- Buttons are big enough to tap.'} onChange={(e) => put({ body: e.target.value })} />
      </label>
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
            <label className={`opt ${scope === 'project' ? 'on' : ''}`}><input id="agent-scope-project" type="radio" name="agent-scope" checked={scope === 'project'} onChange={() => setScope('project')} /><span>This project<small>In .claude/agents. Commit it to share it</small></span></label>
            <label className={`opt ${scope === 'mine' ? 'on' : ''}`}><input id="agent-scope-mine" type="radio" name="agent-scope" checked={scope === 'mine'} onChange={() => setScope('mine')} /><span>All my projects<small>Only on this computer</small></span></label>
          </div>
        </fieldset>
      )}
      {err && (
        <div className="cc err" role="alert">
          <b>{err.what}</b>
          {!!err.why?.length && <div><i>Why</i>{err.why.join('. ')}</div>}
          <div><i>Next</i>{err.next}</div>
        </div>
      )}
      <div className="mbtn">
        <button type="submit" className="big" disabled={!!busy}>{busy === 'save' ? 'Saving…' : agent ? 'Save' : 'Add to the team'}</button>
        <button type="button" className="btn" onClick={() => onClose()}>Cancel</button>
      </div>
    </form>
  );
}
