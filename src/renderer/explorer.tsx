/** The Explorer: the project's files as a tree, or grouped by what they are for. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { FileIcon } from './editor.js';
import { openHow } from './how.js';
import { Ico } from './icons.js';
import { useCv } from './state.js';
import { question, say, sayError, toChat, useWork, work } from './work.js';

interface Entry { path: string; name: string; folder: boolean; ignored: boolean }
interface Row extends Entry { depth: number }
type Typing = { kind: 'file' | 'folder'; in: string } | { kind: 'rename'; path: string; folder: boolean };

const parent = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const openKey = (root: string): string => `cv.tree:${root}`;

export async function removeFile(path: string, folder: boolean): Promise<void> {
  const root = work.get().root;
  if (folder && (await question({ title: `Delete the folder ${path.split('/').pop()}?`, body: 'Everything in it goes too. You can undo this for 30 days.', yes: 'Delete' })) !== 'yes') return;
  try {
    const r = await api<{ undo: string }>('/api/files/delete', { path: root, file: path });
    work.removed(path);
    window.dispatchEvent(new Event('cv:files'));
    say(`Deleted ${path}`, { action: { label: 'Undo', run: () => void api('/api/files/undo', { path: root, file: r.undo }).then(() => { window.dispatchEvent(new Event('cv:files')); work.syncAll(); say(`${path} is back`); }).catch(sayError) } });
  } catch (err) {
    sayError(err);
  }
}

async function rename(path: string, to: string): Promise<boolean> {
  if (!to || to === path) return true;
  try {
    await api('/api/files/rename', { path: work.get().root, file: path, to });
    work.moved(path, to);
    window.dispatchEvent(new Event('cv:files'));
    return true;
  } catch (err) {
    sayError(err);
    return false;
  }
}

/** Letters of git and the agent's mark for files, and for the folders they are in. */
function useMarks(): { status: Map<string, string>; inside: Set<string>; touched: Set<string>; broken: string | undefined } {
  const { git, events } = useCv();
  const status = useMemo(() => new Map((git?.files ?? []).map((f) => [f.path, f.status as string])), [git]);
  const inside = useMemo(() => {
    const s = new Set<string>();
    for (const p of status.keys()) for (let d = parent(p); d; d = parent(d)) s.add(d);
    return s;
  }, [status]);
  const touched = useMemo(() => {
    const s = new Set<string>();
    for (const e of events.slice(-200)) if (e.type === 'file.change' && !(e as { quiet?: boolean }).quiet) s.add(e.path);
    return s;
  }, [events]);
  const broken = useMemo(() => {
    const e = [...events].reverse().find((x) => x.type === 'run.end');
    return e?.type === 'run.end' && e.status === 'fail' ? e.problem?.file ?? undefined : undefined;
  }, [events]);
  return { status, inside, touched, broken };
}

export function Explorer(): JSX.Element {
  const [by, setBy] = useState<'folder' | 'feature'>('folder');
  const [typing, setTyping] = useState<Typing | null>(null);
  const [collapse, setCollapse] = useState(0);
  const at = useRef('');
  const make = (kind: 'file' | 'folder'): void => { setBy('folder'); setTyping({ kind, in: at.current }); };
  useEffect(() => {
    const on = (e: Event): void => make((e as CustomEvent).detail as 'file' | 'folder');
    window.addEventListener('cv:new', on);
    return () => window.removeEventListener('cv:new', on);
  }, []);
  return (
    <>
      <header className="ph">
        <h2>Explorer</h2>
        <span className="sp" />
        <button className="ico" title="New file" aria-label="New file" onClick={() => make('file')}><Ico name="newFile" size={15} /></button>
        <button className="ico" title="New folder" aria-label="New folder" onClick={() => make('folder')}><Ico name="newFolder" size={15} /></button>
        <button className="ico" title="Close all folders" aria-label="Close all folders" onClick={() => setCollapse((n) => n + 1)}><Ico name="collapse" size={15} /></button>
      </header>
      <div className="seg wide" role="group" aria-label="Group the files">
        <button aria-pressed={by === 'folder'} onClick={() => setBy('folder')}>Folders</button>
        <button aria-pressed={by === 'feature'} onClick={() => setBy('feature')} title="Files grouped by what they are for">Features</button>
      </div>
      <div hidden={by !== 'folder'} className="treewrap"><Tree typing={typing} setTyping={setTyping} collapse={collapse} at={at} /></div>
      {by === 'feature' && <Features />}
    </>
  );
}

