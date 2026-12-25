/** The open files of the window: tabs, their text, what is not saved yet, and what the panes around them show. One
 * store for the whole window, so the Explorer, the search, the palette and the editor act on the same tabs. */
import { useSyncExternalStore } from 'react';
import type * as Monaco from 'monaco-editor';
import { api } from './api.js';
import type { AIEdit } from './ai.js';

export type Tab = { id: string; kind: 'file'; path: string } | { id: string; kind: 'diff'; path: string; staged: boolean } | { id: 'viz'; kind: 'viz' };
export type View = 'explorer' | 'search' | 'scm';
export type PanelId = 'terminal' | 'problems' | 'runs';

export interface Doc {
  path: string;
  model: Monaco.editor.ITextModel | null;
  /** The file as it was last read or written. Saving is refused when the disk holds something else. */
  base: string;
  /** The model's version that is on the disk. */
  saved: number;
  dirty: boolean;
  readonly: boolean;
  truncated: boolean;
  /** What is on the disk now, when it changed while there are unsaved changes here. */
  theirs: string | null;
  gone: boolean;
  error: string;
  view: Monaco.editor.ICodeEditorViewState | null;
}

export interface Mark {
  path: string;
  line: number;
  col: number;
  message: string;
  bad: boolean;
}

export interface Flash {
  id: number;
  text: string;
  bad?: boolean;
  action?: { label: string; run: () => void };
}

export interface Question {
  title: string;
  body: string;
  yes: string;
  no?: string;
  answer: (a: 'yes' | 'no' | 'cancel') => void;
}

export interface Selection {
  path: string;
  first: number;
  last: number;
  text: string;
  language: string;
}

interface State {
  root: string;
  tabs: Tab[];
  active: string | null;
  /** The tab that a single click opened. The next single click takes its place. */
  preview: string | null;
  docs: Record<string, Doc>;
  reveal: { path: string; line: number; col: number; len: number; n: number; focus: boolean } | null;
  view: View;
  side: boolean;
  chat: boolean;
  panel: PanelId | null;
  marks: Mark[];
  flash: Flash | null;
  question: Question | null;
  /** The AI prompt is open over a file, for the selected lines or the whole file. */
  ask: { path: string; lines: [number, number] | null; n: number } | null;
  proposal: { path: string; edit: AIEdit } | null;
  suggestError: string;
  find: { text: string; include: string; n: number; /** The whole word with these capitals: where a name is used. */ exact?: boolean };
  rename: number;
}

const start: State = {
  root: '', tabs: [], active: null, preview: null, docs: {}, reveal: null, view: 'explorer', side: true, chat: true, panel: null, marks: [], flash: null, question: null, ask: null, proposal: null, suggestError: '',
  find: { text: '', include: '', n: 0 }, rename: 0,
};

let state = start;
const subs = new Set<() => void>();
const put = (p: Partial<State>): void => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
const putDoc = (path: string, p: Partial<Doc>): void => {
  const d = state.docs[path];
  if (d) put({ docs: { ...state.docs, [path]: { ...d, ...p } } });
};
const sub = (f: () => void): (() => void) => (subs.add(f), () => void subs.delete(f));
export const useWork = (): State => useSyncExternalStore(sub, () => state);

let loading: Promise<typeof Monaco> | null = null;
export const loadMonaco = (): Promise<typeof Monaco> => (loading ??= import('./monaco.js').then((m) => m.monaco).catch((err: unknown) => { loading = null; throw err; }));

const read = <T,>(key: string, fallback: T): T => {
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(key) ?? 'null') as T) };
  } catch {
    return fallback;
  }
};
const write = (key: string, v: unknown): void => {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // A full store only means that this is not remembered.
  }
};

// ---------- settings of the editor ----------
export interface Prefs {
  size: number;
  tab: number;
  wrap: boolean;
  minimap: boolean;
  autosave: boolean;
  format: boolean;
  suggest: boolean;
}
const PREFS: Prefs = { size: 13, tab: 2, wrap: false, minimap: false, autosave: false, format: false, suggest: false };
let prefsNow = read('cv.editor', PREFS);
const prefSubs = new Set<() => void>();
export const prefs = {
  get: (): Prefs => prefsNow,
  set: (p: Partial<Prefs>): void => {
    prefsNow = { ...prefsNow, ...p };
    write('cv.editor', prefsNow);
    prefSubs.forEach((f) => f());
  },
};
export const usePrefs = (): Prefs => useSyncExternalStore((f) => (prefSubs.add(f), () => void prefSubs.delete(f)), () => prefsNow);

