/** The box in the title bar: any file, any command, a line, or a branch. What matches nothing can be asked in the Chat. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api } from './api.js';
import { FileIcon, liveEditor } from './editor.js';
import { Ico, type IconName } from './icons.js';
import { useCv } from './state.js';
import { say, sayError, useWork, work } from './work.js';

export interface Command { id: string; name: string; icon?: IconName; keys?: string; run: () => void }
type Mode = 'files' | 'commands' | 'line' | 'branch' | 'symbols' | 'recent';
interface Place { path: string; line: number; col: number; text: string; name: string }
export const openPalette = (mode: Mode = 'files'): void => void window.dispatchEvent(new CustomEvent('cv:palette', { detail: mode }));

/** How well `q` fits, or -1. Letters must come in order; a match in the file's own name, at a word's start or in a row counts more. */
export function fits(q: string, text: string): { score: number; at: number[] } | null {
  if (!q) return { score: 0, at: [] };
  const low = text.toLowerCase();
  const name = text.lastIndexOf('/') + 1;
  const whole = low.lastIndexOf(q);
  if (whole >= 0) return { score: 1000 + (whole >= name ? 400 : 0) + (whole === name ? 300 : 0) - text.length, at: [...q].map((_, i) => whole + i) };
  const tryFrom = (from: number): { score: number; at: number[] } | null => {
    const at: number[] = [];
    let score = 0;
    let i = from;
    for (const c of q) {
      const j = low.indexOf(c, i);
      if (j < 0) return null;
      score += j === i && at.length ? 12 : /[/._\- ]/.test(text[j - 1] ?? '/') || (text[j] !== low[j] && text[j - 1] === low[j - 1]) ? 9 : 1;
      at.push(j);
      i = j + 1;
    }
    return { score: score + (from >= name ? 60 : 0) - text.length / 10, at };
  };
  return tryFrom(name) ?? tryFrom(0);
}

function Marked({ text, at, from = 0 }: { text: string; at: number[]; from?: number }): JSX.Element {
  const on = new Set(at.map((i) => i - from));
  return <>{[...text].map((c, i) => (on.has(i) ? <b key={i}>{c}</b> : c))}</>;
}

interface Item { key: string; label: JSX.Element; side?: string; icon: JSX.Element; hint?: string; run: () => void }

