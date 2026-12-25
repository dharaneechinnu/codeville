/** Settings: how the person works, what the window looks like, the tools of this computer, and the server. */
import { useEffect, useState } from 'react';
import type { Me } from '../shared/types.js';
import { api, bridge, inEditor } from './api.js';
import { HandoffPrefs } from './handoff.js';
import { Ico, type IconName } from './icons.js';
import { shortcuts } from './keymap.js';
import { useWay, way, type Mode } from './mode.js';
import { Helps, setUp, SetupCard, useSetup, type SetupKind } from './setup.js';
import { problemOf, useCv } from './state.js';
import { ThemePick } from './theme.js';
import { prefs, say, sayError, usePrefs, type Prefs } from './work.js';

/** The names of the commands with a shortcut. */
const NAMES: Record<string, string> = {
  files: 'Find a file', palette: 'Run a command', symbols: 'Find a class or function', recent: 'Open files', ask: 'Edit with AI', chat: 'Add the selection to the Chat', save: 'Save', saveall: 'Save all files', new: 'New file', line: 'Go to a line', symbol: 'Go to a symbol in this file',
  def: 'Go to where it is defined', usages: 'Find where it is used', rename: 'Rename in this file', format: 'Tidy up this file', comment: 'Comment lines in or out', dup: 'Repeat the line', delline: 'Delete the line', lineup: 'Move the line up', linedown: 'Move the line down', grow: 'Select more', shrink: 'Select less',
  fix: 'Quick fix', nextbad: 'Next problem', replace: 'Replace in this file', explorer: 'Explorer', find: 'Find in all files', scm: 'Source control', term: 'Terminal', problems: 'Problems', side: 'Show or hide the side bar', panel: 'Show or hide the panel', run: 'Run the project', stop: 'Stop it', settings: 'Settings', close: 'Close the tab', next: 'Next tab', prev: 'Tab before',
};

export function ModePick({ first }: { first?: boolean }): JSX.Element {
  const { may, mode } = useCv();
  const chosen = useWay().mode;
  const both = may('developerMode') && may('vibeMode');
  const now = first ? chosen : mode;
  const card = (id: Mode, icon: IconName, name: string, about: string): JSX.Element => (
    <button role="radio" aria-checked={now === id} disabled={!both && mode !== id} onClick={() => way.mode(id)}><Ico name={icon} size={20} /><b>{name}</b><span>{about}</span></button>
  );
  return (
    <>
      <div className="srvpick" role="radiogroup" aria-label="How you work">
        {card('developer', 'editor', 'Developer', 'The full editor: files, terminal, tests, run configurations, source control, Java, and the shortcuts you know.')}
        {card('vibe', 'chat', 'Vibe coder', 'Say what you want on the left, see it run on the right. Go back when it is wrong. No code needed.')}
      </div>
      {!both && <p className="mut small">The admin has switched {may('vibeMode') ? 'Developer mode' : 'Vibe coder mode'} off.</p>}
    </>
  );
}

function Shortcuts(): JSX.Element {
  const { keymap } = useWay();
  const [open, setOpen] = useState(false);
  return (
    <>
      <h3>Shortcuts</h3>
      <div className="seg" role="radiogroup" aria-label="Shortcuts">
        <button role="radio" aria-checked={keymap === 'vscode'} onClick={() => way.keymap('vscode')}>Like VS Code</button>
        <button role="radio" aria-checked={keymap === 'intellij'} onClick={() => way.keymap('intellij')}>Like IntelliJ</button>
      </div>
      {keymap === 'intellij' && <p className="mut small">Press Shift twice to find anything, as in IntelliJ.</p>}
      <p><button className="lnk" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the list' : 'Show all shortcuts'}</button></p>
      {open && <dl className="keylist">{shortcuts(keymap).map((s) => <div key={s.id}><dt>{NAMES[s.id] ?? s.id}</dt><dd><kbd>{s.keys}</kbd></dd></div>)}</dl>}
    </>
  );
}