function Tree({ typing, setTyping, collapse, at }: { typing: Typing | null; setTyping: (t: Typing | null) => void; collapse: number; at: React.MutableRefObject<string> }): JSX.Element {
  const w = useWork();
  const cv = useCv();
  const { may } = cv;
  const root = w.root;
  const marks = useMarks();
  const [lists, setLists] = useState<Record<string, Entry[]>>({});
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState('');
  const [error, setError] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; row: Entry | null } | null>(null);
  const [drop, setDrop] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const load = useCallback(async (folders: string[]) => {
    if (!root) return; // no project is open yet
    const got = await Promise.all(folders.map((f) => api<{ entries: Entry[] }>('/api/files/list', { path: root, folder: f }).then((r) => [f, r.entries] as const, (e: unknown) => { if (!f) setError(e instanceof Error ? e.message : 'Could not read the folder'); return [f, null] as const; })));
    if (work.get().root !== root) return;
    setLists((old) => {
      const next = { ...old };
      for (const [f, e] of got) if (e) { next[f] = e; if (!f) setError(''); } else delete next[f];
      return next;
    });
  }, [root]);

  useEffect(() => {
    let kept: string[] = [];
    try {
      kept = JSON.parse(localStorage.getItem(openKey(root)) ?? '[]') as string[];
    } catch {
      // All folders start closed.
    }
    setLists({});
    setOpen(new Set(kept));
    void load(['', ...kept]);
  }, [root, load]);
  const setKept = (next: Set<string>): void => {
    setOpen(next);
    try {
      localStorage.setItem(openKey(root), JSON.stringify([...next].slice(0, 200)));
    } catch {
      // Not remembered.
    }
  };
  const toggle = (path: string, on = !openRef.current.has(path)): void => {
    const next = new Set(openRef.current);
    if (on) { next.add(path); void load([path]); } else next.delete(path);
    setKept(next);
  };
  useEffect(() => { if (collapse) setKept(new Set()); }, [collapse]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follows what agents, commands and the person do to the files.
  const signature = (cv.git?.files ?? []).map((f) => f.path + f.status).join() + (cv.git?.branch ?? '');
  const last = cv.events[cv.events.length - 1];
  const stir = last && (last.type === 'file.change' || last.type === 'checkpoint.back' || last.type === 'run.end' || last.type === 'turn.end') ? last.id : '';
  useEffect(() => {
    const now = (): void => void load(['', ...openRef.current]);
    const t = window.setTimeout(now, 250);
    window.addEventListener('focus', now);
    window.addEventListener('cv:files', now);
    return () => { window.clearTimeout(t); window.removeEventListener('focus', now); window.removeEventListener('cv:files', now); };
  }, [load, signature, stir]);

  const show = useCallback(async (path: string) => {
    const up: string[] = [];
    for (let d = parent(path); d; d = parent(d)) up.unshift(d);
    const missing = up.filter((d) => !openRef.current.has(d));
    if (missing.length) {
      setKept(new Set([...openRef.current, ...up]));
      await load(missing);
    }
    setFocus(path);
    window.setTimeout(() => box.current?.querySelector(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'nearest' }), 30);
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  const file = work.file();
  useEffect(() => { if (file) void show(file); }, [file, show]);
  useEffect(() => {
    const on = (e: Event): void => void show((e as CustomEvent).detail as string);
    window.addEventListener('cv:reveal', on);
    return () => window.removeEventListener('cv:reveal', on);
  }, [show]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    const walk = (folder: string, depth: number): void => {
      for (const e of lists[folder] ?? []) {
        out.push({ ...e, depth });
        if (e.folder && open.has(e.path)) walk(e.path, depth + 1);
      }
    };
    walk('', 0);
    return out;
  }, [lists, open]);
  const here = rows.find((r) => r.path === focus);
  at.current = here ? (here.folder ? here.path : parent(here.path)) : '';

  // A new name is typed inside its folder, so the folder opens.
  const typeIn = typing && typing.kind !== 'rename' ? typing.in : null;
  useEffect(() => { if (typeIn && !openRef.current.has(typeIn)) toggle(typeIn, true); }, [typeIn]); // eslint-disable-line react-hooks/exhaustive-deps

  const done = async (name: string): Promise<void> => {
    const t = typing!;
    const clean = name.trim().replace(/^\/+|\/+$/g, '');
    if (!clean) return setTyping(null);
    if (t.kind === 'rename') {
      const to = parent(t.path) ? `${parent(t.path)}/${clean}` : clean;
      if (await rename(t.path, to)) { setTyping(null); setFocus(to); }
      return;
    }
    const path = t.in ? `${t.in}/${clean}` : clean;
    try {
      await api('/api/files/make', { path: root, file: path, folder: t.kind === 'folder' });
      setTyping(null);
      await load(['', ...openRef.current]);
      if (t.kind === 'file') work.open(path);
      else void show(path);
    } catch (err) {
      sayError(err);
    }
  };

  const go = (r: Entry, keep = false): void => {
    setFocus(r.path);
    if (r.folder) toggle(r.path);
    else { cv.select(r.path); work.open(r.path, { preview: !keep }); }
  };
  const onKey = (e: React.KeyboardEvent): void => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const i = rows.findIndex((r) => r.path === focus);
    const r = rows[i];
    const to = (n: number): void => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, n))];
      if (!next) return;
      setFocus(next.path);
      box.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(next.path)}"]`)?.focus();
    };
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
    if (e.key === 'ArrowDown') to(i + 1);
    else if (e.key === 'ArrowUp') to(i - 1);
    else if (e.key === 'Home') to(0);
    else if (e.key === 'End') to(rows.length - 1);
    else if (!r || !plain) return;
    else if (e.key === 'ArrowRight') { if (r.folder && !open.has(r.path)) toggle(r.path, true); else if (r.folder) to(i + 1); }
    else if (e.key === 'ArrowLeft') { if (r.folder && open.has(r.path)) toggle(r.path, false); else to(rows.findIndex((x) => x.path === parent(r.path))); }
    else if (e.key === 'Enter' || e.key === ' ') go(r, e.key === 'Enter');
    else if (e.key === 'F2') setTyping({ kind: 'rename', path: r.path, folder: r.folder });
    else if (e.key === 'Delete') void removeFile(r.path, r.folder);
    else return;
    e.preventDefault();
  };

  useEffect(() => {
    if (!menu) return undefined;
    const off = (e: Event): void => { if (!(e.target as Element).closest?.('.filemenu')) setMenu(null); };
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); setMenu(null); } };
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', esc, true);
    box.current?.parentElement?.querySelector<HTMLElement>('.filemenu button')?.focus();
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', esc, true); };
  }, [menu]);
  const act = (f: () => void) => (): void => { setMenu(null); f(); };

  const dropOn = (folder: string) => ({
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('cv/path')) { e.preventDefault(); e.stopPropagation(); setDrop(folder); } },
    onDrop: (e: React.DragEvent) => {
      const from = e.dataTransfer.getData('cv/path');
      e.preventDefault();
      e.stopPropagation();
      setDrop(null);
      const to = folder ? `${folder}/${from.split('/').pop()}` : from.split('/').pop()!;
      if (!from || to === from || folder === from || folder.startsWith(`${from}/`)) return;
      void rename(from, to).then((ok) => { if (ok) { if (folder && !openRef.current.has(folder)) toggle(folder, true); say(`Moved to ${folder || 'the project folder'}`, { action: { label: 'Undo', run: () => void rename(to, from) } }); } });
    },
  });
  const input = (depth: number, value: string, folder: boolean): JSX.Element => <NameBox key="typing" depth={depth} value={value} folder={folder} onDone={done} onStop={() => setTyping(null)} />;

  return (
    <>
      <div className={`tree${drop === '' ? ' into' : ''}`} role="tree" aria-label="Files" ref={box} onKeyDown={onKey} onDragLeave={() => setDrop(null)} {...dropOn('')} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, row: null }); }}>
        {typing && typing.kind !== 'rename' && !typing.in && input(0, '', typing.kind === 'folder')}
        {rows.map((r, i) => {
          if (typing?.kind === 'rename' && typing.path === r.path) return input(r.depth, r.name, r.folder);
          const st = marks.status.get(r.path);
          const bad = marks.broken && !r.folder && (r.path === marks.broken || r.path.endsWith(`/${marks.broken}`) || marks.broken.endsWith(`/${r.path}`));
          return [
            <div
              key={r.path}
              role="treeitem"
              aria-level={r.depth + 1}
              aria-expanded={r.folder ? open.has(r.path) : undefined}
              aria-selected={focus === r.path}
              tabIndex={focus === r.path || (!here && i === 0) ? 0 : -1}
              data-path={r.path}
              title={r.path}
              className={`tr${file === r.path ? ' cur' : ''}${focus === r.path ? ' at' : ''}${r.ignored ? ' dim' : ''}${st ? ` s-${st}` : r.folder && marks.inside.has(r.path) ? ' s-M' : ''}${drop === r.path ? ' into' : ''}`}
              style={{ paddingLeft: 8 + r.depth * 14 }}
              draggable
              onDragStart={(e) => { e.dataTransfer.setData('cv/path', r.path); e.dataTransfer.effectAllowed = 'move'; }}
              {...dropOn(r.folder ? r.path : parent(r.path))}
              onFocus={() => setFocus(r.path)}
              onClick={() => go(r)}
              onDoubleClick={() => !r.folder && work.pin(`file:${r.path}`)}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setFocus(r.path); setMenu({ x: e.clientX, y: e.clientY, row: r }); }}
            >
              {r.folder ? <span className={`tw${open.has(r.path) ? ' open' : ''}`}><Ico name="right" size={13} /></span> : <span className="tw" />}
              {r.folder ? <span className="fic f-folder" aria-hidden="true"><Ico name="folder" size={14} /></span> : <FileIcon path={r.path} />}
              <span className="tn1">{r.name}</span>
              {bad && <span className="bd e" title="The last test run broke here">!</span>}
              {marks.touched.has(r.path) && <span className="live" title="Changed by an agent" />}
              {st && !r.folder && <span className={`bd ${st}`} title={st === 'A' ? 'New' : st === 'D' ? 'Deleted' : 'Changed'}>{st}</span>}
            </div>,
            typing && typing.kind !== 'rename' && typing.in === r.path ? input(r.depth + 1, '', typing.kind === 'folder') : null,
          ];
        })}
        {error && <p className="badtxt pad">{error}</p>}
        {!error && lists[''] && rows.length === 0 && !typing && <p className="mut pad">This folder is empty. Make a file, or ask the Chat to start the project.</p>}
      </div>
      {menu && (
        <div className="menu filemenu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - (menu.row ? 300 : 90)) }}>
          {menu.row && !menu.row.folder && <button role="menuitem" onClick={act(() => go(menu.row!, true))}>Open</button>}
          <button role="menuitem" onClick={act(() => setTyping({ kind: 'file', in: menu.row ? (menu.row.folder ? menu.row.path : parent(menu.row.path)) : '' }))}>New file…</button>
          <button role="menuitem" onClick={act(() => setTyping({ kind: 'folder', in: menu.row ? (menu.row.folder ? menu.row.path : parent(menu.row.path)) : '' }))}>New folder…</button>
          {menu.row && (
            <>
              <hr />
              {menu.row.folder && <button role="menuitem" onClick={act(() => work.search('', menu.row!.path))}>Find in this folder…</button>}
              {menu.row.folder && may('howItWorks') && <button role="menuitem" onClick={act(() => openHow('folder', menu.row!.path))}>How this folder works</button>}
              <button role="menuitem" onClick={act(() => { toChat(null); window.dispatchEvent(new CustomEvent('cv:draft', { detail: `Look at ${menu.row!.path}. ` })); })}>Ask in the Chat</button>
              <button role="menuitem" onClick={act(() => { void navigator.clipboard.writeText(menu.row!.path); say('Path copied'); })}>Copy the path</button>
              <hr />
              <button role="menuitem" onClick={act(() => setTyping({ kind: 'rename', path: menu.row!.path, folder: menu.row!.folder }))}>Rename… <kbd>F2</kbd></button>
              <button role="menuitem" className="danger" onClick={act(() => void removeFile(menu.row!.path, menu.row!.folder))}>Delete <kbd>Del</kbd></button>
            </>
          )}
        </div>
      )}
    </>
  );
}