// ---------- where the cursor is, apart from the rest: it changes with every key ----------
export interface Cursor { line: number; col: number; selected: number; language: string; eol: string; spaces: number }
let cursorNow: Cursor | null = null;
const cursorSubs = new Set<() => void>();
export const setCursor = (c: Cursor | null): void => {
  cursorNow = c;
  cursorSubs.forEach((f) => f());
};
export const useCursor = (): Cursor | null => useSyncExternalStore((f) => (cursorSubs.add(f), () => void cursorSubs.delete(f)), () => cursorNow);

// ---------- short messages with an undo, and questions ----------
let flashes = 0;
let flashTimer = 0;
export function say(text: string, more: { bad?: boolean; action?: Flash['action'] } = {}): void {
  const id = ++flashes;
  put({ flash: { id, text, ...more } });
  window.clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => state.flash?.id === id && put({ flash: null }), more.action || more.bad ? 12_000 : 4000);
}
export const hush = (): void => put({ flash: null });
export function sayError(err: unknown): void {
  const p = (err as { problem?: { what: string; why?: string[]; next?: string } } | null)?.problem;
  say(p ? [p.what, p.why?.[0], p.next].filter(Boolean).join('. ').replace(/\.\./g, '.') : err instanceof Error ? err.message : 'That did not work', { bad: true });
}
export const question = (q: Omit<Question, 'answer'>): Promise<'yes' | 'no' | 'cancel'> =>
  new Promise((done) => put({ question: { ...q, answer: (a) => { put({ question: null }); done(a); } } }));

// ---------- files ----------
const fileId = (path: string): string => `file:${path}`;
const text = (m: Monaco.editor.ITextModel): string => m.getValue(0, true);
let backupTimer = 0;
const autosaves = new Map<string, number>();

function changed(path: string): void {
  const d = state.docs[path];
  if (!d?.model) return;
  const dirty = d.model.getAlternativeVersionId() !== d.saved;
  if (dirty !== d.dirty) putDoc(path, { dirty });
  if (dirty && state.preview === fileId(path)) put({ preview: null });
  window.clearTimeout(backupTimer);
  backupTimer = window.setTimeout(keepUnsaved, 700);
  window.clearTimeout(autosaves.get(path));
  if (dirty && prefsNow.autosave && d.theirs === null) autosaves.set(path, window.setTimeout(() => void save(path, true), 1000));
}

const unsavedKey = (): string => `cv.unsaved:${state.root}`;
/** Text that was never saved comes back when the window opens again. */
function keepUnsaved(): void {
  if (!state.root) return;
  const kept = Object.values(state.docs).filter((d) => d.dirty && d.model).map((d) => ({ path: d.path, base: d.base, text: text(d.model!) }));
  write(unsavedKey(), kept.length ? kept : null);
}
window.addEventListener('pagehide', keepUnsaved);

interface FileBody { text: string; truncated: boolean; readonly: boolean }
const fetchFile = (path: string): Promise<FileBody> => api<FileBody>('/api/file', { path: state.root, file: path });
const message = (err: unknown): string => (err instanceof Error ? err.message : 'Could not open that file');

async function loadDoc(path: string, mine?: { base: string; text: string }): Promise<void> {
  const root = state.root;
  put({ docs: { ...state.docs, [path]: { path, model: null, base: '', saved: 0, dirty: false, readonly: false, truncated: false, theirs: null, gone: false, error: '', view: null } } });
  try {
    const [m, f] = await Promise.all([loadMonaco(), fetchFile(path).catch((err: unknown) => { if (mine) return null; throw err; })]);
    if (state.root !== root || !state.docs[path]) return;
    const uri = m.Uri.from({ scheme: 'file', path: `/${path}` });
    m.editor.getModel(uri)?.dispose();
    const disk = f?.text ?? '';
    const model = m.editor.createModel(disk, undefined, uri);
    model.updateOptions({ tabSize: prefsNow.tab, insertSpaces: true });
    model.detectIndentation(true, prefsNow.tab);
    const saved = model.getAlternativeVersionId();
    putDoc(path, { model, base: mine && disk !== mine.base ? mine.base : disk, saved, readonly: !!f && (f.readonly || f.truncated), truncated: !!f?.truncated, gone: !f, theirs: mine && f && disk !== mine.base ? disk : null });
    model.onDidChangeContent(() => changed(work.pathOf(model) ?? path));
    if (mine) replaceText(model, mine.text);
  } catch (err) {
    if (state.root === root) putDoc(path, { error: message(err) });
  }
}

