/** How it works: the project by feature or by folder. What each part does, its files and how they reach each other.
 * The facts come from the code; the words, when asked for, from the person's own AI. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { FileIcon } from './editor.js';
import { Ico } from './icons.js';
import { Md } from './md.js';
import { problemOf, useCv } from './state.js';
import { sayError, toChat, work } from './work.js';

interface Folder { path: string; name: string; files: number; here: number; about: string; layers: Record<string, number>; features: string[] }
interface Over {
  name: string; title: string; summary: string; kind: string; stackLine: string; files: number;
  features: { id: string; name: string; kind: string; files: number; layers: Record<string, number> }[];
  folders: Folder[];
  flow: { name: string; about: string; found: boolean; features: string[] }[];
  commands: { id: string; kind: string; label: string; command: string; cwd: string }[];
}
interface Part { path: string; lines: number; about: string; names: { name: string; line: number }[]; more: number; to: { path: string; how: string; mine: boolean }[] }
interface One {
  kind: 'feature' | 'folder'; id: string; name: string; text: string; files: number; shown: number;
  groups: { id: string; title: string; files: Part[]; all: number }[];
  uses: { id: string; name: string; n: number }[]; usedBy: { id: string; name: string; n: number }[];
  tests: { count: number; names: { name: string; file: string; line: number }[]; commands: { command: string; cwd: string; label: string }[] };
  words: { text: string; by: string; at: number } | null;
  folders: Folder[];
}
type Kind = One['kind'];
type Spot = { kind: Kind; id: string } | null;

const base = (p: string): string => p.split('/').pop() ?? p;
const dir = (p: string): string => p.split('/').slice(0, -1).join('/');
const files = (n: number): string => `${n} ${n === 1 ? 'file' : 'files'}`;

/** Opens the page on one feature or folder. */
export const openHow = (kind?: Kind, id = ''): void => void window.dispatchEvent(new CustomEvent('cv:open-how', { detail: kind ? { kind, id } : null }));

