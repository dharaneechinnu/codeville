/** What a finished conversation leaves for the next one: a handoff, memories to keep and a skill. */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { Kit } from '../shared/types.js';
import { api } from './api.js';
import { Ico } from './icons.js';
import { Md } from './md.js';
import { attachSession, when, type PastSession } from './memory.js';
import { useCv } from './state.js';
import { say, sayError, work } from './work.js';

export interface HandoffSettings { auto: boolean; ai: boolean; file: boolean }
interface Info { kits: Kit[]; settings: HandoffSettings; helper: string }

let shared: { root: string; info: Info | null } = { root: '', info: null };
const subs = new Set<() => void>();
const keep = (root: string, info: Info | null): void => { shared = { root, info }; subs.forEach((f) => f()); };
export async function loadKits(root: string): Promise<void> {
  const info = await api<Info>('/api/handoff', { path: root });
  if (shared.root === root) keep(root, info);
}
export function useKits(): Info | null {
  const { root } = useCv();
  const now = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => shared);
  return now.root === root ? now.info : null;
}
/** Keeps the list fresh. The window calls this once. */
export function useKitSync(): void {
  const { root, events, connected, may } = useCv();
  const last = events.reduce((id, e) => (e.type === 'handoff' || e.type === 'session.start' ? e.id : id), '');
  const on = may('handoff');
  useEffect(() => {
    if (!root || !connected) return undefined;
    if (shared.root !== root) keep(root, null);
    if (!on) return undefined;
    const t = window.setTimeout(() => void loadKits(root).catch(() => undefined), 150);
    return () => window.clearTimeout(t);
  }, [root, last, connected, on]);
  const working = shared.root === root && !!shared.info?.kits.some((k) => k.working);
  useEffect(() => {
    if (!working) return undefined;
    const t = window.setInterval(() => void loadKits(root).catch(() => undefined), 3000);
    return () => window.clearInterval(t);
  }, [working, root]);
}

/** Makes one now. `quiet` when a conversation simply ended. */
export async function makeKit(root: string, id: string, quiet = false): Promise<Kit | null> {
  try {
    const { kit } = await api<{ kit: Kit }>('/api/handoff/make', { path: root, id });
    await loadKits(root);
    return kit;
  } catch (e) {
    if (!quiet) sayError(e);
    return null;
  }
}
const past = (k: Kit): PastSession => ({ id: k.session, agent: k.agent, title: k.title || k.goal, started: k.last, last: k.last });
export const goOn = (k: Kit): void => { attachSession(past(k)); };

/** In a new conversation: go on where the last one stopped. */
export function GoOn({ not }: { not: string[] }): JSX.Element | null {
  const info = useKits();
  const list = (info?.kits ?? []).filter((k) => !not.includes(k.session) && (k.title || k.goal)).sort((a, b) => b.last - a.last).slice(0, 2);
  if (!list.length) return null;
  return (
    <div className="goon" role="group" aria-label="Go on from an earlier conversation">
      {list.map((k) => (
        <button key={k.session} onClick={() => goOn(k)} title="Its notes go with your next message: what works, what is next, and what was decided">
          <Ico name="right" size={14} />
          <span><b>Go on from “{k.title || k.goal}”</b><em>{k.working ? 'Writing down where it stands…' : k.next[0] ? `Next: ${k.next[0]}` : k.summary || when(k.last)}</em></span>
        </button>
      ))}
    </div>
  );
}

