/** The pieces that hold the window together: the panes and their sizes, the status bar, messages, questions, settings. */
import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CvEvent } from '../shared/events.js';
import { EditorArea, keys, liveEditor } from './editor.js';
import { Explorer } from './explorer.js';
import { AgentsRes, Res } from './hud.js';
import { Ico } from './icons.js';
import { openPalette } from './palette.js';
import { Panel, useProblems } from './panel.js';
import { Scm } from './scm.js';
import { SearchView } from './search.js';
import { useCv } from './state.js';
import { ThemePick } from './theme.js';
import { ChatWidget } from './widgets.js';
import { hush, prefs, useCursor, usePrefs, useWork, work, type Prefs } from './work.js';

const SIZES = { side: 270, chat: 400, panel: 250 };
type Sizes = typeof SIZES;
const loadSizes = (): Sizes => {
  try {
    return { ...SIZES, ...(JSON.parse(localStorage.getItem('cv.sizes') ?? '{}') as Partial<Sizes>) };
  } catch {
    return SIZES;
  }
};
const between = (v: number, a: number, b: number): number => Math.max(a, Math.min(Math.max(a, b), v));

/** Side bar, code, panel and chat. While no file is open the Chat has the middle; with a file it stands beside the code. */
export function Deck(): JSX.Element {
  const w = useWork();
  const [size, setSize] = useState(loadSizes);
  const [room, setRoom] = useState({ w: 1200, h: 800 });
  const box = useRef<HTMLDivElement>(null);
  const [grab, setGrab] = useState<keyof Sizes | null>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const read = (): void => setRoom({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const reset = (): void => { setSize(SIZES); localStorage.removeItem('cv.sizes'); };
    window.addEventListener('cv:reset-layout', reset);
    return () => window.removeEventListener('cv:reset-layout', reset);
  }, []);

  const code = w.tabs.length > 0;
  const chat = w.chat || !code;
  const panel = w.panel !== null;
  const tight = room.w < 760 && code;
  const side = w.side && !tight;
  // The code keeps at least 340 px: first the Chat gives way, then the side bar.
  const sw = side ? between(size.side, 200, room.w - 640) : 0;
  const cw = code && chat ? between(size.chat, 290, room.w - sw - 340 - 12) : 0;
  const ph = between(size.panel, 110, room.h - 170);

  const start = (which: keyof Sizes) => (e: React.PointerEvent): void => {
    e.preventDefault();
    const from = { x: e.clientX, y: e.clientY, was: which === 'side' ? sw : which === 'chat' ? cw : ph };
    setGrab(which);
    const move = (m: PointerEvent): void => setSize((s) => ({ ...s, [which]: Math.round(which === 'side' ? between(from.was + m.clientX - from.x, 200, 620) : which === 'chat' ? between(from.was - m.clientX + from.x, 290, 900) : between(from.was - m.clientY + from.y, 110, 900)) }));
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setGrab(null);
      setSize((s) => { localStorage.setItem('cv.sizes', JSON.stringify(s)); return s; });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const bar = (which: keyof Sizes, area: string, label: string, now: number): JSX.Element => (
    <div className={`bar ${which}${grab === which ? ' on' : ''}`} style={{ gridArea: area }} role="separator" aria-label={label} aria-orientation={which === 'panel' ? 'horizontal' : 'vertical'} aria-valuenow={Math.round(now)} tabIndex={0} onPointerDown={start(which)} onDoubleClick={() => setSize((s) => ({ ...s, [which]: SIZES[which] }))}
      onKeyDown={(e) => {
        const by = { ArrowLeft: which === 'chat' ? 20 : -20, ArrowRight: which === 'chat' ? -20 : 20, ArrowUp: 20, ArrowDown: -20 }[e.key];
        if (!by || (which === 'panel') !== (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return;
        e.preventDefault();
        setSize((s) => { const n = { ...s, [which]: Math.max(which === 'panel' ? 110 : 200, now + by) }; localStorage.setItem('cv.sizes', JSON.stringify(n)); return n; });
      }} />
  );
  const right = code && chat;
  const style: CSSProperties = {
    gridTemplateColumns: `${side ? `${sw}px 6px ` : ''}minmax(0, 1fr)${right ? ` 6px ${cw}px` : ''}`,
    gridTemplateRows: `minmax(0, 1fr)${panel ? ` 6px ${ph}px` : ''}`,
    gridTemplateAreas: ['main', 'g3', 'panel'].slice(0, panel ? 3 : 1).map((m) => `"${side ? 'side g1 ' : ''}${m}${right ? ' g2 chat' : ''}"`).join(' '),
  };
  return (
    <div className={`deck${grab ? ' grab' : ''}`} ref={box} style={style}>
      {side && <aside className="pane side" style={{ gridArea: 'side' }} aria-label={w.view === 'explorer' ? 'Explorer' : w.view === 'search' ? 'Search' : 'Source control'}>{w.view === 'explorer' ? <Explorer /> : w.view === 'search' ? <SearchView /> : <Scm />}</aside>}
      {side && bar('side', 'g1', 'Width of the side bar', sw)}
      {code && <div className="cell" style={{ gridArea: 'main' }}><EditorArea /></div>}
      {right && bar('chat', 'g2', 'Width of the Chat', cw)}
      <section className="pane chatpane" hidden={!chat} style={{ gridArea: right ? 'chat' : 'main' }} aria-label="Chat"><ChatWidget /></section>
      {panel && bar('panel', 'g3', 'Height of the panel', ph)}
      <div className="cell" hidden={!panel} style={{ gridArea: panel ? 'panel' : undefined }}><Panel /></div>
    </div>
  );
}

type RunEnd = Extract<CvEvent, { type: 'run.end' }>;

export function StatusBar({ claude, claudeTone, onClaude, onServer }: { claude: string; claudeTone: string; onClaude: () => void; onServer: () => void }): JSX.Element {
  const cv = useCv();
  const w = useWork();
  const p = usePrefs();
  const c = useCursor();
  const problems = useProblems();
  const bad = problems.filter((x) => x.bad).length;
  const test = [...cv.events].reverse().find((e): e is RunEnd => e.type === 'run.end' && e.kind === 'test');
  const changes = cv.git?.files.length ?? 0;
  const togglePanel = (id: 'problems' | 'runs') => (): void => work.put({ panel: w.panel === id ? null : id });
  const server = cv.connected ? 'Codeville Server is answering' : 'Reconnecting to Codeville Server';
  return (
    <footer className="statusbar">
      <div className="hud" role="group" aria-label="Project status">
        {cv.git && <Res icon="branch" value={cv.git.branch} tip={`On the branch ${cv.git.branch}. Switch or make a branch`} onClick={() => openPalette('branch')} />}
        {cv.git && <Res icon="diff" value={changes} tip={changes ? `${changes} changed files. Show them` : 'No changes'} onClick={() => work.put({ view: 'scm', side: true })} />}
        <Res icon="warn" value={problems.length} tip={problems.length ? `${bad} errors, ${problems.length - bad} warnings. Show them` : 'No problems'} tone={bad ? 'badt' : ''} onClick={togglePanel('problems')} />
        <Res icon="flask" value={test ? (test.failed ? `${test.failed} failed` : `${test.passed} passed`) : 'No tests run'} tip={test ? `Last test run: ${test.passed} passed, ${test.failed} failed` : 'No test run yet'} tone={!test ? 'opt-wide' : test.failed ? 'badt' : 'go'} onClick={togglePanel('runs')} />
        <AgentsRes />
      </div>
      <span className="sp" />
      {c && (
        <div className="hud" role="group" aria-label="Editor">
          <Res value={`Line ${c.line}, column ${c.col}${c.selected ? ` (${c.selected} selected)` : ''}`} tip={`Go to a line (${keys('Ctrl+G')})`} onClick={() => openPalette('line')} />
          <Res value={c.spaces ? `Spaces: ${c.spaces}` : 'Tabs'} tip="How this file is indented" tone="opt-wide" />
          <Res value={c.eol} tip={c.eol === 'LF' ? 'Line ends: LF (Linux, macOS)' : 'Line ends: CRLF (Windows)'} tone="opt-wide" />
          <Res value={c.language} tip="Language of this file" tone="opt-wide" />
        </div>
      )}
      <Res icon="sparkle" value={p.suggest ? (w.suggestError ? 'Suggestions: problem' : 'Suggestions on') : 'Suggestions off'} tip={p.suggest ? (w.suggestError ? `${w.suggestError}. Click to switch suggestions off` : 'The AI suggests code while you type. Tab takes it. Click to switch it off') : 'Let the AI suggest code while you type. Each pause is a small request to your model'} tone={p.suggest && w.suggestError ? 'warn' : 'opt-wide'} onClick={() => { work.put({ suggestError: '' }); prefs.set({ suggest: !p.suggest }); }} />
      <div className="lamps" role="group" aria-label="Connections">
        <button className={`lampbtn ${claudeTone}`} onClick={onClaude} title={claude} aria-label={claude}><i aria-hidden="true" /> Claude Code</button>
        <button className={`lampbtn ${cv.connected ? 'go' : 'bad'}`} onClick={onServer} title={server} aria-label={server}><i aria-hidden="true" /> {cv.connected ? 'Server' : 'Reconnecting…'}</button>
      </div>
    </footer>
  );
}

/** What just happened, with the way back. */
export function FlashBar(): JSX.Element | null {
  const f = useWork().flash;
  return (
    <div className="flashes" aria-live="polite">
      {f && (
        <div key={f.id} className={`flash${f.bad ? ' bad' : ''}`} role={f.bad ? 'alert' : 'status'}>
          <span>{f.text}</span>
          {f.action && <button className="lnk" onClick={() => { hush(); f.action!.run(); }}>{f.action.label}</button>}
          <button className="ico" aria-label="Dismiss" onClick={hush}><Ico name="close" size={13} /></button>
        </div>
      )}
    </div>
  );
}

export function QuestionBox(): JSX.Element {
  const q = useWork().question;
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (q) ref.current?.showModal(); else ref.current?.close(); }, [q]);
  return (
    <dialog className="ask" ref={ref} aria-labelledby="ask-t" onCancel={(e) => { e.preventDefault(); q?.answer('cancel'); }}>
      {q && (
        <>
          <h2 id="ask-t">{q.title}</h2>
          <p>{q.body}</p>
          <div className="askacts">
            <button className="btn" onClick={() => q.answer('cancel')}>Cancel</button>
            {q.no && <button className="btn" onClick={() => q.answer('no')}>{q.no}</button>}
            <button className="big" autoFocus onClick={() => q.answer('yes')}>{q.yes}</button>
          </div>
        </>
      )}
    </dialog>
  );
}

export function SettingsPanel({ onClose }: { onClose: () => void }): JSX.Element {
  const p = usePrefs();
  const box = useRef<HTMLDivElement>(null);
  const flip = (k: keyof Prefs, name: string, about = ''): JSX.Element => (
    <label className="setrow"><input type="checkbox" checked={!!p[k]} onChange={(e) => prefs.set({ [k]: e.target.checked })} /><span>{name}{about && <em>{about}</em>}</span></label>
  );
  const off = useCallback((e: Event) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.('[data-settings]')) onClose(); }, [onClose]);
  useEffect(() => { window.addEventListener('pointerdown', off, true); return () => window.removeEventListener('pointerdown', off, true); }, [off]);
  return (
    <div className="cust" role="dialog" aria-label="Settings" ref={box}>
      <div className="custh"><b>Settings</b><span className="sp" /><button className="ico" aria-label="Close" title="Close (Esc)" onClick={onClose}><Ico name="close" size={14} /></button></div>
      <div className="fl">Theme</div>
      <ThemePick />
      <div className="fl">Editor</div>
      <div className="setnum">
        <label>Text size<select value={p.size} onChange={(e) => prefs.set({ size: Number(e.target.value) })}>{[11, 12, 13, 14, 15, 16, 18, 20].map((n) => <option key={n}>{n}</option>)}</select></label>
        <label>Tab size<select value={p.tab} onChange={(e) => prefs.set({ tab: Number(e.target.value) })}>{[2, 3, 4, 8].map((n) => <option key={n}>{n}</option>)}</select></label>
      </div>
      {flip('autosave', 'Save by itself', 'A second after you stop typing')}
      {flip('format', 'Tidy up when saving', 'JavaScript, TypeScript, JSON, CSS and HTML')}
      {flip('wrap', 'Wrap long lines')}
      {flip('minimap', 'Small map of the file')}
      {flip('suggest', 'AI suggestions while typing', 'Each pause is a small request to your model')}
      <button className="btn sm" onClick={() => window.dispatchEvent(new Event('cv:reset-layout'))}>Reset the sizes of the panes</button>
    </div>
  );
}

/** Runs one of the editor's own commands on the file on the screen. */
export const editorDoes = (id: string) => (): void => {
  const e = liveEditor();
  e?.focus();
  void e?.getAction(id)?.run();
};

/** When a part of the window breaks, say so and offer a fresh start. Text that was not saved is kept and comes back. */
export class Safe extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: '' };
  static getDerivedStateFromError(e: unknown): { error: string } {
    return { error: String((e as Error)?.message ?? e) };
  }
  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="edempty" role="alert">
        <p><b>This window hit a problem</b></p>
        <p className="mut">Text that you have not saved is kept and comes back. Details: {this.state.error}</p>
        <p><button className="big" onClick={() => location.reload()}>Open the window again</button></p>
      </div>
    );
  }
}
