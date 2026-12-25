/** The middle of the window: tabs, the code editor, changes side by side, and the AI's proposal for a file. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type * as Monaco from 'monaco-editor';
import { api } from './api.js';
import { AIBar } from './aiedit.js';
import { lineDiff } from './diff.js';
import { withKey } from './keymap.js';
import { Ico } from './icons.js';
import { Md } from './md.js';
import { useCv } from './state.js';
import { VizWidget } from './viz.js';
import { loadMonaco, prefs, say, sayError, setCursor, setFormatter, toChat, usePrefs, useWork, work, type Doc, type Prefs, type Selection, type Tab } from './work.js';

const MAC = /mac/i.test(navigator.platform);
/** "Ctrl+Shift+P" as this computer writes it. */
export const keys = (k: string): string => (MAC ? k.replace('Ctrl+', '⌘').replace('Shift+', '⇧').replace('Alt+', '⌥') : k);

type M = typeof Monaco;
type Code = Monaco.editor.IStandaloneCodeEditor;
let live: Code | null = null;
/** The code editor on the screen, for the commands and shortcuts of the window. */
export const liveEditor = (): Code | null => live;

/** Every place that says the name under the cursor. */
export function findUsages(): void {
  const at = live?.getPosition();
  const word = at && live?.getModel()?.getWordAtPosition(at)?.word;
  if (word) work.search(word, '', true);
}

export function selection(): Selection | null {
  const m = live?.getModel();
  const s = live?.getSelection();
  const path = m && work.pathOf(m);
  if (!m || !s || !path || s.isEmpty()) return null;
  const last = s.endColumn === 1 && s.endLineNumber > s.startLineNumber ? s.endLineNumber - 1 : s.endLineNumber;
  return { path, first: s.startLineNumber, last, text: m.getValueInRange(s), language: m.getLanguageId() };
}

/** Opens the AI prompt over the file on the screen, for the selected lines when some are. */
export function askAI(): void {
  const path = work.file();
  const s = selection();
  const tab = work.get().tabs.find((t) => t.id === work.get().active);
  if (!path) return say('Open a file first, then tell the AI how to change it.');
  if (tab?.kind === 'diff') work.open(path);
  work.put({ ask: { path, lines: s ? [s.first, s.last] : null, n: (work.get().ask?.n ?? 0) + 1 }, proposal: null });
}

function useMonaco(): { m: M | null; error: string } {
  const [m, set] = useState<M | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let on = true;
    loadMonaco().then((x) => on && set(x), () => on && setError('The editor could not start. Reload the window (Ctrl+R).'));
    return () => { on = false; };
  }, []);
  return { m, error };
}

const family = (): string => getComputedStyle(document.documentElement).getPropertyValue('--code');
const options = (p: Prefs): Monaco.editor.IEditorOptions & Monaco.editor.IGlobalEditorOptions => ({
  fontFamily: family(),
  fontSize: p.size,
  lineHeight: Math.round(p.size * 1.6),
  minimap: { enabled: p.minimap, renderCharacters: false, maxColumn: 90 },
  wordWrap: p.wrap ? 'on' : 'off',
  automaticLayout: true,
  scrollBeyondLastLine: false,
  smoothScrolling: true,
  padding: { top: 10, bottom: 10 },
  renderLineHighlight: 'all',
  bracketPairColorization: { enabled: false },
  guides: { indentation: true },
  stickyScroll: { enabled: true },
  fixedOverflowWidgets: true,
  inlineSuggest: { enabled: p.suggest },
  scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
  overviewRulerBorder: false,
  lineNumbersMinChars: 4,
});

// ---------- tabs ----------

const nameOf = (p: string): string => p.split('/').pop() ?? p;

