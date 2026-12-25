/** Vibe coder mode: say it on the left, see it on the right. The app itself, a phone, the versions, and how it works. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Target } from '../shared/types.js';
import { api } from './api.js';
import { GoBack } from './checkpoint.js';
import { EditorArea } from './editor.js';
import { HowView } from './how.js';
import { Ico } from './icons.js';
import { when } from './memory.js';
import { PhonesView } from './phones.js';
import { chosen, start, stop, useRun } from './run.js';
import { adopt, Helps, openUrl, setUp, SetupCard, useSetup, type SetupKind } from './setup.js';
import { useCv } from './state.js';
import { say, sayError, useWork } from './work.js';
import { ChatWidget } from './widgets.js';

type Tab = 'app' | 'phone' | 'versions' | 'how' | 'files';
const load = (): number => Number(localStorage.getItem('cv.vibe.chat')) || 42;

export function VibeDeck({ how }: { how: { kind: 'feature' | 'folder'; id: string } | null }): JSX.Element {
  const { may, features } = useCv();
  const w = useWork();
  const [tab, setTab] = useState<Tab>('app');
  const [part, setPart] = useState(load);
  const [grab, setGrab] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const files = w.tabs.length > 0;
  // A file that opens comes to the front; when the last one closes, the app is back.
  const n = w.reveal?.n ?? 0;
  const seen = useRef(n);
  useEffect(() => { if (n !== seen.current && files) setTab('files'); seen.current = n; }, [n, files]);
  useEffect(() => { if (!files) setTab((t) => (t === 'files' ? 'app' : t)); }, [files]);
  useEffect(() => { if (how) setTab('how'); }, [how]);
  useEffect(() => {
    const phone = (): void => setTab('phone');
    const versions = (): void => setTab('versions');
    const app = (): void => setTab('app');
    window.addEventListener('cv:vibe-phone', phone);
    window.addEventListener('cv:vibe-versions', versions);
    window.addEventListener('cv:run', app);
    return () => { window.removeEventListener('cv:vibe-phone', phone); window.removeEventListener('cv:vibe-versions', versions); window.removeEventListener('cv:run', app); };
  }, []);
  const size = (v: number): void => { const p = Math.max(28, Math.min(68, v)); setPart(p); localStorage.setItem('cv.vibe.chat', String(p)); };
  const drag = (e: React.PointerEvent): void => {
    e.preventDefault();
    setGrab(true);
    const r = box.current!.getBoundingClientRect();
    const move = (m: PointerEvent): void => size(((m.clientX - r.left) / r.width) * 100);
    const up = (): void => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setGrab(false); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const viz = features.visualizer || features.testVisualizer;
  const tabs: [Tab, string, boolean][] = [['app', 'Your app', may('terminal')], ['phone', 'Phone', may('phones')], ['versions', 'Versions', may('checkpoints') || may('sourceControl')], ['how', 'How it works', may('howItWorks')], ['files', viz ? 'Files and picture' : 'Files', files]];
  const list = tabs.filter((t) => t[2]);
  const cur = list.find((t) => t[0] === tab)?.[0] ?? list[0]?.[0];
  return (
    <div className={`deck vibe${grab ? ' grab' : ''}`} ref={box} style={{ gridTemplateColumns: cur ? `${part}% 6px minmax(0, 1fr)` : '1fr' }}>
      <section className="pane chatpane" aria-label="Chat"><ChatWidget /></section>
      {cur && (
        <>
          <div className={`bar side${grab ? ' on' : ''}`} role="separator" aria-label="Width of the Chat" aria-orientation="vertical" aria-valuenow={Math.round(part)} tabIndex={0} onPointerDown={drag} onKeyDown={(e) => { if (e.key === 'ArrowLeft') size(part - 2); if (e.key === 'ArrowRight') size(part + 2); }} />
          <section className="pane vstage" aria-label="Your app">
            <header className="panh"><div role="tablist" aria-label="Your app">{list.map(([id, name]) => <button key={id} role="tab" aria-selected={cur === id} onClick={() => setTab(id)}>{name}</button>)}</div></header>
            <div className="stageb" hidden={cur !== 'app'}>{may('terminal') && <AppView />}</div>
            {cur === 'phone' && <div className="stageb pad16"><PhonesView /></div>}
            {cur === 'versions' && <div className="stageb pad16"><Versions /></div>}
            {cur === 'how' && <div className="stageb"><HowView start={how} simple onOpen={() => undefined} /></div>}
            {cur === 'files' && <div className="stageb"><EditorArea /></div>}
          </section>
        </>
      )}
    </div>
  );
}

const GOES: Target['kind'][] = ['app', 'program', 'phone', 'script'];

function AppView(): JSX.Element {
  const { root, may, events } = useCv();
  const s = useRun();
  const job = useSetup();
  const [narrow, setNarrow] = useState(false);
  const [turn, setTurn] = useState(0);
  const [helps, setHelps] = useState(true);
  const [now, setNow] = useState(Date.now());
  const app = s.app?.root === root ? s.app : null;
  const pick = chosen(s);
  const main = pick && GOES.includes(pick.kind) ? pick : (s.list?.targets.find((t) => GOES.includes(t.kind)) ?? null);
  const need = s.list?.needs[0];
  const helper = s.list?.helper ?? '';
  useEffect(() => adopt(root, s.list?.setup ?? null), [root, s.list]);
  const go = useCallback((): void => { if (main && !need) void start(root, main); }, [main, need, root]);
  useEffect(() => {
    const on = (): void => go();
    const off = (): void => void stop();
    window.addEventListener('cv:run', on);
    window.addEventListener('cv:stop', off);
    return () => { window.removeEventListener('cv:run', on); window.removeEventListener('cv:stop', off); };
  }, [go]);
  useEffect(() => {
    if (app?.state !== 'starting') return undefined;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [app?.state]);
  // The page is loaded again when an agent is done changing files, or when they were put back. A question alone keeps it.
  const change = useMemo(() => {
    let last = '';
    let touched = false;
    for (const e of events) {
      if (e.type === 'checkpoint.back') { last = e.id; touched = false; }
      else if (e.type === 'file.change' || (e.type === 'tool' && /bash|shell|powershell/i.test(e.tool))) touched = true;
      else if ((e.type === 'turn.end' || (e.type === 'agent.run' && ['done', 'failed', 'stopped'].includes(e.run.state))) && touched) { last = e.id; touched = false; }
    }
    return last;
  }, [events]);
  const seen = useRef(change);
  useEffect(() => {
    if (seen.current === change) return;
    seen.current = change;
    setTurn((n) => n + 1);
  }, [change]);
  const lines = (app?.tail ?? '').split('\n').map((l) => l.trimEnd()).filter(Boolean);
  // The first line is the command as the shell shows it.
  const said = lines.slice(-14).join('\n');
  const fix = (): void => {
    window.dispatchEvent(new CustomEvent('cv:draft', { detail: `I started the app with \`${app?.target.command}\` and it stopped. Find out why and fix it. This is what it said:\n\n\`\`\`\n${lines.slice(-40).join('\n').slice(-3500)}\n\`\`\`` }));
  };

  if (app?.state === 'up') {
    return (
      <div className="appview">
        <div className="appbar">
          <button className="ico" title="Load it again" aria-label="Load it again" onClick={() => setTurn(turn + 1)}><Ico name="refresh" size={15} /></button>
          <span className="appurl">{app.url.replace('http://', '')}</span>
          <div className="seg" role="group" aria-label="Width"><button aria-pressed={!narrow} onClick={() => setNarrow(false)}>Computer</button><button aria-pressed={narrow} onClick={() => setNarrow(true)}>Phone</button></div>
          <button className="ico" title="Open it in the browser. Do that too when it stays empty here: some apps refuse to be shown inside another window" aria-label="Open it in the browser" onClick={() => openUrl(app.url)}><Ico name="external" size={15} /></button>
          <button className="btn sm ib" onClick={() => void stop()}><Ico name="stop" size={12} /> Stop</button>
        </div>
        <div className={`appframe${narrow ? ' narrow' : ''}`}><iframe key={turn} src={app.url} title="Your app" sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads" /></div>
      </div>
    );
  }
  return (
    <div className="appempty">
      {app?.state === 'starting' ? (
        <>
          <h2>{now - app.since > 9000 && said ? 'It is running' : 'Starting your app…'}</h2>
          <p className="mut">{now - app.since > 9000 ? 'It has not said where its page is yet. The first start can take a few minutes, because it gets what it needs.' : app.target.name}</p>
          {said && <pre className="briefbox">{said}</pre>}
          <button className="btn ib" onClick={() => void stop()}><Ico name="stop" size={12} /> Stop</button>
        </>
      ) : app?.state === 'ended' ? (
        <>
          <h2>It has stopped</h2>
          <p className="mut">This is the last thing it said:</p>
          {said && <pre className="briefbox">{said}</pre>}
          <div className="wacts"><button className="big" onClick={fix}>Ask the AI to look at it</button><button className="btn" onClick={go}>Start it again</button></div>
        </>
      ) : job && !['android', 'ios'].includes(job.kind) && job.state !== 'done' ? (
        <SetupCard onRetry={() => void setUp(root, job.kind as SetupKind, helps && !!helper)} />
      ) : !s.list ? <p className="mut" role="status">Looking how to run your project…</p> : need ? (
        <>
          <h2>One thing is missing</h2>
          <p>{need.why}. Codeville can get it for you.</p>
          <Helps helper={helper} on={helps} set={setHelps} />
          <button className="big" onClick={() => void setUp(root, need.kind as SetupKind, helps && !!helper)}>Set it up</button>
        </>
      ) : main ? (
        <>
          <h2>See what you have built</h2>
          <p className="mut">Codeville starts it and shows it here.</p>
          <button className="big wgo ib" onClick={go}><Ico name="play" size={15} /> Run my app</button>
          {s.list.targets.filter((t) => GOES.includes(t.kind)).length > 1 && (
            <label className="runpick">What to run<select value={main.id} onChange={(e) => { const t = s.list!.targets.find((x) => x.id === e.target.value); if (t) void start(root, t); }}>{s.list.targets.filter((t) => GOES.includes(t.kind)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          )}
        </>
      ) : (
        <>
          <h2>Your app shows up here</h2>
          <p className="mut">There is nothing to run in this folder yet. {may('chat') ? 'Say on the left what you want to have, for example a page for your idea.' : ''}</p>
        </>
      )}
    </div>
  );
}

interface Point { id: string; title: string; kind: string; ts: number }

function Versions(): JSX.Element {
  const { root, git, gitError, refreshGit, events, may } = useCv();
  const [list, setList] = useState<Point[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const last = [...events].reverse().find((e) => e.type === 'checkpoint' || e.type === 'checkpoint.back')?.id;
  const undo = may('checkpoints');
  const [noGit, setNoGit] = useState(false);
  const job = useSetup();
  useEffect(() => { if (undo) void api<{ checkpoints: Point[] }>('/api/checkpoints', { path: root }).then((r) => setList(r.checkpoints)).catch(() => setList([])); }, [root, last, undo]);
  const n = git?.files.length ?? 0;
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      let files = git?.files.map((f) => f.path) ?? [];
      if (!git) {
        await api('/api/git/start', { path: root });
        files = (await api<{ files: { path: string }[] }>('/api/git/changes', { path: root })).files.map((f) => f.path);
      }
      if (!files.length) return say('Everything is saved already');
      await api('/api/git/stage', { path: root, files, stage: true });
      await api('/api/git/commit', { path: root, simple: true, message: text.trim() || `Saved on ${new Date().toLocaleString([], { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}` });
      setText('');
      say('Saved. You can always come back to this');
      setNoGit(false);
    } catch (e) {
      if ((e as { problem?: { what: string } }).problem?.what === 'Git is not installed') setNoGit(true);
      else sayError(e);
    } finally { setBusy(false); await refreshGit(); }
  };
  const getGit = (): void => void setUp(root, 'git', false);
  return (
    <div className="versions">
      {may('sourceControl') && (
        <>
          <h2>Save my work</h2>
          <p className="mut">{!git && gitError ? 'Keeps a version of the whole project on this computer.' : n ? `${n} ${n === 1 ? 'file has' : 'files have'} changed since the last version.` : 'Everything is saved.'}</p>
          <form className="setline" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="What is new? Can stay empty" aria-label="What is new" />
            <button className="big" disabled={busy || (!!git && !n)}>{busy ? 'Saving…' : 'Save'}</button>
          </form>
          {job?.kind === 'git' ? <SetupCard onRetry={getGit} /> : noGit && (
            <div className="cc info" role="alert">
              <b>Saving needs Git</b>
              <div>Git is a small free program that keeps every version of your work. Codeville can get it for you. After that, press Save again.</div>
              <div className="mbtn"><button className="big" onClick={getGit}>Set up Git</button></div>
            </div>
          )}
        </>
      )}
      {undo && (
        <>
          <h2>Go back</h2>
          <p className="mut">Before each of your messages Codeville remembers how the files were. Pick one to see what would change; nothing happens before you say so.</p>
          {list?.length === 0 && <p className="mut">Nothing yet. The first one is made with your next message.</p>}
          {!!list?.length && <ul className="rows verrows">{list.slice(0, 40).map((c) => <li key={c.id}><p>Before “{c.title}”<span className="mut small"> {when(c.ts)}</span></p><GoBack id={c.id} /></li>)}</ul>}
        </>
      )}
    </div>
  );
}