/** The part of a row on the Memory page that shows what the conversation left. */
export function KitRow({ id }: { id: string }): JSX.Element | null {
  const { root } = useCv();
  const info = useKits();
  const kit = info?.kits.find((k) => k.session === id);
  const [page, setPage] = useState('');
  const [busy, setBusy] = useState(false);
  const make = async (): Promise<void> => { setBusy(true); await makeKit(root, id); setBusy(false); };
  if (!info) return null;
  if (!kit) return <div className="kit"><button className="lnk" disabled={busy} onClick={() => void make()}>{busy ? 'Making the handoff…' : 'Make a handoff'}</button></div>;
  const read = async (): Promise<void> => {
    if (page) return setPage('');
    try { setPage((await api<{ page: string }>('/api/handoff/one', { path: root, id })).page); } catch (e) { sayError(e); }
  };
  const file = async (): Promise<void> => {
    try { const r = await api<{ file: string }>('/api/handoff/file', { path: root, id }); say(`Written to ${r.file}`, { action: { label: 'Open it', run: () => work.open(r.file) } }); } catch (e) { sayError(e); }
  };
  return (
    <div className="kit">
      {kit.summary && <p>{kit.summary}</p>}
      {kit.next.length > 0 && <p><b>Next</b> {kit.next.slice(0, 3).join('. ')}</p>}
      {kit.checks.length > 0 && <p><b>Checks</b> {kit.checks.slice(-2).map((c) => c.what).join('. ')}</p>}
      <p className="mut small">
        {kit.working ? `${info.helper || 'The AI'} is reading the conversation…` : `Handoff made ${when(kit.made)}${kit.by ? ` with ${kit.by}` : ' from what happened, without an AI'}${kit.stale ? '. The conversation went on after it' : ''}${kit.left ? `. ${kit.left} ${kit.left === 1 ? 'claim' : 'claims'} left out: they do not match the project` : ''}`}
      </p>
      <div className="kitacts">
        <button className="lnk" aria-expanded={!!page} onClick={() => void read()}>{page ? 'Close the handoff' : 'Read the handoff'}</button>
        <button className="lnk" onClick={() => void file()}>Write it to HANDOFF.md</button>
        <button className="lnk" disabled={busy || kit.working} onClick={() => void make()}>{busy ? 'Making it…' : 'Make it again'}</button>
      </div>
      {page && <div className="briefbox kitpage"><Md text={page} /></div>}
    </div>
  );
}

/** Skills that finished conversations suggest. Nothing is kept before the person says so. */
export function SkillDrafts(): JSX.Element | null {
  const info = useKits();
  const { may } = useCv();
  const list = (info?.kits ?? []).filter((k) => k.skill && !k.skill.kept);
  if (!list.length || !may('skills')) return null;
  return (
    <>
      <h2>Skills your conversations suggest</h2>
      <p className="pagelead">A way of working that came up and may come up again. Keep it, and every agent can use it in any later conversation, also as <code>/name</code> in the Chat.</p>
      <ul className="rows memrows">{list.map((k) => <Draft key={k.session} kit={k} />)}</ul>
    </>
  );
}

function Draft({ kit }: { kit: Kit }): JSX.Element {
  const { root } = useCv();
  const s = kit.skill!;
  const [name, setName] = useState(s.name);
  const [about, setAbout] = useState(s.description);
  const [body, setBody] = useState(s.body);
  const [open, setOpen] = useState(false);
  const act = useCallback(async (b: Record<string, unknown>, done: string): Promise<void> => {
    try { await api('/api/handoff/skill', { path: root, id: kit.session, ...b }); await loadKits(root); say(done); } catch (e) { sayError(e); }
  }, [root, kit.session]);
  return (
    <li className="skilldraft">
      <p><b>{name}</b> {about}<span className="mut small"> From “{kit.title || kit.goal}”.</span></p>
      <button className="btn sm" onClick={() => void act({ name, description: about, body }, `${name} is a skill of this project now. Type /${name} in the Chat.`)}>Keep as a skill</button>
      <button className="btn sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Read or change'}</button>
      <button className="btn sm" onClick={() => void act({ drop: true }, 'Thrown away')}>Discard</button>
      {open && (
        <div className="memform draftform">
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} /></label>
          <label>When to use it<textarea rows={2} value={about} onChange={(e) => setAbout(e.target.value)} /></label>
          <label>What it says<textarea rows={12} value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} /></label>
        </div>
      )}
    </li>
  );
}

/** For the Settings page. */
export function HandoffPrefs(): JSX.Element | null {
  const { root } = useCv();
  const info = useKits();
  if (!info) return null;
  const set = (c: Partial<HandoffSettings>): void => void api<HandoffSettings>('/api/handoff/settings', c).then((settings) => keep(root, { ...info, settings })).catch(sayError);
  const row = (k: keyof HandoffSettings, name: string, about: string, off = false): JSX.Element => (
    <label className="teamopt"><input type="checkbox" checked={info.settings[k]} disabled={off} onChange={(e) => set({ [k]: e.target.checked })} /><span><b>{name}</b> {about}</span></label>
  );
  return (
    <>
      {row('auto', 'Save a handoff', 'When you start a new conversation, or after half an hour of quiet. The next one can go on from it.')}
      {row('ai', info.helper ? `Let ${info.helper} add to it` : 'Let your AI add to it', 'One request that reads the conversation: what works, what is next, what was decided, what to remember, and a skill when there is one. Without it, only the facts are saved.', !info.settings.auto && !info.settings.ai)}
      {row('file', 'Also write HANDOFF.md into the project', 'For people and tools outside Codeville.')}
    </>
  );
}