function Tabs(): JSX.Element {
  const w = useWork();
  const strip = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  useEffect(() => void strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), [w.active, w.tabs.length]);
  useEffect(() => {
    if (!menu) return undefined;
    const off = (e: Event): void => { if (!(e.target as Element).closest?.('.tabmenu')) setMenu(null); };
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); setMenu(null); } };
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', esc, true); };
  }, [menu]);
  const twice = useMemo(() => {
    const seen = new Map<string, Set<string>>();
    for (const t of w.tabs) if (t.kind !== 'viz') seen.set(nameOf(t.path), (seen.get(nameOf(t.path)) ?? new Set()).add(t.path));
    return seen;
  }, [w.tabs]);
  const act = (f: () => void) => (): void => { setMenu(null); f(); };
  const others = (keep: (i: number, at: number) => boolean): void => {
    const at = w.tabs.findIndex((t) => t.id === menu!.id);
    void work.close(w.tabs.filter((_, i) => !keep(i, at)).map((t) => t.id));
  };
  const menuPath = menu && w.tabs.find((t) => t.id === menu.id);
  return (
    <div className="tabs" role="tablist" aria-label="Open files" ref={strip} onWheel={(e) => { if (strip.current && !e.deltaX) strip.current.scrollLeft += e.deltaY; }}>
      {w.tabs.map((t: Tab) => {
        const d = t.kind === 'viz' ? undefined : w.docs[t.path];
        const name = t.kind === 'viz' ? 'Visualizer' : nameOf(t.path);
        const more = t.kind !== 'viz' && (twice.get(name)?.size ?? 0) > 1 ? t.path.split('/').slice(-2, -1)[0] : '';
        const tip = t.kind === 'viz' ? name : `${t.path}${t.kind === 'diff' ? (t.staged ? ' (staged changes)' : ' (changes)') : ''}${d?.dirty ? ', not saved' : ''}${d?.gone ? ', deleted' : ''}`;
        return (
          <div key={t.id} className={`tab${w.active === t.id ? ' on' : ''}${w.preview === t.id ? ' pre' : ''}${d?.dirty ? ' dirty' : ''}${d?.gone ? ' gone' : ''}`} onContextMenu={(e) => { e.preventDefault(); setMenu({ id: t.id, x: e.clientX, y: e.clientY }); }} onAuxClick={(e) => e.button === 1 && void work.close([t.id])}>
            <button role="tab" aria-selected={w.active === t.id} title={tip} onClick={() => work.activate(t.id)} onDoubleClick={() => work.pin(t.id)}>
              {t.kind === 'viz' ? <Ico name="feature" size={14} /> : t.kind === 'diff' ? <Ico name="diff" size={13} /> : <FileIcon path={t.path} />}
              <span>{name}</span>
              {more && <em>{more}</em>}
            </button>
            <button className="tabx" title={d?.dirty ? 'Close (not saved)' : withKey('Close', 'close')} aria-label={`Close ${name}`} onClick={() => void work.close([t.id])}><i aria-hidden="true" /><Ico name="close" size={13} /></button>
          </div>
        );
      })}
      {menu && (
        <div className="menu tabmenu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: menu.y }}>
          <button role="menuitem" onClick={act(() => void work.close([menu.id]))}>Close</button>
          <button role="menuitem" onClick={act(() => others((i, at) => i === at))}>Close the others</button>
          <button role="menuitem" onClick={act(() => others((i, at) => i <= at))}>Close to the right</button>
          <button role="menuitem" onClick={act(() => void work.close(w.tabs.map((t) => t.id)))}>Close all</button>
          {menuPath && menuPath.kind !== 'viz' && <button role="menuitem" onClick={act(() => { void navigator.clipboard.writeText(menuPath.path); say('Path copied'); })}>Copy the path</button>}
        </div>
      )}
    </div>
  );
}

const KINDS: [RegExp, string][] = [
  [/\.(tsx?|mts|cts|jsx?|mjs|cjs|vue|svelte)$/i, 'code'], [/\.(py|rb|go|rs|java|kt|cs|php|c|h|cpp|swift|dart|sh|ps1|sql)$/i, 'lang'], [/\.(css|scss|less|html?|svg)$/i, 'look'],
  [/\.(json|ya?ml|toml|ini|env|lock|xml|csv)$|^\.|^Dockerfile|^Makefile/i, 'data'], [/\.(md|mdx|txt|rst|pdf)$|^LICENSE|^README/i, 'docs'],
];
export function FileIcon({ path }: { path: string }): JSX.Element {
  const name = nameOf(path);
  return <span className={`fic f-${KINDS.find(([re]) => re.test(name))?.[1] ?? 'other'}`} aria-hidden="true"><Ico name="file" size={14} /></span>;
}

// ---------- the area ----------

