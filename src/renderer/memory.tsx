/** Memory: what every agent is told before it starts, and earlier conversations that can go with a new prompt.
 * The page, the card in the Chat that asks about an agent's suggestion, and the picker for earlier conversations. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from './api.js';
import { Ico } from './icons.js';
import { KitRow, SkillDrafts } from './handoff.js';
import { useCv } from './state.js';

export type Kind = 'rule' | 'decision' | 'fact' | 'preference';

export interface MemoryItem {
  id: number;
  text: string;
  kind: Kind;
  everywhere: boolean;
  source: 'you' | 'agent';
  kept: boolean;
  changed: number;
}

interface MemoryInfo {
  memories: MemoryItem[];
  settings: { use: boolean; keepAll: boolean; search: { provider: string; model: string } | null };
  searchChoices: { id: string; label: string; local: boolean; model: string }[];
  store: { kind: 'sqlite' | 'postgres'; label: string; place: string; problem: string };
}

export interface PastSession {
  id: string;
  agent: string;
  title: string;
  started: number;
  last: number;
}

interface Problem {
  what: string;
  why?: string[];
  next: string;
}

const KINDS: { id: Kind; name: string; about: string }[] = [
  { id: 'rule', name: 'Rule', about: 'always do it this way' },
  { id: 'decision', name: 'Decision', about: 'what you chose, and why' },
  { id: 'fact', name: 'Fact', about: 'something about the project' },
  { id: 'preference', name: 'Preference', about: 'how you like it' },
];
const kindName = (k: Kind): string => KINDS.find((x) => x.id === k)?.name ?? k;
const problemOf = (e: unknown): Problem => (e as { problem?: Problem }).problem ?? { what: e instanceof Error ? e.message : 'That did not work', next: 'Try again.' };
export const when = (ms: number): string => {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `Today ${time}` : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
};

// One copy for the page, the rail and the Chat, so they always agree.
let shared: { root: string; info: MemoryInfo | null } = { root: '', info: null };
const listeners = new Set<() => void>();
const keep = (root: string, info: MemoryInfo | null): void => {
  shared = { root, info };
  listeners.forEach((fn) => fn());
};
async function call(root: string, path: string, body: Record<string, unknown> = {}): Promise<void> {
  const r = await api<MemoryInfo>(path, { path: root, ...body });
  if (shared.root === root) keep(root, r);
}
const watch = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function useMemory(): MemoryInfo | null {
  const { root } = useCv();
  const now = useSyncExternalStore(watch, () => shared);
  return now.root === root ? now.info : null;
}

/** Keeps the shared copy fresh. The shell calls this once. */
export function useMemorySync(): void {
  const { root, events } = useCv();
  const last = events.reduce((id, e) => (e.type === 'memory' ? e.id : id), '');
  useEffect(() => {
    if (!root) return;
    if (shared.root !== root) keep(root, null);
    void call(root, '/api/memory').catch(() => undefined);
  }, [root, last]);
}

export const remember = (root: string, text: string): Promise<void> => call(root, '/api/memory/save', { text, kind: 'rule' });

/** Puts an earlier conversation with the next prompt (the Chat listens for this). */
export const attachSession = (s: PastSession): boolean => window.dispatchEvent(new CustomEvent('cv:attach', { detail: s }));

/** In the Chat: an agent wants something remembered. Nothing is used before the person says so. */
export function SuggestionCard(): JSX.Element | null {
  const { root } = useCv();
  const info = useMemory();
  const [busy, setBusy] = useState(false);
  const all = info?.memories.filter((m) => !m.kept) ?? [];
  const m = all[all.length - 1];
  if (!m) return null;
  const act = async (path: string, body: Record<string, unknown>): Promise<void> => {
    setBusy(true);
    await call(root, path, { id: m.id, ...body }).catch(() => undefined);
    setBusy(false);
  };
  return (
    <div className="suggest" role="status">
      <Ico name="memory" size={15} />
      <p>
        <b>Remember this{m.everywhere ? ' in all projects' : ''}?</b> {m.text}
      </p>
      <button className="btn sm" disabled={busy} onClick={() => void act('/api/memory/save', { kept: true })}>Keep</button>
      <button className="btn sm" disabled={busy} onClick={() => void act('/api/memory/remove', {})}>Discard</button>
      {all.length > 1 && <span className="mut small">{all.length - 1} more</span>}
    </div>
  );
}