export function Palette({ commands }: { commands: Command[] }): JSX.Element | null {
  const cv = useCv();
  const w = useWork();
  const [mode, setMode] = useState<Mode | null>(null);
  const [q, setQ] = useState('');
  const [files, setFiles] = useState<string[] | null>(null);
  const [branches, setBranches] = useState<{ now: string; branches: { name: string; when: string }[]; remote: { name: string; when: string }[] } | null>(null);
  const [i, setI] = useState(0);
  const [places, setPlaces] = useState<Place[] | null>(null);
  const sym = mode && mode !== 'branch' && q.startsWith('#') ? q.slice(1).trim() : null;
  useEffect(() => {
    if (sym === null || sym.length < 2) return setPlaces(null);
    let live = true;
    const t = window.setTimeout(() => void api<{ places: Place[] }>('/api/code/symbols', { path: work.get().root, name: sym }).then((r) => live && setPlaces(r.places)).catch(() => live && setPlaces([])), 160);
    return () => { live = false; window.clearTimeout(t); };
  }, [sym]);
  /** Enter was pressed before the list of files was there. */
  const early = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const on = (e: Event): void => {
      const m = (e as CustomEvent).detail as Mode;
      before.current = document.activeElement as HTMLElement | null;
      // At once, so that what is typed right after the shortcut lands in the box.
      flushSync(() => {
        setMode(m);
        setQ(m === 'commands' ? '>' : m === 'line' ? ':' : m === 'symbols' ? '#' : '');
        setPlaces(null);
        setI(0);
      });
      early.current = false;
      const root = work.get().root;
      if (m === 'branch') { setBranches(null); api<NonNullable<typeof branches>>('/api/git/branches', { path: root }).then(setBranches).catch((err) => { sayError(err); setMode(null); }); }
      else void api<{ files: string[] }>('/api/files/all', { path: root }).then((r) => setFiles(r.files)).catch(() => setFiles((f) => f ?? []));
    };
    window.addEventListener('cv:palette', on);
    return () => window.removeEventListener('cv:palette', on);
  }, []);
  useLayoutEffect(() => { if (mode) { input.current?.focus(); input.current?.setSelectionRange(9, 9); } }, [mode]);
  useEffect(() => setFiles(null), [w.root]);
  const close = (back = true): void => {
    setMode(null);
    if (back) before.current?.focus?.();
  };

  const switchTo = async (name: string, create: boolean): Promise<void> => {
    try {
      const r = await api<{ branch: string }>('/api/git/switch', { path: w.root, name, create });
      say(create ? `Made the branch ${r.branch}` : `You are on ${r.branch}`);
      work.syncAll();
      window.dispatchEvent(new Event('cv:files'));
      await cv.refreshGit();
    } catch (err) {
      sayError(err);
    }
  };

  const items = useMemo((): Item[] => {
    if (!mode) return [];
    const typed = q.trim();
    if (mode === 'branch') {
      const low = typed.toLowerCase();
      const all = [...(branches?.branches ?? []).map((b) => ({ ...b, there: false })), ...(branches?.remote ?? []).map((b) => ({ ...b, there: true }))].filter((b) => b.name.toLowerCase().includes(low));
      const out: Item[] = all.slice(0, 60).map((b) => ({ key: b.name, label: <>{b.name}</>, side: b.name === branches?.now ? 'you are here' : `${b.there ? 'on the server, ' : ''}${b.when}`, icon: <Ico name="branch" size={14} />, run: () => b.name !== branches?.now && void switchTo(b.name, false) }));
      if (typed && !all.some((b) => b.name === typed)) out.push({ key: '+new', label: <>Make a new branch <b>{typed.replace(/\s+/g, '-')}</b></>, icon: <Ico name="plus" size={14} />, run: () => void switchTo(typed.replace(/\s+/g, '-'), true) });
      return out;
    }
    if (q.startsWith('#')) return (places ?? []).map((p) => ({ key: `${p.path}:${p.line}`, label: <><b>{p.name}</b> <span className="dir">{p.text.trim().slice(0, 90)}</span></>, side: `${p.path.split('/').pop()}:${p.line}`, icon: <FileIcon path={p.path} />, run: () => work.open(p.path, { line: p.line, col: p.col }) }));
    if (q.startsWith('>')) {
      const want = q.slice(1).trim().toLowerCase();
      return commands.map((c) => ({ c, m: fits(want, c.name) })).filter((x) => x.m).sort((a, b) => b.m!.score - a.m!.score).map(({ c, m }) => ({ key: c.id, label: <Marked text={c.name} at={m!.at} />, hint: c.keys, icon: <Ico name={c.icon ?? 'right'} size={14} />, run: c.run }));
    }
    const lineOf = /^(.*?):(\d*)(?::(\d*))?$/.exec(typed);
    const line = Number(lineOf?.[2] ?? 0);
    const col = Number(lineOf?.[3] || 1);
    const name = (lineOf ? lineOf[1]! : typed).toLowerCase().replace(/\\/g, '/');
    if (lineOf && !name) {
      const path = work.file();
      const max = liveEditor()?.getModel()?.getLineCount();
      return path && max ? [{ key: ':', label: <>{line ? `Go to line ${Math.min(line, max)}` : `Type a line from 1 to ${max}`}</>, side: path, icon: <Ico name="right" size={14} />, run: () => line && work.open(path, { line: Math.min(line, max), col }) }] : [];
    }
    if (!files) return [];
    const recent = w.tabs.flatMap((t) => (t.kind === 'file' ? [t.path] : []));
    const pool = mode === 'recent' ? recent : name ? files : [...recent, ...files.filter((f) => !recent.includes(f))];
    const got = pool.map((f) => ({ f, m: fits(name.replace(/\s+/g, ''), f) })).filter((x) => x.m);
    if (name) got.sort((a, b) => b.m!.score - a.m!.score);
    const out: Item[] = got.slice(0, 50).map(({ f, m }) => {
      const cut = f.lastIndexOf('/') + 1;
      return { key: f, label: <><Marked text={f.slice(cut)} at={m!.at} from={cut} /></>, side: f.slice(0, Math.max(0, cut - 1)), icon: <FileIcon path={f} />, run: () => work.open(f, line ? { line, col } : {}) };
    });
    if (typed) {
      out.push({ key: '+find', label: <>Find <b>{typed}</b> in all files</>, icon: <Ico name="search" size={14} />, run: () => work.search(typed) });
      if (typed.includes(' ')) out.push({ key: '+ask', label: <>Ask the Chat: <b>{typed}</b></>, icon: <Ico name="chat" size={14} />, run: () => { work.put({ chat: true }); window.setTimeout(() => window.dispatchEvent(new CustomEvent('cv:draft', { detail: typed })), 0); } });
    }
    return out;
  }, [mode, q, files, branches, commands, w.tabs, places]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setI(0), [q, mode]);
  useEffect(() => void list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }), [i]);
  const pick = (it: Item | undefined): void => { if (it) { close(false); it.run(); } else early.current = !files; };
  useEffect(() => { if (mode && files && early.current) { early.current = false; pick(items[0]); } }, [files]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mode) return null;
  return (
    <div className="palback" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label={mode === 'branch' ? 'Branches' : 'Files and commands'}>
        <input ref={input} type="text" role="combobox" aria-expanded="true" aria-controls="pal" aria-activedescendant={items[i] ? `pal-${i}` : undefined} value={q} spellCheck={false} aria-label={mode === 'branch' ? 'Branch' : 'File or command'} placeholder={mode === 'branch' ? 'Pick a branch, or type a new name' : mode === 'recent' ? 'An open file' : 'File name. Type > for commands, # for a class or function, : for a line'} onChange={(e) => setQ(e.target.value)} onBlur={() => window.setTimeout(() => { if (!document.activeElement?.closest('.palette')) setMode(null); }, 0)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setI((n) => (n + 1) % Math.max(1, items.length));
            else if (e.key === 'ArrowUp') setI((n) => (n - 1 + items.length) % Math.max(1, items.length));
            else if (e.key === 'Enter') pick(items[i]);
            else if (e.key === 'Escape') { e.stopPropagation(); close(); }
            else return;
            e.preventDefault();
          }} />
        <div className="pallist" id="pal" role="listbox" ref={list}>
          {items.map((it, n) => (
            <div key={it.key} id={`pal-${n}`} role="option" aria-selected={n === i} className="palrow" onPointerMove={() => n !== i && setI(n)} onPointerDown={(e) => { e.preventDefault(); pick(it); }}>
              {it.icon}<span className="pl">{it.label}</span>{it.side && <span className="dir">{it.side}</span>}<span className="sp" />{it.hint && <kbd>{it.hint}</kbd>}
            </div>
          ))}
          {items.length === 0 && <p className="mut pad">{mode === 'branch' && !branches ? 'Reading the branches…' : q.startsWith('>') ? 'No command with that name.' : sym !== null ? (sym.length < 2 ? 'Type two letters of a class or a function.' : places ? 'No class or function with that name.' : 'Looking…') : !files ? 'Reading the files…' : 'Nothing found.'}</p>}
        </div>
      </div>
    </div>
  );
}
