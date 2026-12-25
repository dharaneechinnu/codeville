/** The Skills page: short guides that tell the agents how to work in this project. Codeville makes the first ones from
 * facts, an agent can write more after reading the code, the team adds its lessons, and people can add their own or copy
 * some from a git repository. They live in the project's .claude/skills folder. */
import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Trouble, keep, problemOf, useKept, type Problem } from './guide.js';
import { Ico } from './icons.js';
import { Md } from './md.js';
import { SkillForm } from './skillform.js';
import { useCv } from './state.js';

interface Skill {
  name: string;
  description: string;
  body: string;
  file: string;
  madeBy: 'facts' | 'ai' | 'lessons' | 'you';
  edited: boolean;
}

interface Offer {
  name: string;
  description: string;
  files: number;
  here: boolean;
}

interface SkillsInfo {
  skills: Skill[];
  writing: { working: boolean; problem: Problem | null; written: string[]; kept: string[] };
  engine: string;
  written?: string[];
  kept?: string[];
  offered?: Offer[];
  added?: string[];
}

const MADE: Record<Skill['madeBy'], string> = { facts: 'From the project', ai: 'Written by AI', lessons: 'Learned by the team', you: 'Yours' };

/** Opens the Skills page (App listens for this). */
export function openSkills(): void {
  window.dispatchEvent(new CustomEvent('cv:open-skills'));
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

export function SkillsPage({ onBack }: { onBack: () => void }): JSX.Element {
  const { root, openEditor } = useCv();
  const [info, setInfo] = useState<SkillsInfo | null>(null);
  const [err, setErr] = useState<Problem | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [url, setUrl] = useState('');
  const [offer, setOffer] = useState<Offer[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  // The name of the skill in the form; empty for a new one.
  const formKey = `skillpage:${root}`;
  const form = useKept<string>(formKey);
  const setForm = (name: string | undefined): void => keep(formKey, name);
  const [removing, setRemoving] = useState('');

  const call = useCallback(
    async (what: string, path: string, body: Record<string, unknown> = {}): Promise<SkillsInfo | null> => {
      setBusy(what);
      setErr(null);
      setMsg('');
      try {
        const r = await api<SkillsInfo>(path, { path: root, ...body });
        setInfo(r);
        return r;
      } catch (e) {
        setErr(problemOf(e));
        return null;
      } finally {
        setBusy('');
      }
    },
    [root],
  );
  useEffect(() => {
    if (root) void call('load', '/api/skills');
  }, [root, call]);

  // While an agent writes, ask how it goes.
  const working = info?.writing.working ?? false;
  useEffect(() => {
    if (!working) return;
    const t = window.setInterval(() => {
      void api<SkillsInfo>('/api/skills', { path: root }).then((r) => {
        setInfo(r);
        if (!r.writing.working && !r.writing.problem) setMsg(`${count(r.writing.written.length, 'skill')} written.${r.writing.kept.length ? ` ${count(r.writing.kept.length, 'skill')} you edited stayed as they are.` : ''}`);
      }).catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(t);
  }, [working, root]);

  const build = async (): Promise<void> => {
    const r = await call('build', '/api/skills/build');
    if (r) setMsg(`${count(r.written?.length ?? 0, 'skill')} up to date.${r.kept?.length ? ` You edited ${r.kept.join(', ')}, so it stayed as it is.` : ''}`);
  };
  const look = async (): Promise<void> => {
    const r = await call('look', '/api/skills/from', { url });
    if (r?.offered) {
      setOffer(r.offered);
      setPicked([]);
    }
  };
  const add = async (): Promise<void> => {
    const r = await call('add', '/api/skills/from', { url, names: picked });
    if (r) {
      setMsg(`Added ${r.added?.join(', ') || 'nothing new'}.`);
      setOffer(null);
      setUrl('');
    }
  };
  const problem = err ?? (info && !working ? info.writing.problem : null);

  return (
    <div className="page" role="region" aria-label="Skills">
      <header className="pagehead">
        <button className="btn ib" onClick={onBack} title="Back to the project (Esc)" aria-label="Back to the project"><Ico name="back" size={15} /></button>
        <h1>Skills</h1>
        {info && <span className="chip">{count(info.skills.length, 'skill')} in this project</span>}
        <span className="sp" />
        {msg && <span className="small okmsg" role="status">{msg}</span>}
      </header>
      <div className="pagebody">
        <p className="pagelead">
          A skill is a short guide to <b>this project</b> that every agent reads when it fits the job: the Chat and the whole team. They are
          files in <code>.claude/skills</code>, so commit them to share them. A skill you edit is never written over.
        </p>
        <Trouble problem={problem} />

        {form !== undefined && info && (
          <SkillForm
            key={form}
            skill={info.skills.find((x) => x.name === form) ?? null}
            writer={info.engine}
            onClose={() => setForm(undefined)}
            onSaved={(name, r) => {
              setForm(undefined);
              setInfo(r as SkillsInfo);
              setMsg(`${name} is ready. Agents open it when it fits, or type /${name} in the Chat.`);
            }}
          />
        )}
        <div className="skmake" hidden={form !== undefined}>
          <section>
            <b>Make one yourself</b>
            <p>Say how a job is done here, with help on each part. Then see what an agent does with it before you save.</p>
            <button className="big ib" disabled={!info} onClick={() => setForm('')}><Ico name="plus" size={14} /> New skill</button>
          </section>
          <section>
            <b>From the project</b>
            <p>Its commands, layout and tests. Instant, no AI. The team does this by itself on its first run.</p>
            <button className="btn ib" disabled={!!busy} onClick={() => void build()}><Ico name="refresh" size={14} /> {busy === 'build' ? 'Reading…' : 'Build skills'}</button>
          </section>
          <section>
            <b>Written by AI</b>
            <p>{info?.engine ?? 'Your AI'} reads the code and writes how things are done here. It changes no code. It uses your account or key.</p>
            <button className="btn ib" disabled={!!busy || working} onClick={() => void call('write', '/api/skills/write')}><Ico name="sparkle" size={14} /> {working ? 'Reading the code…' : 'Write skills'}</button>
          </section>
          <section>
            <b>From a repository</b>
            <p>Copy skills other people wrote. Read them first: agents follow what they say.</p>
            <form className="pathform" onSubmit={(e) => { e.preventDefault(); void look(); }}>
              <input id="skills-url" value={url} onChange={(e) => { setUrl(e.target.value); setOffer(null); }} placeholder="owner/name or https://…" aria-label="Skills repository" spellCheck={false} />
              <button className="btn" type="submit" disabled={!!busy || !url.trim()}>{busy === 'look' ? 'Looking…' : 'Look'}</button>
            </form>
          </section>
        </div>

        {offer && (
          <section aria-label="Skills in that repository">
            <h2>In that repository</h2>
            <ul className="trpick skoffer">
              {offer.map((o) => (
                <li key={o.name}>
                  <label className={`trchoice ${picked.includes(o.name) ? 'on' : ''} ${o.here ? 'locked' : ''}`}>
                    <input id={`skill-pick-${o.name}`} type="checkbox" disabled={o.here} checked={picked.includes(o.name)} onChange={() => setPicked((l) => (l.includes(o.name) ? l.filter((x) => x !== o.name) : [...l, o.name]))} />
                    <b>{o.name}</b>
                    <span>{o.here ? 'Already here. ' : ''}{o.description}{o.files > 0 ? ` Brings ${count(o.files, 'more file')}, which may be scripts.` : ''}</span>
                  </label>
                </li>
              ))}
            </ul>
            <button className="big" disabled={!picked.length || !!busy} onClick={() => void add()}>{busy === 'add' ? 'Copying…' : `Add ${picked.length || ''}`}</button>
          </section>
        )}

        <h2>In this project</h2>
        {info && info.skills.length === 0 && <p className="mut">None yet. Press Build skills to make the first ones.</p>}
        <div className="teamgrid">
          {info?.skills.map((s) => (
            <section key={s.name} className="teamrole" aria-label={s.name}>
              <div className="trrh">
                <b>{s.name}</b>
                <span className="chip">{MADE[s.madeBy]}{s.edited ? ', edited by you' : ''}</span>
              </div>
              <p>{s.description || <span className="badmsg">No description, so agents may not know when to use it.</span>}</p>
              <details>
                <summary>Read it</summary>
                <div className="skbody"><Md text={s.body} /></div>
              </details>
              <div className="aiprovacts">
                <button className="btn sm" onClick={() => { onBack(); window.dispatchEvent(new CustomEvent('cv:draft', { detail: `/${s.name} ` })); }} title={`Puts /${s.name} in the message box`}>Use in the Chat</button>
                <button className="btn sm" onClick={() => setForm(s.name)}>Edit or try</button>
                <button className="btn sm" onClick={() => { onBack(); openEditor(s.file); }}>Open the file</button>
                {removing === s.name ? (
                  <>
                    <button className="btn sm" onClick={() => { setRemoving(''); void call('remove', '/api/skills/remove', { name: s.name }); }}>Delete the files</button>
                    <button className="btn sm" onClick={() => setRemoving('')}>Keep</button>
                  </>
                ) : (
                  <button className="btn sm" onClick={() => setRemoving(s.name)}>Remove</button>
                )}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
