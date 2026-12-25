/** Search in all files, and replace. A replace takes a checkpoint first, so it can be undone. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { FileIcon } from './editor.js';
import { Ico } from './icons.js';
import { question, say, sayError, useWork, work } from './work.js';

interface Hit { line: number; col: number; len: number; before: string; hit: string; after: string }
interface Found { files: { path: string; matches: Hit[] }[]; total: number; more: boolean }

export function SearchView(): JSX.Element {
  const w = useWork();
  const [q, setQ] = useState('');
  const [rep, setRep] = useState('');
  const [withRep, setWithRep] = useState(false);
  const [on, setOn] = useState({ case: false, word: false, regex: false });
  const [more, setMore] = useState(false);
  const [include, setInclude] = useState('');
  const [exclude, setExclude] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shut, setShut] = useState<Set<string>>(new Set());
  const box = useRef<HTMLInputElement>(null);
  const run = useRef(0);
  const body = { path: w.root, query: q, ...on, include, exclude };

  // The box takes the keyboard at once, so that what is typed right after the shortcut lands in it.
  const select = useRef(false);
  useLayoutEffect(() => {
    if (select.current) box.current?.select();
    select.current = false;
  });
  useLayoutEffect(() => {
    if (w.find.text && w.find.text !== q) { select.current = true; setQ(w.find.text); }
    if (w.find.exact) setOn({ case: true, word: true, regex: false });
    if (w.find.include) { setInclude(w.find.include); setMore(true); }
    box.current?.focus();
    box.current?.select();
  }, [w.find.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const look = async (): Promise<void> => {
    const id = ++run.current;
    if (!q) { setFound(null); setError(''); setBusy(false); return; }
    setBusy(true);
    try {
      const r = await api<Found>('/api/search', body);
      if (id === run.current) { setFound(r); setError(''); }
    } catch (err) {
      if (id === run.current) { setFound(null); setError(err instanceof Error ? err.message : 'The search did not work'); }
    } finally {
      if (id === run.current) setBusy(false);
    }
  };
  useEffect(() => {
    const t = window.setTimeout(() => void look(), q.length < 3 ? 450 : 220);
    return () => window.clearTimeout(t);
  }, [q, on, include, exclude, w.root]); // eslint-disable-line react-hooks/exhaustive-deps

  const replace = async (files: string[] | null, n: number): Promise<void> => {
    const many = files ? files.length : (found?.files.length ?? 0);
    if (Object.values(w.docs).some((d) => d.dirty)) return say('Save your open files first (Ctrl+Shift+S), then replace.', { bad: true });
    if (!files && (await question({ title: `Replace ${n} ${n === 1 ? 'place' : 'places'} in ${many} ${many === 1 ? 'file' : 'files'}?`, body: 'You can undo this afterwards.', yes: 'Replace all' })) !== 'yes') return;
    try {
      const r = await api<{ files: string[]; total: number; undo: string; left: number }>('/api/search/replace', { ...body, replace: rep, files });
      work.syncAll();
      void look();
      const undo = r.undo ? { label: 'Undo', run: () => void api('/api/checkpoints/back', { path: w.root, id: r.undo }).then(() => { work.syncAll(); void look(); say('The old text is back'); }).catch(sayError) } : undefined;
      say(`Replaced ${r.total} in ${r.files.length} ${r.files.length === 1 ? 'file' : 'files'}${r.left ? `. ${r.left} left alone: Codeville could not undo them` : ''}`, { action: undo });
    } catch (err) {
      sayError(err);
    }
  };
  const flip = (k: keyof typeof on, label: string, tip: string): JSX.Element => <button type="button" className="opt1" aria-pressed={on[k]} title={tip} aria-label={tip} onClick={() => setOn({ ...on, [k]: !on[k] })}>{label}</button>;

  return (
    <>
      <header className="ph"><h2>Search</h2><span className="sp" /><button className="ico" aria-pressed={more} title="Which files" aria-label="Which files" onClick={() => setMore(!more)}><Ico name="sliders" size={15} /></button></header>
      <form className="sform" onSubmit={(e) => { e.preventDefault(); void look(); }}>
        <div className="sline">
          <button type="button" className="ico" aria-expanded={withRep} title="Replace" aria-label="Replace" onClick={() => setWithRep(!withRep)}><span className={`tw${withRep ? ' open' : ''}`}><Ico name="right" size={13} /></span></button>
          <div className="sbox"><input ref={box} type="text" value={q} spellCheck={false} placeholder="Find in all files" aria-label="Find in all files" onChange={(e) => setQ(e.target.value)} />{flip('case', 'Aa', 'Match capital letters')}{flip('word', 'ab', 'Whole words')}{flip('regex', '.*', 'Use a pattern (regular expression)')}</div>
        </div>
        {withRep && (
          <div className="sline"><span className="ico" /><div className="sbox"><input type="text" value={rep} spellCheck={false} placeholder="Replace with" aria-label="Replace with" onChange={(e) => setRep(e.target.value)} /></div>
            <button type="button" className="btn sm" disabled={!found?.total || busy} onClick={() => void replace(null, found!.total)}>All</button></div>
        )}
        {more && (
          <>
            <label className="sfld">Only in<input type="text" value={include} spellCheck={false} placeholder="src, *.ts" onChange={(e) => setInclude(e.target.value)} /></label>
            <label className="sfld">Not in<input type="text" value={exclude} spellCheck={false} placeholder="*.test.ts, docs" onChange={(e) => setExclude(e.target.value)} /></label>
          </>
        )}
      </form>
      <p className="scount" role="status">{error ? <span className="badtxt">{error}</span> : busy && !found ? 'Searching…' : found ? (found.total ? `${found.more ? 'The first ' : ''}${found.total} in ${found.files.length} ${found.files.length === 1 ? 'file' : 'files'}` : 'Nothing found') : 'Files that git ignores are left out.'}</p>
      <div className="tree sres" aria-label="Results">
        {found?.files.map((f) => (
          <div key={f.path}>
            <div className="tr feat">
              <button className="srow" aria-expanded={!shut.has(f.path)} title={f.path} onClick={() => setShut((s) => { const n = new Set(s); n.has(f.path) ? n.delete(f.path) : n.add(f.path); return n; })}>
                <span className={`tw${shut.has(f.path) ? '' : ' open'}`}><Ico name="right" size={13} /></span>
                <FileIcon path={f.path} />
                <span className="tn1">{f.path.split('/').pop()}</span>
                <span className="dir">{f.path.split('/').slice(0, -1).join('/')}</span>
              </button>
              {withRep && <button className="btn sm" title={`Replace in ${f.path}`} onClick={() => void replace([f.path], f.matches.length)}>Replace</button>}
              <em>{f.matches.length}</em>
            </div>
            {!shut.has(f.path) && f.matches.slice(0, 200).map((h, i) => (
              <button key={i} className="tr hit" title={`Line ${h.line}`} onClick={() => work.open(f.path, { line: h.line, col: h.col, len: h.len, preview: true })} onDoubleClick={() => work.pin(`file:${f.path}`)}>
                <span className="hl"><span>{h.before}</span><mark className={withRep && rep !== '' ? 'out' : ''}>{h.hit}</mark>{withRep && rep !== '' && !on.regex && <ins>{rep}</ins>}<span>{h.after}</span></span>
                <i>{h.line}</i>
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