function NameBox({ depth, value, folder, onDone, onStop }: { depth: number; value: string; folder: boolean; onDone: (v: string) => Promise<void>; onStop: () => void }): JSX.Element {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.setSelectionRange(0, folder || value.lastIndexOf('.') < 1 ? value.length : value.lastIndexOf('.'));
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const end = (keep: boolean): void => {
    if (over.current) return;
    over.current = true;
    if (keep) void onDone(v).finally(() => (over.current = false));
    else onStop();
  };
  return (
    <div className="tr typing" style={{ paddingLeft: 8 + depth * 14 }}>
      <span className="tw" />
      {folder ? <span className="fic f-folder"><Ico name="folder" size={14} /></span> : <FileIcon path={v || 'x'} />}
      <input ref={ref} type="text" value={v} spellCheck={false} aria-label={value ? 'New name' : folder ? 'Name of the new folder' : 'Name of the new file'} onChange={(e) => setV(e.target.value)} onBlur={() => end(!!v && v !== value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); }} />
    </div>
  );
}

function Features(): JSX.Element {
  const { analysis, select, may } = useCv();
  const { status, touched } = useMarks();
  const [shut, setShut] = useState<Set<string>>(new Set());
  const cur = work.file();
  if (!analysis?.features.length) return <p className="mut pad">No features found in the file names yet.</p>;
  return (
    <div className="tree feats">
      {may('howItWorks') && <button className="tr howlink" onClick={() => openHow()}><Ico name="layout" size={14} /><span className="tn1">See how they work</span></button>}
      {analysis.features.map((f) => (
        <div key={f.id}>
          <button className="tr feat" aria-expanded={!shut.has(f.id)} onClick={() => setShut((s) => { const n = new Set(s); n.has(f.id) ? n.delete(f.id) : n.add(f.id); return n; })}>
            <span className={`tw${shut.has(f.id) ? '' : ' open'}`}><Ico name="right" size={13} /></span>
            <span className="tn1">{f.name}</span>
            <em>{f.files.length}</em>
          </button>
          {!shut.has(f.id) && f.files.map((x) => {
            const st = status.get(x.path);
            return (
              <button key={x.path} className={`tr${cur === x.path ? ' cur' : ''}${st ? ` s-${st}` : ''}`} style={{ paddingLeft: 22 }} title={x.path} onClick={() => { select(x.path); work.open(x.path, { preview: true }); }} onDoubleClick={() => work.pin(`file:${x.path}`)}>
                <FileIcon path={x.path} />
                <span className="tn1">{x.path.split('/').pop()}</span>
                <span className="dir">{parent(x.path)}</span>
                {touched.has(x.path) && <span className="live" title="Changed by an agent" />}
                {st && <span className={`bd ${st}`}>{st}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