export function EditorArea(): JSX.Element {
  const w = useWork();
  const tab = w.tabs.find((t) => t.id === w.active);
  return (
    <section className="pane codepane" aria-label="Editor">
      <Tabs />
      {tab?.kind === 'viz' ? <VizWidget /> : tab?.kind === 'diff' ? <Changes key={tab.id} path={tab.path} staged={tab.staged} /> : tab ? <FileView path={tab.path} /> : null}
    </section>
  );
}

function Crumbs({ path, doc }: { path: string; doc: Doc | undefined }): JSX.Element {
  const cv = useCv();
  const parts = path.split('/');
  const changedNow = cv.git?.files.find((f) => f.path === path && f.unstaged && f.status === 'M');
  const md = /\.(md|mdx)$/i.test(path);
  return (
    <div className="crumbs">
      <button className="crumb" title="Show in the Explorer" onClick={() => { work.put({ view: 'explorer', side: true }); window.setTimeout(() => window.dispatchEvent(new CustomEvent('cv:reveal', { detail: path })), 0); }}>
        {parts.map((p, i) => <span key={i} className={i === parts.length - 1 ? 'last' : ''}>{p}</span>)}
      </button>
      {doc?.readonly && <span className="chip" title={doc.truncated ? 'Only the first part of this file is open' : 'This file is not in the UTF-8 encoding'}>Read only</span>}
      <span className="sp" />
      {changedNow && <button className="ico" title="Show what changed" aria-label="Show what changed" onClick={() => work.openDiff(path, false, false)}><Ico name="diff" size={15} /></button>}
      {md && <button className="ico" title="Preview" aria-label="Preview" aria-pressed={previews.has(path)} onClick={() => { previews.has(path) ? previews.delete(path) : previews.add(path); work.put({}); }}><Ico name="eye" size={15} /></button>}
      {doc?.model && !doc.readonly && <button className="btn sm ib" title={withKey('Change this file with AI', 'ask')} onClick={askAI}><Ico name="sparkle" size={13} /> Edit with AI</button>}
    </div>
  );
}
const previews = new Set<string>();

function FileView({ path }: { path: string }): JSX.Element {
  const w = useWork();
  const d = w.docs[path];
  const proposal = w.proposal?.path === path ? w.proposal : null;
  return (
    <>
      <Crumbs path={path} doc={d} />
      {d?.theirs !== null && d?.theirs !== undefined && (
        <div className="conflict" role="alert">
          <span><b>This file changed on the disk</b> while you have changes here that are not saved.</span>
          <span className="sp" />
          <button className="btn sm" onClick={() => work.settle(path, 'theirs')}>Use the file on the disk</button>
          <button className="btn sm" onClick={() => work.settle(path, 'mine')}>Keep mine</button>
        </div>
      )}
      {d?.gone && d.model && <div className="conflict" role="status"><span>This file is not on the disk any more. Saving makes it again.</span></div>}
      {d?.error ? (
        <div className="edempty"><p><b>{nameOf(path)}</b></p><p className="mut">{d.error}</p></div>
      ) : proposal ? (
        <Review path={path} />
      ) : previews.has(path) && d?.model ? (
        <div className="mdpreview"><Md text={d.model.getValue()} /></div>
      ) : (
        <CodeView path={path} doc={d} />
      )}
    </>
  );
}