/** One step that Ctrl+Z takes back. */
function replaceText(model: Monaco.editor.ITextModel, value: string): void {
  model.pushStackElement();
  model.pushEditOperations([], [{ range: model.getFullModelRange(), text: value.replace(/^\ufeff/, '') }], () => null);
  model.setEOL(value.includes('\r\n') ? 1 : 0);
  model.pushStackElement();
}

function dropDoc(path: string): void {
  const d = state.docs[path];
  if (!d) return;
  const { [path]: _, ...docs } = state.docs;
  put({ docs });
  // The editor lets go of the model first.
  window.setTimeout(() => d.model?.dispose(), 0);
}

/** Reads an open file again. Without unsaved changes the new text is taken over; with them the person decides. */
async function sync(path: string): Promise<void> {
  const d = state.docs[path];
  if (!d || (!d.model && !d.error)) return;
  if (!d.model) return loadDoc(path);
  const root = state.root;
  let f: FileBody;
  try {
    f = await fetchFile(path);
  } catch (err) {
    if (state.root === root && /does not exist/i.test(message(err))) putDoc(path, { gone: true });
    return;
  }
  const now = state.docs[path];
  if (state.root !== root || !now?.model || now.model !== d.model) return;
  if (now.gone) putDoc(path, { gone: false });
  if (f.text === now.base) {
    if (now.theirs !== null) putDoc(path, { theirs: null });
    return;
  }
  if (saving.has(path)) return;
  if (!now.dirty || text(now.model) === f.text) {
    if (text(now.model) !== f.text) replaceText(now.model, f.text);
    putDoc(path, { base: f.text, saved: now.model.getAlternativeVersionId(), dirty: false, theirs: null, readonly: f.readonly || f.truncated, truncated: f.truncated });
  } else putDoc(path, { theirs: f.text });
}

const saving = new Set<string>();
async function save(path: string, quiet = false): Promise<boolean> {
  const d = state.docs[path];
  if (!d?.model || saving.has(path)) return false;
  if (d.readonly) {
    if (!quiet) say(d.truncated ? 'Only the first part of this file is open, so it cannot be saved here.' : 'This file is not in the UTF-8 encoding, so saving here would damage it.', { bad: true });
    return false;
  }
  if (!d.dirty && !d.gone) return true;
  if (d.theirs !== null) {
    if (!quiet) say('The file changed on the disk too. Choose above which text to keep.', { bad: true });
    return false;
  }
  saving.add(path);
  try {
    if (prefsNow.format && !quiet) await formatNow?.(path);
    const at = d.model.getAlternativeVersionId();
    const content = text(d.model);
    if (d.gone) await api('/api/files/make', { path: state.root, file: path });
    await api('/api/file/write', { path: state.root, file: path, content, base: d.gone ? '' : d.base, mine: true });
    putDoc(path, { base: content, saved: at, dirty: d.model.getAlternativeVersionId() !== at, gone: false });
    keepUnsaved();
    window.dispatchEvent(new CustomEvent('cv:saved', { detail: path }));
    return true;
  } catch (err) {
    saving.delete(path);
    await sync(path);
    if (state.docs[path]?.theirs === null) sayError(err);
    return false;
  } finally {
    saving.delete(path);
  }
}
let formatNow: ((path: string) => Promise<void>) | null = null;
export const setFormatter = (f: typeof formatNow): void => void (formatNow = f);

// ---------- tabs ----------
const tabsKey = (): string => `cv.tabs:${state.root}`;
const keepTabs = (): void => {
  if (state.root) write(tabsKey(), { tabs: state.tabs.filter((t) => t.kind !== 'diff'), active: state.active });
};