function EditorPrefs(): JSX.Element {
  const p = usePrefs();
  const flip = (k: keyof Prefs, name: string, about = ''): JSX.Element => <label className="teamopt"><input type="checkbox" checked={!!p[k]} onChange={(e) => prefs.set({ [k]: e.target.checked })} /><span><b>{name}</b> {about}</span></label>;
  return (
    <>
      <div className="setnum">
        <label>Text size<select value={p.size} onChange={(e) => prefs.set({ size: Number(e.target.value) })}>{[11, 12, 13, 14, 15, 16, 18, 20].map((n) => <option key={n}>{n}</option>)}</select></label>
        <label>Tab size<select value={p.tab} onChange={(e) => prefs.set({ tab: Number(e.target.value) })}>{[2, 3, 4, 8].map((n) => <option key={n}>{n}</option>)}</select></label>
      </div>
      {flip('autosave', 'Save by itself', 'A second after you stop typing.')}
      {flip('format', 'Tidy up when saving', 'JavaScript, TypeScript, JSON, CSS and HTML.')}
      {flip('wrap', 'Wrap long lines')}
      {flip('minimap', 'Small map of the file')}
      {flip('suggest', 'AI suggestions while typing', 'Each pause is a small request to your model.')}
    </>
  );
}

function Tools(): JSX.Element {
  const { root } = useCv();
  const [info, setInfo] = useState<{ tools: { kind: SetupKind; name: string; about: string; version: string }[]; helper: string } | null>(null);
  const [helps, setHelps] = useState(true);
  const job = useSetup();
  useEffect(() => {
    const read = (): void => void api<NonNullable<typeof info>>('/api/run/tools').then(setInfo).catch(sayError);
    read();
    window.addEventListener('cv:setup-over', read);
    return () => window.removeEventListener('cv:setup-over', read);
  }, []);
  const go = (kind: SetupKind): void => void setUp(root, kind, helps && !!info?.helper);
  const busy = job?.state === 'working' || job?.state === 'asking';
  const mine = job && !['android', 'ios'].includes(job.kind);
  if (!info) return <p className="mut" role="status">Looking at this computer…</p>;
  return (
    <>
      {mine && <SetupCard onRetry={() => go(job.kind as SetupKind)} />}
      <ul className="rows memrows">
        {info.tools.map((t) => (
          <li key={t.kind}>
            <p><b>{t.name}</b><span className="mut small"> {t.about}</span></p>
            {t.version ? <span className="okmsg small ib"><Ico name="check" size={13} /> {t.version}</span> : <button className="btn sm" disabled={busy || !root} onClick={() => go(t.kind)}>Set it up</button>}
          </li>
        ))}
      </ul>
      {info.tools.some((t) => !t.version) && <><p className="mut small">“Set it up” gets the tool from its own makers and keeps it in Codeville's folder.</p><Helps helper={info.helper} on={helps} set={setHelps} /></>}
    </>
  );
}

function You(): JSX.Element {
  const { me, setMe } = useCv();
  const [name, setName] = useState(me?.name ?? '');
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const b = bridge();
  const tell = async (path: string, body: Record<string, unknown>, done: string): Promise<void> => {
    setBusy(true);
    setErr('');
    try { setMe(await api<Me>(path, body)); setInvite(''); say(done); } catch (e) { const p = problemOf(e); setErr(p ? `${p.what}. ${p.next}` : e instanceof Error ? e.message : 'That did not work'); } finally { setBusy(false); }
  };
  const portal = async (): Promise<void> => {
    if (inEditor()) return b.openServerPage?.(true);
    try { window.open(`${b.baseUrl}${(await api<{ path: string }>('/api/portal', {})).path}`, '_blank'); } catch (e) { sayError(e); }
  };
  if (!me) return <p className="mut">Codeville Server is not answering.</p>;
  return (
    <>
      <form className="setform" onSubmit={(e) => { e.preventDefault(); void tell('/api/me', { name }, 'Saved'); }}>
        <label htmlFor="me-name">Your name, as an admin sees it</label>
        <div className="setline"><input id="me-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Can stay empty" /><button className="btn" disabled={busy || name === me.name}>Save</button></div>
        <p className="mut small">There is no account. The admin of your server sees this name, when you were last here, the kind of computer, which mode you use and how many messages you sent. Never your code, what you write or your keys.</p>
      </form>
      {err && <div className="cc err" role="alert"><b>{err}</b></div>}
      {me.how === 'owner' && (me.joined ? (
        <>
          <h3>Your team's server</h3>
          <p>You joined <b>{me.joined.server}</b>{me.joined.name ? ` as ${me.joined.name}` : ''}. Its admin decides which parts of Codeville you have here.</p>
          {me.joined.trouble && <p className="warntxt">{me.joined.trouble}</p>}
          <button className="btn" disabled={busy} onClick={() => void tell('/api/join', { leave: true }, 'You left the server')}>Leave this server</button>
        </>
      ) : (
        <form className="setform" onSubmit={(e) => { e.preventDefault(); void tell('/api/join', { invite }, 'You joined'); }}>
          <h3>Join a team's server</h3>
          <label htmlFor="me-invite">The invite from its admin</label>
          <div className="setline"><input id="me-invite" value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="codeville:…" spellCheck={false} /><button className="btn" disabled={busy || !invite.trim()}>{busy ? 'Joining…' : 'Join'}</button></div>
        </form>
      ))}
      {me.how !== 'key' && !me.joined && (
        <>
          <h3>Admin portal</h3>
          <p className="mut">Who uses Codeville with this server, which parts each person has, invites, and pausing it for one person or for everybody.</p>
          <button className="btn ib" onClick={() => void portal()}><Ico name="external" size={14} /> Open the admin portal</button>
        </>
      )}
    </>
  );
}

export type Section = 'mode' | 'look' | 'editor' | 'tools' | 'phones' | 'end' | 'you';
export const openSettings = (s: Section = 'mode'): void => void window.dispatchEvent(new CustomEvent('cv:open-settings', { detail: s }));

export function SettingsPage({ start, onBack }: { start: Section; onBack: () => void }): JSX.Element {
  const { may, mode, root } = useCv();
  const [at, setAt] = useState<Section>(start);
  useEffect(() => setAt(start), [start]);
  const ed = inEditor();
  const all: [Section, IconName, string, boolean][] = [
    ['mode', 'layout', 'How you work', !ed], ['look', 'eye', 'Look', !ed], ['editor', 'editor', 'Editor', !ed && mode === 'developer'], ['tools', 'build', 'Tools for projects', may('terminal') && !!root],
    ['phones', 'phone', 'Phones', may('phones') && !!root], ['end', 'chat', 'When a conversation ends', may('handoff') && !!root], ['you', 'team', 'You and your team', true],
  ];
  const list = all.filter((x) => x[3]);
  const cur = list.find((x) => x[0] === at) ?? list[0]!;
  return (
    <div className="page" role="region" aria-label="Settings">
      <header className="pagehead">
        <button className="btn ib" onClick={onBack} title="Back (Esc)" aria-label="Back"><Ico name="back" size={15} /></button>
        <h1>Settings</h1>
      </header>
      <div className="hiw settings">
        <nav className="howlist" aria-label="Settings"><div className="tree">{list.map(([id, icon, name]) => <button key={id} className={`tr${cur[0] === id ? ' cur' : ''}`} aria-current={cur[0] === id} onClick={() => setAt(id)}><Ico name={icon} size={15} /><span className="tn1">{name}</span></button>)}</div></nav>
        <div className="howbody">
          <h2 className="howname">{cur[2]}</h2>
          {cur[0] === 'mode' && <><p className="mut">You can change this at any time. Your project, your conversations and your keys stay the same.</p><ModePick />{mode === 'developer' && <Shortcuts />}</>}
          {cur[0] === 'look' && <><ThemePick /><p><button className="btn" onClick={() => { window.dispatchEvent(new Event('cv:reset-layout')); say('The panes have their first sizes again'); }}>Reset the sizes of the panes</button></p></>}
          {cur[0] === 'editor' && <EditorPrefs />}
          {cur[0] === 'tools' && <Tools />}
          {cur[0] === 'phones' && <><p className="mut">An Android phone or an iPhone on this computer, to see your app as people will.</p><button className="btn" onClick={() => window.dispatchEvent(new Event('cv:open-phones'))}>Open Phones</button></>}
          {cur[0] === 'end' && <><p className="mut">A new conversation starts clean, and nothing of the old one is lost: it leaves a handoff, things to remember and, when there is one, a skill. You decide what is kept.</p><HandoffPrefs /></>}
          {cur[0] === 'you' && <You />}
        </div>
      </div>
    </div>
  );
}

/** The admin has paused Codeville for this person or for everybody. */
export function Paused(): JSX.Element {
  const { me, setMe } = useCv();
  return (
    <div className="paused" role="alert">
      <Ico name="stop" size={26} />
      <h1>Codeville is paused</h1>
      <p>{me?.message || (me?.by === 'you' ? 'The admin of your server has paused it for you.' : 'The admin of your server has paused it for everybody.')}</p>
      <p className="mut">Your files are untouched. This window goes on by itself as soon as the admin lets it.</p>
      {me?.joined && me.how === 'owner' && <button className="btn" onClick={() => void api<Me>('/api/join', { leave: true }).then(setMe).catch(sayError)}>Leave {me.joined.server}</button>}
    </div>
  );
}