function CodeView({ path, doc }: { path: string; doc: Doc | undefined }): JSX.Element {
  const { m, error } = useMonaco();
  const host = useRef<HTMLDivElement>(null);
  const [ed, setEd] = useState<Code | null>(null);
  const p = usePrefs();
  const w = useWork();
  const cv = useCv();
  const model = doc?.model ?? null;

  useEffect(() => {
    if (!m || !host.current) return undefined;
    const e = m.editor.create(host.current, { ...options(prefs.get()), model: null, ariaLabel: 'Code' });
    live = e;
    const tell = (): void => {
      const mod = e.getModel();
      const s = e.getSelection();
      if (!mod || !s) return setCursor(null);
      setCursor({ line: s.positionLineNumber, col: s.positionColumn, selected: s.isEmpty() ? 0 : mod.getValueLengthInRange(s), language: m.languages.getLanguages().find((l) => l.id === mod.getLanguageId())?.aliases?.[0] ?? mod.getLanguageId(), eol: mod.getEOL() === '\n' ? 'LF' : 'CRLF', spaces: mod.getOptions().insertSpaces ? mod.getOptions().tabSize : 0 });
    };
    const offs = [e.onDidChangeCursorSelection(tell), e.onDidChangeModel(tell), e.onDidChangeModelLanguage(tell)];
    e.addAction({ id: 'cv.ask', label: 'Edit with AI', contextMenuGroupId: '0_ai', contextMenuOrder: 1, run: askAI });
    e.addAction({ id: 'cv.chat', label: 'Add to the Chat', contextMenuGroupId: '0_ai', contextMenuOrder: 2, precondition: 'editorHasSelection', run: () => toChat(selection()) });
    e.addAction({ id: 'cv.find', label: 'Find in all files', contextMenuGroupId: '0_ai', contextMenuOrder: 3, precondition: 'editorHasSelection', run: () => work.search(selection()?.text.split('\n')[0] ?? '') });
    e.addAction({ id: 'cv.usages', label: 'Find where it is used', contextMenuGroupId: 'navigation', contextMenuOrder: 2, run: findUsages });
    setFormatter(async (x) => { if (work.get().docs[x]?.model === e.getModel()) await e.getAction('editor.action.formatDocument')?.run(); });
    setEd(e);
    return () => {
      const mod = e.getModel();
      const at = mod && work.pathOf(mod);
      if (at) work.putDoc(at, { view: e.saveViewState() });
      offs.forEach((o) => o.dispose());
      if (live === e) live = null;
      setCursor(null);
      setFormatter(null);
      e.dispose();
    };
  }, [m]);

  // Another file: remember where the person was in the old one.
  useEffect(() => {
    if (!ed) return;
    const old = ed.getModel();
    if (old === model) return;
    const at = old && work.pathOf(old);
    const view = ed.saveViewState();
    ed.setModel(model);
    if (at) window.setTimeout(() => work.putDoc(at, { view }), 0);
    if (model) {
      const kept = work.get().docs[path]?.view;
      if (kept) ed.restoreViewState(kept);
    }
  }, [ed, model, path]);

  useEffect(() => ed?.updateOptions({ ...options(p), readOnly: !!doc?.readonly }), [ed, p, doc?.readonly]);

  const shownReveal = useRef(0);
  useEffect(() => {
    const r = w.reveal;
    if (!ed || !model || !r || r.path !== path || shownReveal.current === r.n) return;
    shownReveal.current = r.n;
    if (r.line) {
      ed.setSelection({ startLineNumber: r.line, startColumn: r.col, endLineNumber: r.line, endColumn: r.col + r.len });
      ed.revealLineInCenter(r.line);
    }
    // A single click in a list keeps the keyboard in the list.
    if (r.focus) ed.focus();
  }, [ed, model, path, w.reveal]);

  // Marks in the margin: what differs from git.
  const [was, setWas] = useState<string | null>(null);
  const st = cv.git?.files.find((f) => f.path === path);
  const stamp = `${cv.git?.branch}|${st?.status}|${st?.staged}`;
  useEffect(() => {
    setWas(null);
    if (!cv.git || (st?.status === 'A' && !st.staged)) return undefined;
    let on = true;
    api<{ was: string }>('/api/git/versions', { path: w.root, file: path }).then((r) => on && setWas(r.was), () => undefined);
    return () => { on = false; };
  }, [path, w.root, stamp, cv.git === null, doc?.base]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ed || !m || !model || !was) return undefined;
    const marks = ed.createDecorationsCollection();
    let t = 0;
    const draw = (): void => void marks.set(changesOf(was, model.getValue()).map(([kind, a, b]) => ({ range: new m.Range(a, 1, b, 1), options: { isWholeLine: true, linesDecorationsClassName: `gmark ${kind}`, overviewRuler: { color: kind === 'add' ? '#4cc38a99' : kind === 'del' ? '#f47a7499' : '#4d9ff699', position: m.editor.OverviewRulerLane.Left } } })));
    draw();
    const off = model.onDidChangeContent(() => { window.clearTimeout(t); t = window.setTimeout(draw, 300); });
    return () => { window.clearTimeout(t); off.dispose(); marks.clear(); };
  }, [ed, m, model, was]);

  const ask = w.ask?.path === path ? w.ask : null;
  const top = (): number => {
    if (!ask?.lines || !ed) return 10;
    const y = ed.getScrolledVisiblePosition({ lineNumber: ask.lines[0], column: 1 })?.top ?? 10;
    const h = host.current?.clientHeight ?? 400;
    return Math.max(10, Math.min(y > 170 ? y - 160 : y + 26 * Math.min(6, ask.lines[1] - ask.lines[0] + 1), h - 190));
  };
  const at = useMemo(top, [ask?.n, ed]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="codebox">
      <div className="monaco" ref={host} />
      {(error || !model) && <div className="edempty"><p className={error ? 'badtxt' : 'mut'} role="status">{error || `Opening ${nameOf(path)}…`}</p></div>}
      {ask && model && (
        <div className="askbox" style={{ top: at }} role="dialog" aria-label="Edit with AI" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); work.put({ ask: null }); ed?.focus(); } }}>
          <div className="askhead">
            <b>{ask.lines ? (ask.lines[0] === ask.lines[1] ? `Edit line ${ask.lines[0]}` : `Edit lines ${ask.lines[0]} to ${ask.lines[1]}`) : `Edit ${nameOf(path)}`}</b>
            <span className="sp" />
            <button className="ico" title="Close (Esc)" aria-label="Close" onClick={() => { work.put({ ask: null }); ed?.focus(); }}><Ico name="close" size={14} /></button>
          </div>
          <AIBar root={w.root} file={path} focusKey={ask.n} lines={ask.lines} content={() => work.textOf(path) ?? ''} onProposal={(edit) => work.put({ proposal: { path, edit }, ask: null })} />
        </div>
      )}
    </div>
  );
}