function show(tab: Tab, preview: boolean): void {
  let { tabs } = state;
  let next = state.preview;
  if (!tabs.some((t) => t.id === tab.id)) {
    const old = preview && next ? tabs.findIndex((t) => t.id === next) : -1;
    if (old >= 0) {
      const gone = tabs[old]!;
      tabs = tabs.map((t, i) => (i === old ? tab : t));
      if (gone.kind === 'file') window.setTimeout(() => dropUnused(gone.path), 0);
    } else {
      const at = tabs.findIndex((t) => t.id === state.active);
      tabs = [...tabs.slice(0, at + 1), tab, ...tabs.slice(at + 1)];
    }
    next = preview ? tab.id : old >= 0 ? null : next;
  } else if (!preview && next === tab.id) next = null;
  put({ tabs, active: tab.id, preview: next });
  keepTabs();
}
const dropUnused = (path: string): void => {
  if (!state.tabs.some((t) => t.kind !== 'viz' && t.path === path)) dropDoc(path);
};

let reveals = 0;
function open(path: string, o: { line?: number; col?: number; len?: number; preview?: boolean } = {}): void {
  if (!state.docs[path] || state.docs[path]?.error) void loadDoc(path);
  show({ id: fileId(path), kind: 'file', path }, !!o.preview);
  put({ reveal: { path, line: o.line ?? 0, col: o.col ?? 1, len: o.len ?? 0, n: ++reveals, focus: !o.preview } });
}
function openDiff(path: string, staged: boolean, preview = true): void {
  if (!staged && !state.docs[path]) void loadDoc(path);
  show({ id: `diff:${staged ? 'index' : 'disk'}:${path}`, kind: 'diff', path, staged }, preview);
}

async function close(ids: string[]): Promise<boolean> {
  for (const id of ids) {
    const t = state.tabs.find((x) => x.id === id);
    if (!t) continue;
    const d = t.kind === 'viz' ? undefined : state.docs[t.path];
    const last = t.kind !== 'viz' && state.tabs.filter((x) => x.kind !== 'viz' && x.path === t.path).length === 1;
    if (d?.dirty && last) {
      put({ active: id });
      const a = await question({ title: `Save the changes to ${d.path.split('/').pop()}?`, body: 'They are lost if you close it without saving.', yes: 'Save', no: 'Do not save' });
      if (a === 'cancel' || (a === 'yes' && !(await save(d.path)))) return false;
    }
    const at = state.tabs.findIndex((x) => x.id === id);
    const tabs = state.tabs.filter((x) => x.id !== id);
    const active = state.active === id ? (tabs[Math.min(at, tabs.length - 1)]?.id ?? null) : state.active;
    put({ tabs, active, preview: state.preview === id ? null : state.preview, ...(t.kind === 'file' && state.ask?.path === t.path ? { ask: null } : {}), ...(t.kind === 'file' && state.proposal?.path === t.path ? { proposal: null } : {}) });
    if (t.kind !== 'viz') dropUnused(t.path);
    keepTabs();
    keepUnsaved();
  }
  return true;
}

const under = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);

/** Tabs follow a file or folder that got another name, with what is not saved in it. */
function moved(from: string, to: string): void {
  const name = (p: string): string => (under(p, from) ? to + p.slice(from.length) : p);
  const unsaved = Object.values(state.docs).filter((d) => under(d.path, from));
  const again = unsaved.map((d) => ({ path: name(d.path), base: d.base, text: d.dirty && d.model ? text(d.model) : null }));
  for (const d of unsaved) dropDoc(d.path);
  const id = (t: Tab): Tab => (t.kind === 'viz' ? t : t.kind === 'file' ? { ...t, path: name(t.path), id: fileId(name(t.path)) } : { ...t, path: name(t.path), id: t.id.replace(t.path, name(t.path)) });
  const act = state.tabs.find((t) => t.id === state.active);
  const pre = state.tabs.find((t) => t.id === state.preview);
  put({ tabs: state.tabs.map(id), active: act ? id(act).id : null, preview: pre ? id(pre).id : null });
  for (const d of again) void loadDoc(d.path, d.text === null ? undefined : { base: d.base, text: d.text });
  keepTabs();
}

/** Closes the tabs of a deleted file. One with unsaved changes stays, so nothing typed is lost. */
function removed(path: string): void {
  void close(state.tabs.filter((t) => t.kind !== 'viz' && under(t.path, path) && !state.docs[t.path]?.dirty).map((t) => t.id));
  for (const d of Object.values(state.docs)) if (under(d.path, path)) putDoc(d.path, { gone: true });
}