/** Finds an earlier conversation of this project. */
export function useSessions(root: string, open: boolean): { list: PastSession[] | null; q: string; setQ: (q: string) => void; how: string; reload: () => void } {
  const [list, setList] = useState<PastSession[] | null>(null);
  const [how, setHow] = useState('');
  const [q, setQ] = useState('');
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!open || !root) return;
    let live = true;
    const t = window.setTimeout(() => {
      void api<{ sessions: PastSession[]; searchedBy: string }>('/api/sessions', { path: root, q }).then((r) => {
        if (!live) return;
        setList(r.sessions);
        setHow(r.searchedBy);
      }).catch(() => live && setList([]));
    }, q ? 250 : 0);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [root, open, q, turn]);
  return { list, q, setQ, how, reload: () => setTurn((n) => n + 1) };
}

/** The Chat's menu that picks earlier conversations to go with the next prompt. */
export function ContextPicker({ picked, onPick }: { picked: PastSession[]; onPick: (s: PastSession) => void }): JSX.Element {
  const { root } = useCv();
  const [open, setOpen] = useState(false);
  const { list, q, setQ } = useSessions(root, open);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', out);
    return () => window.removeEventListener('mousedown', out);
  }, [open]);
  const left = (list ?? []).filter((s) => !picked.some((p) => p.id === s.id));
  return (
    <div className="menuwrap ctxwrap" ref={box} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}>
      <button className="ch ib" aria-haspopup="dialog" aria-expanded={open} disabled={!root || picked.length >= 3} onClick={() => setOpen((v) => !v)} title={picked.length >= 3 ? 'Three conversations at most' : 'Use an earlier conversation'} aria-label="Use an earlier conversation">
        <Ico name="plus" size={14} />
      </button>
      {open && (
        <div className="menu ctxmenu" role="dialog" aria-label="Use an earlier conversation">
          <input id="ctx-find" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a conversation" aria-label="Find a conversation" />
          {list && left.length === 0 && <div className="mut small pad">{q ? 'Nothing fits.' : 'No earlier conversations in this project yet.'}</div>}
          {left.slice(0, 12).map((s) => (
            <button key={s.id} onClick={() => { onPick(s); setOpen(false); setQ(''); }}>
              <span>{s.title}<em>{s.agent} · {when(s.last)}</em></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** What goes with the next prompt, above the box. */
export function Attached({ picked, onRemove }: { picked: PastSession[]; onRemove: (id: string) => void }): JSX.Element | null {
  if (!picked.length) return null;
  return (
    <ul className="attached" aria-label="Goes with your message">
      {picked.map((s) => (
        <li key={s.id} title={`Notes of this conversation go with your message: ${s.title}`}>
          <Ico name="chat" size={13} />
          <span>{s.title}</span>
          <button onClick={() => onRemove(s.id)} aria-label={`Do not send ${s.title}`} title="Do not send it"><Ico name="close" size={12} /></button>
        </li>
      ))}
    </ul>
  );
}

function Row({ m, act }: { m: MemoryItem; act: (path: string, body: Record<string, unknown>) => Promise<boolean> }): JSX.Element {
  const [edit, setEdit] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  if (edit !== null)
    return (
      <li className="memform">
        <textarea id={`memory-edit-${m.id}`} autoFocus rows={2} value={edit} maxLength={600} aria-label="Change it" onChange={(e) => setEdit(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEdit(null); } }} />
        <div className="aiprovacts">
          <button className="big" disabled={!edit.trim()} onClick={() => void act('/api/memory/save', { id: m.id, text: edit }).then((ok) => ok && setEdit(null))}>Save</button>
          <button className="btn" onClick={() => setEdit(null)}>Cancel</button>
        </div>
      </li>
    );
  return (
    <li>
      <span className="chip">{kindName(m.kind)}</span>
      <p>{m.text}{m.source === 'agent' && m.kept && <span className="mut small"> Suggested by an agent.</span>}</p>
      {!m.kept && <button className="btn sm" onClick={() => void act('/api/memory/save', { id: m.id, kept: true })}>Keep</button>}
      {sure ? (
        <>
          <button className="btn sm danger" onClick={() => void act('/api/memory/remove', { id: m.id })}>Forget it</button>
          <button className="btn sm" onClick={() => setSure(false)}>Cancel</button>
        </>
      ) : (
        <>
          <button className="btn sm" onClick={() => setEdit(m.text)}>Edit</button>
          <button className="btn sm" onClick={() => (m.kept ? setSure(true) : void act('/api/memory/remove', { id: m.id }))}>{m.kept ? 'Remove' : 'Discard'}</button>
        </>
      )}
    </li>
  );
}

function PastRow({ s, onUse, onGone }: { s: PastSession; onUse: () => void; onGone: () => void }): JSX.Element {
  const { root } = useCv();
  const [brief, setBrief] = useState('');
  const [sure, setSure] = useState(false);
  const look = async (): Promise<void> => {
    if (brief) return setBrief('');
    setBrief((await api<{ brief: string }>('/api/sessions/brief', { path: root, id: s.id }).catch(() => ({ brief: 'It could not be read.' }))).brief);
  };
  return (
    <li>
      <p>{s.title}<span className="mut small"> {s.agent} · {when(s.last)}</span></p>
      <button className="btn sm" onClick={() => { attachSession(s); onUse(); }}>Use in Chat</button>
      <button className="btn sm" aria-expanded={!!brief} onClick={() => void look()}>{brief ? 'Close' : 'Read'}</button>
      {sure ? (
        <>
          <button className="btn sm danger" onClick={() => void api('/api/sessions/remove', { path: root, id: s.id }).then(onGone).catch(onGone)}>Delete</button>
          <button className="btn sm" onClick={() => setSure(false)}>Cancel</button>
        </>
      ) : (
        <button className="btn sm" onClick={() => setSure(true)}>Remove</button>
      )}
      <KitRow id={s.id} />
      {brief && <pre className="briefbox" aria-label="What another conversation is told">{brief}</pre>}
    </li>
  );
}

export function MemoryPage({ onBack }: { onBack: () => void }): JSX.Element {
  const { root } = useCv();
  const info = useMemory();
  const [err, setErr] = useState<Problem | null>(null);
  const [text, setText] = useState('');
  const [kind, setKind] = useState<Kind>('rule');
  const [everywhere, setEverywhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const past = useSessions(root, true);

  const act = useCallback(async (path: string, body: Record<string, unknown>): Promise<boolean> => {
    setBusy(true);
    setErr(null);
    try {
      await call(root, path, body);
      return true;
    } catch (e) {
      setErr(problemOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, [root]);

  const add = async (): Promise<void> => {
    if (await act('/api/memory/save', { text, kind, everywhere })) setText((now) => (now === text ? '' : now));
  };
  const all = info?.memories ?? [];
  const asked = all.filter((m) => !m.kept);
  const here = all.filter((m) => m.kept && !m.everywhere);
  const always = all.filter((m) => m.kept && m.everywhere);
  const search = info?.settings.search ?? null;
  const choices = info?.searchChoices ?? [];
  const choice = choices.find((c) => c.id === provider) ?? choices[0];
  const label = (id: string): string => choices.find((c) => c.id === id)?.label ?? id;
  const list = (items: MemoryItem[]): JSX.Element => <ul className="rows memrows">{items.map((m) => <Row key={m.id} m={m} act={act} />)}</ul>;

  return (
    <div className="page" role="region" aria-label="Memory">
      <header className="pagehead">
        <button className="btn ib" onClick={onBack} title="Back to the project (Esc)" aria-label="Back to the project"><Ico name="back" size={15} /></button>
        <h1>Memory</h1>
        <span className="sp" />
        {info && <span className="mut small" title={info.store.place}>{info.store.kind === 'postgres' ? `Kept in Postgres: ${info.store.place}` : info.store.problem ? 'Postgres did not answer. Kept on this computer for now.' : 'Kept on this computer'}</span>}
      </header>
      <div className="pagebody">
        <p className="pagelead">
          Every agent is told what is kept here when a conversation starts: Claude Code, your keys and the team. So you say it once, and it still
          holds when you switch the AI. It is sent to the AI you use, so never put passwords here.
        </p>
        {err && (
          <div className="cc err" role="alert">
            <b>{err.what}</b>
            {err.why && err.why.length > 0 && <div><i>Why</i>{err.why.join('. ')}</div>}
            <div><i>Next</i>{err.next}</div>
          </div>
        )}
        <form className="memform memadd" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <label htmlFor="memory-text">Remember this</label>
          <textarea id="memory-text" rows={2} value={text} maxLength={600} onChange={(e) => setText(e.target.value)} placeholder="For example: Prices are stored in cents, never as decimals." onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (text.trim()) void add(); } }} />
          <div className="aiprovacts">
            <select id="memory-kind" aria-label="What kind of thing it is" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              {KINDS.map((k) => <option key={k.id} value={k.id}>{k.name}: {k.about}</option>)}
            </select>
            <select id="memory-where" aria-label="Where it holds" value={everywhere ? 'all' : 'here'} onChange={(e) => setEverywhere(e.target.value === 'all')}>
              <option value="here">In this project</option>
              <option value="all">In all my projects</option>
            </select>
            <span className="sp" />
            <button className="big" type="submit" disabled={busy || !text.trim()}>Remember</button>
          </div>
        </form>

        {asked.length > 0 && (
          <>
            <h2>Suggested by your agents</h2>
            {list(asked)}
          </>
        )}
        <h2>In this project</h2>
        {info && here.length === 0 && <p className="mut">Nothing yet. Add something above, or type <code>/remember</code> and a sentence in the Chat.</p>}
        {here.length > 0 && list(here)}
        {always.length > 0 && (
          <>
            <h2>In all my projects</h2>
            {list(always)}
          </>
        )}

        <SkillDrafts />
        <h2>Earlier conversations</h2>
        <p className="pagelead">Use one in the Chat to go on from it, also with another AI. When a conversation ends, Codeville saves a handoff: what works, what is next, what was decided and which files matter. It goes with your next message.</p>
        <div className="memfind">
          <input id="memory-find" value={past.q} onChange={(e) => past.setQ(e.target.value)} placeholder="Find a conversation" aria-label="Find a conversation" />
          {past.q && past.list && <span className="mut small" role="status">{past.list.length} found by {past.how}</span>}
        </div>
        {past.list && past.list.length === 0 && <p className="mut">{past.q ? 'Nothing fits. Try other words.' : 'None yet. They appear here after your first message.'}</p>}
        {past.list && past.list.length > 0 && <ul className="rows memrows">{past.list.map((s) => <PastRow key={s.id} s={s} onUse={onBack} onGone={past.reload} />)}</ul>}

        <h2>Settings</h2>
        {info && (
          <>
            <label className="teamopt">
              <input id="memory-use" type="checkbox" checked={info.settings.use} onChange={(e) => void act('/api/memory/settings', { use: e.target.checked })} />
              <span><b>Tell every agent what is kept here</b> When this is off, nothing is sent.</span>
            </label>
            <label className="teamopt">
              <input id="memory-keepall" type="checkbox" checked={info.settings.keepAll} onChange={(e) => void act('/api/memory/settings', { keepAll: e.target.checked })} />
              <span><b>Keep what agents suggest without asking</b> A file in your project could then talk an agent into keeping something wrong.</span>
            </label>
            <div className="memsearch">
              <b>Search by meaning</b>
              {search ? (
                <>
                  <p className="mut">On, with {search.model} from {label(search.provider)}.</p>
                  <button className="btn sm" disabled={busy} onClick={() => void act('/api/memory/settings', { search: null })}>Turn off</button>
                </>
              ) : choice ? (
                <>
                  <p className="mut">Finds “money” when you wrote “prices”. It needs an embedding model. {choice.local ? 'This one runs on your computer.' : `What is kept here, and short notes of your conversations, are sent to ${choice.label}, billed to your key.`} Until then, search goes by words.</p>
                  <div className="aiprovacts">
                    <select id="memory-search-with" aria-label="Who runs the model" value={choice.id} onChange={(e) => { setProvider(e.target.value); setModel(''); }}>
                      {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                    </select>
                    <input id="memory-search-model" aria-label="Embedding model" value={model || choice.model} onChange={(e) => setModel(e.target.value)} placeholder="Model name" spellCheck={false} />
                    <button className="btn" disabled={busy || !(model || choice.model)} onClick={() => void act('/api/memory/settings', { search: { provider: choice.id, model: model || choice.model } })}>{busy ? 'Trying it…' : 'Turn on'}</button>
                  </div>
                </>
              ) : <p className="mut">Search goes by words. Install Ollama or add a key in the AI Hub to search by meaning.</p>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
