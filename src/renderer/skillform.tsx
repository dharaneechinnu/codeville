/** Making or changing one skill, step by step, and seeing how an agent will use it before it is saved. */
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { Instructions, LiveLine, SKILL_HINTS, SKILL_PARTS, TryRow, Trouble, keep, keptAt, problemOf, useKept, type Problem } from './guide.js';
import { Ico } from './icons.js';
import { Md } from './md.js';
import { useCv } from './state.js';

export interface SkillText {
  name: string;
  description: string;
  body: string;
}
interface Trial {
  /** Whether an agent would open it for that request, judged by its name and line alone. Null: the answer was plain text. */
  opened: boolean | null;
  also: string[];
  why: string;
  steps: string[];
  unclear: string[];
  text: string;
}
interface Form extends SkillText {
  idea: string;
  task: string;
  busy: string;
  err: Problem | null;
  trial: Trial | null;
}
interface Answer {
  saved?: SkillText;
  draft?: SkillText & { example: string };
  trial?: Trial;
}

const STARTERS: (SkillText & { label: string })[] = [
  { label: 'Add a page', name: 'add-a-page', description: 'Adding a page or a screen. Use when people need a new place in the app.', body: '## Steps\n1. Copy the page that is most like it.\n2. Add it to the menu and the routes.\n3. Write its empty, loading and error states.\n\n## Copy from\n- `src/pages/`\n\n## Rules\n- Always use the shared buttons and colours.\n- Never call the server from a page directly.\n\n## Check\n- Open the page on a phone width and with the keyboard only.' },
  { label: 'Add an endpoint', name: 'add-an-endpoint', description: 'Adding something the server can do. Use when a screen needs new data or a new action.', body: '## Steps\n1. Add the route next to the ones of the same feature.\n2. Check the input before anything else happens.\n3. Write a test for the normal case and for bad input.\n\n## Copy from\n- `server/`\n\n## Rules\n- Always check who is asking.\n- Never send back more fields than the screen needs.\n\n## Check\n- Run the tests of the server.' },
  { label: 'Fix a bug', name: 'fix-a-bug', description: 'Fixing something that is broken. Use when a person reports a mistake or a test fails.', body: '## Steps\n1. Write a test that fails because of the bug.\n2. Find the cause, not only the place where it shows.\n3. Make the smallest change that fixes it.\n\n## Rules\n- Never weaken a test to make it pass.\n- Always look for the same mistake in similar code.\n\n## Check\n- The new test passes, and all the others still do.' },
  { label: 'How we write text', name: 'write-text', description: 'Words people read: buttons, messages and empty screens. Use when any of them is added or changed.', body: '## Rules\n- Always say what happened and what to do next.\n- Never use words only a developer knows.\n- Buttons start with a verb.\n\n## Copy from\n- `README.md`\n\n## Check\n- Read it aloud. It should sound like a person.' },
];
const slug = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);