export function HowView({ start, simple, onOpen }: { start: Spot; simple: boolean; onOpen: () => void }): JSX.Element {
  const { root, may, run, mode } = useCv();
  const [all, setAll] = useState<Over | null>(null);
  const [by, setBy] = useState<Kind>(start?.kind ?? 'feature');
  const [spot, setSpot] = useState<Spot>(start);
  const [one, setOne] = useState<One | null>(null);
  const [err, setErr] = useState('');
  const [asking, setAsking] = useState(false);
  const [shut, setShut] = useState<Set<string>>(new Set());
  useEffect(() => { if (start) { setSpot(start); setBy(start.kind); } }, [start]);
  useEffect(() => {
    let live = true;
    api<Over>('/api/explain', { path: root }).then((r) => live && setAll(r)).catch((e) => live && setErr(problemOf(e)?.what ?? 'The project could not be read'));
    return () => { live = false; };
  }, [root]);
  const load = useCallback((s: Spot) => {
    if (!s) { setOne(null); return undefined; }
    let live = true;
    api<One>('/api/explain/one', { path: root, ...s }).then((r) => { if (live) { setOne(r); setErr(''); } }).catch((e) => { if (live) { setOne(null); setErr(problemOf(e)?.what ?? 'That part could not be read'); } });
    return () => { live = false; };
  }, [root]);
  useEffect(() => load(spot), [load, spot]);
  const open = (path: string, line?: number): void => { onOpen(); work.open(path, line ? { line } : {}); };
  const explain = async (): Promise<void> => {
    if (!spot) return;
    setAsking(true);
    setErr('');
    try {
      const words = await api<NonNullable<One['words']>>('/api/explain/words', { path: root, ...spot, simple });
      setOne((o) => (o && o.id === spot.id && o.kind === spot.kind ? { ...o, words } : o));
    } catch (e) {
      const p = problemOf(e);
      setErr(p ? `${p.what}. ${p.next}` : 'The AI did not answer');
    } finally {
      setAsking(false);
    }
  };
  const ask = (): void => {
    if (!one) return;
    onOpen();
    toChat(null);
    window.setTimeout(() => window.dispatchEvent(new CustomEvent('cv:draft', { detail: one.kind === 'feature' ? `About the feature ${one.name}: ` : `About the folder ${one.id || one.name}: ` })), 0);
  };
  const rows = useMemo(() => (all?.folders ?? []).filter((f) => f.path && !f.path.split('/').some((_, i, a) => i > 0 && shut.has(a.slice(0, i).join('/')))), [all, shut]);
  const inside = useMemo(() => new Set((all?.folders ?? []).map((f) => dir(f.path))), [all]);
  const on = (kind: Kind, id: string): boolean => spot?.kind === kind && spot.id === id;
  // Fifty test names tell nobody more than ten.
  const code = mode === 'developer' || !simple;

  return (
    <div className="hiw">
      <nav className="howlist" aria-label="Parts of the project">
        <div className="seg wide" role="group" aria-label="Order">
          <button aria-pressed={by === 'feature'} onClick={() => setBy('feature')}>By feature</button>
          <button aria-pressed={by === 'folder'} onClick={() => setBy('folder')}>By folder</button>
        </div>
        <div className="tree">
          <button className={`tr${!spot ? ' cur' : ''}`} onClick={() => setSpot(null)}><Ico name="home" size={14} /><span className="tn1">The whole project</span></button>
          {by === 'feature' && all?.features.map((f) => (
            <button key={f.id} className={`tr${on('feature', f.id) ? ' cur' : ''}`} onClick={() => setSpot({ kind: 'feature', id: f.id })}><Ico name={f.kind === 'database' ? 'server' : 'feature'} size={14} /><span className="tn1">{f.name}</span><em>{f.files}</em></button>
          ))}
          {by === 'folder' && rows.map((f) => (
            <div key={f.path} className={`tr${on('folder', f.path) ? ' cur' : ''}`} style={{ paddingLeft: 8 + f.path.split('/').length * 12 - 12 }}>
              {inside.has(f.path) ? <button className="twb" aria-label={`${shut.has(f.path) ? 'Show' : 'Hide'} what is in ${f.name}`} aria-expanded={!shut.has(f.path)} onClick={() => setShut((s) => { const n = new Set(s); if (!n.delete(f.path)) n.add(f.path); return n; })}><span className={`tw${shut.has(f.path) ? '' : ' open'}`}><Ico name="right" size={13} /></span></button> : <span className="tw" />}
              <button className="srow" title={f.about || f.path} onClick={() => setSpot({ kind: 'folder', id: f.path })}><span className="tn1">{f.name}</span></button>
              <em>{f.files}</em>
            </div>
          ))}
          {!all && !err && <p className="mut pad" role="status">Reading the project…</p>}
        </div>
      </nav>

      <div className="howbody" tabIndex={-1}>
        {err && <div className="cc err" role="alert"><b>{err}</b></div>}
        {!spot && all && (
          <>
            <h2 className="howname">{all.title}</h2>
            <p className="howtext">{all.summary}</p>
            <p className="mut">{all.kind}. {all.stackLine && `Built with ${all.stackLine.split(' · ').join(', ')}. `}{files(all.files)} of code.</p>
            {all.flow.some((s) => s.found) && (
              <>
                <h3>From the screen to the data</h3>
                <ol className="howflow">
                  {all.flow.filter((s) => s.found).map((s) => (
                    <li key={s.name}><b>{s.name}</b><span>{s.about}</span><span className="howchips">{s.features.map((id) => { const f = all.features.find((x) => x.id === id); return f && <button key={id} className="chip" onClick={() => { setBy('feature'); setSpot({ kind: 'feature', id }); }}>{f.name}</button>; })}</span></li>
                  ))}
                </ol>
              </>
            )}
            <h3>{by === 'feature' ? 'Features' : 'Folders'}</h3>
            <ul className="rows howrows">
              {by === 'feature' ? all.features.map((f) => <li key={f.id}><button onClick={() => setSpot({ kind: 'feature', id: f.id })}><b>{f.name}</b><span>{files(f.files)}{f.layers.tests ? '' : ', no test found'}</span></button></li>)
                : all.folders.filter((f) => f.path && !f.path.includes('/')).map((f) => <li key={f.path}><button onClick={() => setSpot({ kind: 'folder', id: f.path })}><b>{f.name}</b><span>{f.about || (f.features.length ? `Holds ${f.features.join(', ')}` : files(f.files))}</span></button></li>)}
            </ul>
          </>
        )}
        {spot && !one && !err && <p className="mut" role="status">Reading that part…</p>}
        {spot && one && (
          <>
            <div className="howhead">
              <div>
                <h2 className="howname">{one.name}</h2>
                {one.kind === 'folder' && one.id !== one.name && <p className="mut small">{one.id}</p>}
              </div>
              <span className="sp" />
              {may('chat') && <button className="btn" onClick={ask}><Ico name="chat" size={14} /> Ask about it</button>}
              <button className="big" disabled={asking} onClick={() => void explain()}>{asking ? 'Reading the code…' : one.words ? 'Explain again' : 'Explain in words'}</button>
            </div>
            <p className="howtext"><Inline text={one.text} /></p>
            {one.words && <div className="howwords"><Md text={one.words.text} /><p className="mut small">Written by {one.words.by} from the code as it is now.</p></div>}
            {(one.uses.length > 0 || one.usedBy.length > 0) && (
              <dl className="howlinks">
                {one.uses.length > 0 && <><dt>It uses</dt><dd>{one.uses.map((u) => <button key={u.id} className="chip" onClick={() => { setBy('feature'); setSpot({ kind: 'feature', id: u.id }); }}>{u.name}</button>)}</dd></>}
                {one.usedBy.length > 0 && <><dt>It is used by</dt><dd>{one.usedBy.map((u) => <button key={u.id} className="chip" onClick={() => { setBy('feature'); setSpot({ kind: 'feature', id: u.id }); }}>{u.name}</button>)}</dd></>}
              </dl>
            )}
            {one.folders.length > 0 && (
              <>
                <h3>Folders in it</h3>
                <ul className="rows howrows">{one.folders.map((f) => <li key={f.path}><button onClick={() => setSpot({ kind: 'folder', id: f.path })}><b>{f.name}</b><span>{f.about || files(f.files)}</span></button></li>)}</ul>
              </>
            )}
            {one.groups.map((g) => (
              <section key={g.id}>
                <h3>{g.title} <span className="mut">{g.all > g.files.length ? `${g.files.length} of ${g.all}, the most connected first` : g.all}</span></h3>
                <ul className="rows howfiles">
                  {g.files.map((f) => (
                    <li key={f.path}>
                      <button className="howfile" title={`Open ${f.path}`} onClick={() => open(f.path)}><FileIcon path={f.path} /><b>{base(f.path)}</b><span className="dir">{dir(f.path)}</span><em>{f.lines} lines</em></button>
                      {f.about && <p>{f.about}</p>}
                      {code && f.names.length > 0 && <p className="hownames">{f.names.map((n) => <button key={`${n.name}${n.line}`} onClick={() => open(f.path, n.line)} title={`Line ${n.line}`}>{n.name}</button>)}{f.more > 0 && <span className="mut">and {f.more} more</span>}</p>}
                      {f.to.length > 0 && <p className="howto">{f.to.map((t) => <span key={t.path + t.how}>{t.how} <button className="lnk" title={t.path} onClick={() => open(t.path)}>{base(t.path)}</button></span>)}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            <h3>Tests</h3>
            {one.tests.count === 0 ? <p className="mut">No test was found for this part. {may('chat') && <button className="lnk" onClick={() => { onOpen(); toChat(null); window.setTimeout(() => window.dispatchEvent(new CustomEvent('cv:draft', { detail: `Write tests for ${one.name}. ` })), 0); }}>Ask the AI to write some</button>}</p> : (
              <>
                <p className="mut">{one.tests.count} {one.tests.count === 1 ? 'test checks' : 'tests check'} this part.</p>
                <ul className="howtests">{one.tests.names.slice(0, 10).map((t) => <li key={t.file + t.line}><button className="lnk" onClick={() => open(t.file, t.line)}>{t.name.replace(/^test_/, '').replace(/_/g, ' ')}</button></li>)}</ul>
                {one.tests.commands.map((c) => <button key={c.command + c.cwd} className="btn" onClick={() => { onOpen(); void run(c.command, c.cwd || undefined).catch(sayError); }}><Ico name="flask" size={14} /> {c.command}</button>)}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** One line of text with `code` in it. */
function Inline({ text }: { text: string }): JSX.Element {
  return <>{text.split('`').map((t, i) => (i % 2 ? <code key={i}>{t}</code> : t))}</>;
}

export function HowPage({ start, onBack }: { start: Spot; onBack: () => void }): JSX.Element {
  return (
    <div className="page" role="region" aria-label="How it works">
      <header className="pagehead">
        <button className="btn ib" onClick={onBack} title="Back to the project (Esc)" aria-label="Back to the project"><Ico name="back" size={15} /></button>
        <h1>How it works</h1>
      </header>
      <HowView start={start} simple={false} onOpen={onBack} />
    </div>
  );
}