/** Another project: its own tabs come back, and text that was not saved in it. */
function project(root: string, viz: boolean): void {
  if (state.root === root) return;
  keepUnsaved();
  for (const p of Object.keys(state.docs)) dropDoc(p);
  put({ ...start, root, view: state.view, side: state.side, chat: state.chat, panel: state.panel });
  const old = read<{ tabs: Tab[]; active: string | null }>(tabsKey(), { tabs: [], active: null });
  const tabs = (Array.isArray(old.tabs) ? old.tabs : []).filter((t) => (t.kind === 'viz' ? viz : t.kind === 'file'));
  let unsaved: { path: string; base: string; text: string }[] = [];
  try {
    unsaved = (JSON.parse(localStorage.getItem(unsavedKey()) ?? '[]') as typeof unsaved) ?? [];
  } catch {
    // Nothing was kept.
  }
  for (const u of unsaved) if (!tabs.some((t) => t.kind === 'file' && t.path === u.path)) tabs.push({ id: fileId(u.path), kind: 'file', path: u.path });
  put({ tabs, active: tabs.some((t) => t.id === old.active) ? old.active : (tabs[0]?.id ?? null) });
  for (const t of tabs) if (t.kind === 'file') void loadDoc(t.path, unsaved.find((u) => u.path === t.path));
}

export const work = {
  get: (): State => state,
  put,
  putDoc,
  project,
  open,
  openDiff,
  showViz: (): void => show({ id: 'viz', kind: 'viz' }, false),
  activate: (id: string): void => { put({ active: id }); keepTabs(); },
  pin: (id: string): void => { if (state.preview === id) put({ preview: null }); },
  close,
  closeActive: (): void => { if (state.active) void close([state.active]); },
  step: (by: number): void => {
    const i = state.tabs.findIndex((t) => t.id === state.active);
    const t = state.tabs[(i + by + state.tabs.length) % state.tabs.length];
    if (t) work.activate(t.id);
  },
  save,
  saveAll: async (): Promise<void> => { for (const d of Object.values(state.docs)) if (d.dirty) await save(d.path); },
  sync,
  syncAll: (): void => Object.keys(state.docs).forEach((p) => void sync(p)),
  moved,
  removed,
  /** What to do with text that changed here and on the disk. */
  settle: (path: string, keep: 'mine' | 'theirs'): void => {
    const d = state.docs[path];
    if (!d?.model || d.theirs === null) return;
    if (keep === 'theirs') replaceText(d.model, d.theirs);
    putDoc(path, { base: d.theirs, theirs: null, saved: keep === 'theirs' ? d.model.getAlternativeVersionId() : -1, dirty: keep !== 'theirs' });
    keepUnsaved();
  },
  setText: (path: string, value: string): void => { const m = state.docs[path]?.model; if (m) replaceText(m, value); },
  textOf: (path: string): string | null => { const m = state.docs[path]?.model; return m ? text(m) : null; },
  pathOf: (model: Monaco.editor.ITextModel): string | null => Object.values(state.docs).find((d) => d.model === model)?.path ?? null,
  /** The file that is on the screen, if one is. */
  file: (): string | null => { const t = state.tabs.find((x) => x.id === state.active); return t && t.kind !== 'viz' ? t.path : null; },
  search: (find: string, include = '', exact = false): void => put({ view: 'search', side: true, find: { text: find, include, exact, n: state.find.n + 1 } }),
};

// ---------- the pieces around the editor remember what they were ----------
interface Panes { view: View; side: boolean; chat: boolean; panel: PanelId | null }
const PANES: Panes = { view: 'explorer', side: true, chat: true, panel: null };
{
  const p = read('cv.panes', PANES);
  state = { ...state, ...p };
  let kept = JSON.stringify(p);
  subs.add(() => {
    const now = JSON.stringify({ view: state.view, side: state.side, chat: state.chat, panel: state.panel });
    if (now !== kept) write('cv.panes', JSON.parse(kept = now));
  });
}

/** Puts code from the editor in the Chat's box. The person writes the question. */
export function toChat(sel: Selection | null): void {
  put({ chat: true });
  const long = sel && sel.last - sel.first > 200;
  const what = !sel ? '' : long ? `In ${sel.path}, lines ${sel.first} to ${sel.last}: ` : `In ${sel.path}, lines ${sel.first} to ${sel.last}:\n\`\`\`${sel.language}\n${sel.text}\n\`\`\`\n`;
  window.setTimeout(() => window.dispatchEvent(new CustomEvent('cv:draft', { detail: what })), 0);
}