export function SkillForm({ skill, writer, onClose, onSaved }: { skill: SkillText | null; writer: string; onClose: () => void; onSaved: (name: string, answer: unknown) => void }): JSX.Element {
  const { root } = useCv();
  const key = `skillform:${root}:${skill?.name ?? ''}`;
  const [start] = useState<Form>(() => ({ name: skill?.name ?? '', description: skill?.description ?? '', body: skill?.body ?? '', idea: '', task: '', busy: '', err: null, trial: null }));
  const f = useKept<Form>(key) ?? start;
  const { name, description, body, idea, task, busy, err, trial } = f;
  const set = (p: Partial<Form>): void => keep(key, { ...(keptAt<Form>(key) ?? start), ...p });
  useEffect(() => {
    void document.querySelector('.skillform')?.scrollIntoView({ block: 'start' });
    document.getElementById(skill ? 'skill-when' : 'skill-idea')?.focus({ preventScroll: true });
  }, [skill]);

  const ask = async (what: string, path: string, more: Record<string, unknown>): Promise<Answer | null> => {
    set({ busy: what, err: null });
    try {
      const r = await api<Answer>(path, { path: root, ...more });
      if (keptAt(key)) set({ busy: '' });
      return keptAt(key) ? r : null; // cancelled in the meantime
    } catch (e) {
      if (keptAt(key)) set({ busy: '', err: problemOf(e) });
      return null;
    }
  };
  const text = { name: slug(name), description, body, replaces: skill?.name ?? '' };
  const write = async (): Promise<void> => {
    const r = await ask('write', '/api/skills/draft', { idea });
    if (r?.draft) set({ name: r.draft.name, description: r.draft.description, body: r.draft.body, task: r.draft.example, trial: null });
  };
  const tryIt = async (): Promise<void> => {
    set({ trial: null });
    const r = await ask('try', '/api/skills/try', { ...text, task });
    if (r?.trial) set({ trial: r.trial });
  };
  const close = (): void => {
    keep(key, undefined);
    onClose();
  };
  const save = async (): Promise<void> => {
    const r = await ask('save', '/api/skills/save', text);
    if (!r?.saved) return;
    keep(key, undefined);
    onSaved(r.saved.name, r);
  };
  const says = /\b(use|when|before|after|whenever|for)\b/i.test(description);

  return (
    <form className="agentform skillform" aria-label={skill ? `Edit ${skill.name}` : 'New skill'} onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === 'Escape') e.stopPropagation(); /* it would close the page and lose what was typed */ }}>
      <h3>{skill ? `Edit ${skill.name}` : 'New skill'}</h3>
      {!skill && (
        <>
          <div>
            <label htmlFor="skill-idea"><span>Which job should agents do your way? Describe it, and AI writes a first version</span></label>
            <div className="idea">
              <input
                id="skill-idea" type="text" value={idea} placeholder="Adding a page: the layout, the menu entry and its test" onChange={(e) => set({ idea: e.target.value })}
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
            {busy === 'write' && <LiveLine kind="skills" />}
          </div>
          <div>
            <small>Or start from one of these, and change it to fit</small>
            <div className="chips">
              {STARTERS.map(({ label, ...s }) => <button key={label} type="button" className="btn sm" onClick={() => set({ ...s, err: null, trial: null })}>{label}</button>)}
            </div>
          </div>
        </>
      )}
      <label>
        <span>Name <small>Type /{slug(name) || 'name'} in the Chat to use it.</small></span>
        <input id="skill-name" type="text" maxLength={64} required spellCheck={false} value={name} placeholder="add-a-page" onChange={(e) => set({ name: e.target.value })} onBlur={() => set({ name: slug(name) })} />
      </label>
      <div>
        <label htmlFor="skill-when"><span>What it covers, and when to use it</span></label>
        <input id="skill-when" type="text" maxLength={1000} required value={description} placeholder="Adding a page. Use when a new screen is needed." onChange={(e) => set({ description: e.target.value })} aria-describedby="skill-when-about" />
        <p id="skill-when-about" className="mut small">{description.trim() && !says ? 'Say when to use it, too. ' : ''}Agents see only the name and this line until they open the skill, so this line decides whether they do.</p>
      </div>
      <Instructions id="skill-body" label="How to do it here" value={body} onChange={(v) => set({ body: v })} parts={SKILL_PARTS} hints={SKILL_HINTS} placeholder={'## Steps\n1. Copy src/pages/Cart.tsx.\n2. Add the page to src/routes.ts.'} rows={12} />
      <section className="trial" aria-label="See how it works">
        <h4>See how it works before you save it</h4>
        <p className="mut small">Give it a request, the way you would type it in the Chat. An agent on your {writer} first decides whether it would open this skill, then says what it would do. Nothing is changed.</p>
        <TryRow id="skill-try" task={task} onTask={(v) => set({ task: v })} busy={busy === 'try'} disabled={!!busy || !description.trim() || !body.trim()} onTry={() => void tryIt()} placeholder="Add a page with all my orders" />
        {busy === 'try' && <LiveLine kind="skills" />}
        {trial && (
          <div className="trialout" role="status">
            {trial.opened !== null && (
              <p className={`verdict ${trial.opened ? 'ok' : 'warn'}`}>
                <Ico name={trial.opened ? 'check' : 'warn'} size={15} />
                <span><b>{trial.opened ? 'An agent would open this skill.' : 'An agent would not open this skill for that request.'}</b> {trial.why}{!trial.opened && ' Change the line that says when to use it.'}{trial.also.length > 0 && ` It would ${trial.opened ? 'also ' : ''}open ${trial.also.join(', ')}.`}</span>
              </p>
            )}
            {trial.steps.length > 0 && <><h5>What it would do</h5><ol>{trial.steps.map((s, i) => <li key={i}><Md text={s} /></li>)}</ol></>}
            {trial.unclear.length > 0 && <><h5>What the skill leaves open</h5><ul>{trial.unclear.map((s, i) => <li key={i}><Md text={s} /></li>)}</ul></>}
            {trial.opened !== null && !trial.unclear.length && <p className="mut small">It found nothing missing in the skill.</p>}
            {trial.text && <Md text={trial.text} />}
          </div>
        )}
      </section>
      <Trouble problem={err} />
      <div className="mbtn">
        <button type="submit" className="big" disabled={!!busy}>{busy === 'save' ? 'Saving…' : skill ? 'Save' : 'Add the skill'}</button>
        <button type="button" className="btn" onClick={close}>Cancel</button>
      </div>
    </form>
  );
}