/** Groups of lines that differ: added, changed, or a place where lines are gone. Line numbers are of the new text. */
export function changesOf(before: string, after: string): ['add' | 'mod' | 'del', number, number][] {
  const out: ['add' | 'mod' | 'del', number, number][] = [];
  const rows = lineDiff(before, after).rows;
  let line = 1;
  for (let i = 0; i < rows.length; ) {
    const r = rows[i]!;
    if (r.kind === 'gap' || r.kind === 'same') {
      line = r.kind === 'gap' ? line + (r.hidden ?? 0) : (r.b ?? line) + 1;
      i++;
      continue;
    }
    let add = 0;
    let del = 0;
    for (; rows[i]?.kind === 'add' || rows[i]?.kind === 'del'; i++) rows[i]!.kind === 'add' ? add++ : del++;
    if (add) out.push([del ? 'mod' : 'add', line, line + add - 1]);
    else out.push(['del', Math.max(1, line - 1), Math.max(1, line - 1)]);
    line += add;
  }
  return out;
}

// ---------- two versions side by side ----------

function DiffBox({ was, now, path, onReady }: { was: string; now: string | Monaco.editor.ITextModel; path: string; onReady?: (e: Monaco.editor.IStandaloneDiffEditor) => void }): JSX.Element {
  const { m, error } = useMonaco();
  const host = useRef<HTMLDivElement>(null);
  const p = usePrefs();
  const ed = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null);
  useEffect(() => {
    if (!m || !host.current) return undefined;
    const e = m.editor.createDiffEditor(host.current, { ...options(prefs.get()), minimap: { enabled: false }, readOnly: typeof now === 'string', originalEditable: false, renderSideBySide: true, useInlineViewWhenSpaceIsLimited: true, renderSideBySideInlineBreakpoint: 760, hideUnchangedRegions: { enabled: true }, renderOverviewRuler: false, originalAriaLabel: 'Before', modifiedAriaLabel: 'After' });
    const language = typeof now === 'string' ? m.languages.getLanguages().find((l) => l.extensions?.some((x) => path.toLowerCase().endsWith(x)) || l.filenames?.includes(nameOf(path)))?.id : now.getLanguageId();
    const a = m.editor.createModel(was, language);
    const b = typeof now === 'string' ? m.editor.createModel(now, language) : now;
    e.setModel({ original: a, modified: b });
    const first = e.onDidUpdateDiff(() => { first.dispose(); const c = e.getLineChanges()?.[0]; if (c) e.getModifiedEditor().revealLineNearTop(Math.max(1, c.modifiedStartLineNumber - 2)); });
    ed.current = e;
    onReady?.(e);
    return () => {
      e.setModel(null);
      e.dispose();
      a.dispose();
      if (typeof now === 'string') b.dispose();
    };
  }, [m, was, now, path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => ed.current?.updateOptions({ fontSize: p.size, lineHeight: Math.round(p.size * 1.6), wordWrap: p.wrap ? 'on' : 'off' }), [p]);
  return <div className="codebox"><div className="monaco" ref={host} />{error && <div className="edempty"><p className="badtxt">{error}</p></div>}</div>;
}

function Changes({ path, staged }: { path: string; staged: boolean }): JSX.Element {
  const cv = useCv();
  const w = useWork();
  const [two, setTwo] = useState<{ was: string; now: string | null } | null>(null);
  const [error, setError] = useState('');
  const f = cv.git?.files.find((x) => x.path === path);
  const doc = w.docs[path];
  // Asked again when the file, its staging or the branch changed.
  const stamp = `${cv.git?.branch}|${f?.staged}|${f?.unstaged}|${f?.add}|${f?.del}`;
  const box = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null);
  useEffect(() => {
    let on = true;
    api<{ was: string; now: string | null }>('/api/git/versions', { path: w.root, file: path, staged }).then((r) => { if (on) { setError(''); setTwo((old) => (old && old.was === r.was && old.now === r.now ? old : r)); } }, (e: unknown) => on && setError(e instanceof Error ? e.message : 'Could not read the changes'));
    return () => { on = false; };
  }, [w.root, path, staged, stamp]);
  const now = staged ? two?.now : doc?.model ?? (doc?.error ? '' : null);
  const step = (by: 'next' | 'previous'): void => box.current?.goToDiff(by);
  return (
    <>
      <div className="crumbs">
        <button className="crumb" title="Open the file" onClick={() => work.open(path)}><span className="last">{path}</span></button>
        <span className="mut small what">{staged ? 'last commit → staged' : f?.staged ? 'staged → now' : 'last commit → now'}</span>
        <span className="sp" />
        <button className="ico" title="The change before" aria-label="The change before" onClick={() => step('previous')}><Ico name="up" size={15} /></button>
        <button className="ico" title="The next change" aria-label="The next change" onClick={() => step('next')}><Ico name="down" size={15} /></button>
        <button className="btn sm" onClick={() => work.open(path)}>Open the file</button>
        {f && (staged ? f.staged : f.unstaged) && <button className="btn sm" onClick={() => void cv.gitAct('/api/git/stage', { files: [path], stage: !staged })}>{staged ? 'Unstage' : 'Stage'}</button>}
      </div>
      {error ? <div className="edempty"><p className="mut">{error}</p></div> : two && now !== null && now !== undefined ? <DiffBox was={two.was} now={now} path={path} onReady={(e) => (box.current = e)} /> : <div className="edempty"><p className="mut" role="status">Reading the changes…</p></div>}
    </>
  );
}

/** What the AI wants to change. Accept puts it in the file as one step, which Ctrl+Z takes back. */
function Review({ path }: { path: string }): JSX.Element | null {
  const w = useWork();
  const edit = w.proposal?.edit;
  const count = useMemo(() => (edit ? lineDiff(edit.original, edit.updated) : { added: 0, removed: 0 }), [edit]);
  if (!edit) return null;
  const drop = (): void => work.put({ proposal: null });
  const accept = async (): Promise<void> => {
    if (work.textOf(path)?.replace(/\r\n/g, '\n') !== edit.original.replace(/\r\n/g, '\n')) {
      drop();
      return say('The file changed while you were looking, so nothing was applied. Ask again.', { bad: true });
    }
    const crlf = edit.original.includes('\r\n') && !edit.updated.includes('\r\n');
    work.setText(path, crlf ? edit.updated.replace(/\n/g, '\r\n') : edit.updated);
    drop();
    if (await work.save(path)) say(`Saved: ${edit.summary || 'the change'}`, { action: { label: 'Undo', run: () => { work.setText(path, edit.original); void work.save(path); } } });
  };
  return (
    <>
      <div className="aihead">
        <div>
          <b>{edit.summary || 'Proposed change'}</b>
          <span className="mut small">{edit.model} · {(edit.ms / 1000).toFixed(1)}s · <em className="plus">+{count.added}</em> <em className="minus">−{count.removed}</em></span>
        </div>
        <div className="aiacts">
          <button className="btn sm" onClick={() => { drop(); window.setTimeout(askAI, 60); }}>Try again</button>
          <button className="btn sm" onClick={drop}>Reject</button>
          <button className="big" onClick={() => void accept().catch(sayError)}>Accept</button>
        </div>
      </div>
      <DiffBox was={edit.original} now={edit.updated} path={path} />
    </>
  );
}
