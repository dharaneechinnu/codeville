/** Under the code: real terminals, problems, and the runs of tests and checks. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import { api, onTerm, type TermPart } from './api.js';
import { FileIcon } from './editor.js';
import { withKey } from './keymap.js';
import { Ico } from './icons.js';
import { useCv } from './state.js';
import { loadMonaco, sayError, useWork, work, type Mark, type PanelId } from './work.js';

interface Info { id: string; name: string; cwd: string; n: number; text: string }

export function useProblems(): Mark[] {
  const w = useWork();
  const { events } = useCv();
  return useMemo(() => {
    let run = '';
    for (let i = events.length - 1; i >= 0; i--) { const e = events[i]!; if (e.type === 'run.end') { run = e.runId; break; } }
    const tests: Mark[] = events.flatMap((e) => (e.type === 'step.fail' && e.runId === run && e.problem.file ? [{ path: e.problem.file, line: e.problem.line ?? 1, col: 1, message: `${e.name}: ${e.problem.what}`, bad: true }] : []));
    return [...tests, ...w.marks];
  }, [events, w.marks]);
}

/** Keeps the list of what the editor finds in the open files. */
export function useMarks(): void {
  const some = useWork().tabs.some((t) => t.kind === 'file');
  useEffect(() => {
    if (!some) return undefined;
    let off = (): void => undefined;
    let on = true;
    void loadMonaco().then((m) => {
      if (!on) return;
      const read = (): void => work.put({ marks: m.editor.getModelMarkers({}).filter((x) => x.severity >= 4).flatMap((x) => {
        const path = Object.values(work.get().docs).find((d) => d.model?.uri.toString() === x.resource.toString())?.path;
        return path ? [{ path, line: x.startLineNumber, col: x.startColumn, message: x.message, bad: x.severity === 8 }] : [];
      }) });
      read();
      const d = m.editor.onDidChangeMarkers(read);
      off = () => d.dispose();
    }).catch(() => undefined);
    return () => { on = false; off(); };
  }, [some]);
}

export function Panel(): JSX.Element {
  const w = useWork();
  const cv = useCv();
  const problems = useProblems();
  const [terms, setTerms] = useState<Info[] | null>(null);
  const [active, setActive] = useState('');
  const making = useRef(false);
  const root = w.root;
  const tab = w.panel ?? 'terminal';
  // A panel that was opened once stays alive, so the terminals keep their screens.
  const [used, setUsed] = useState(false);
  useEffect(() => { if (w.panel === 'terminal') setUsed(true); }, [w.panel]);

  const add = async (): Promise<void> => {
    if (making.current) return;
    making.current = true;
    try {
      const t = await api<Info>('/api/term/open', { path: root, cols: 100, rows: 14 });
      setTerms((l) => [...(l ?? []).filter((x) => x.id !== t.id), t]);
      setActive(t.id);
    } catch (err) {
      sayError(err);
      setTerms((l) => l ?? []);
    } finally {
      making.current = false;
    }
  };
  useEffect(() => {
    if (!used || !cv.connected) return;
    void api<{ terms: Info[] }>('/api/terms', { path: root }).then(({ terms: l }) => {
      setTerms(l);
      setActive((a) => (l.some((x) => x.id === a) ? a : (l[0]?.id ?? '')));
      if (!l.length) void add();
    }).catch(sayError);
  }, [used, cv.connected, root]); // eslint-disable-line react-hooks/exhaustive-deps
  // The Run button opened a terminal of its own: it comes to the front.
  useEffect(() => {
    const on = (e: Event): void => {
      const t = (e as CustomEvent<Info>).detail;
      setTerms((l) => [...(l ?? []).filter((x) => x.id !== t.id), t]);
      setActive(t.id);
      if (work.get().panel !== 'terminal') work.put({ panel: 'terminal' });
    };
    window.addEventListener('cv:term', on);
    return () => window.removeEventListener('cv:term', on);
  }, []);
  useEffect(() => onTerm((p) => { if (p.ended) setTerms((l) => { const left = l?.filter((x) => x.id !== p.term) ?? null; setActive((a) => (a === p.term ? (left?.[left.length - 1]?.id ?? '') : a)); return left; }); }), []);
  // The last shell ended by itself: the panel closes, as it does in VS Code.
  const had = useRef(0);
  useEffect(() => {
    if (had.current && terms?.length === 0 && work.get().panel === 'terminal') work.put({ panel: null });
    had.current = terms?.length ?? 0;
  }, [terms]);
  useEffect(() => { if (w.panel === 'terminal' && terms?.length === 0 && cv.connected) void add(); }, [w.panel]); // eslint-disable-line react-hooks/exhaustive-deps

  const names: [PanelId, string, number][] = [['terminal', 'Terminal', 0], ['problems', 'Problems', problems.length], ['runs', 'Runs', 0]];
  return (
    <section className="pane panel" aria-label="Panel">
      <header className="panh">
        <div role="tablist" aria-label="Panel">
          {names.map(([id, name, n]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => work.put({ panel: id })}>{name}{n > 0 && <b>{n}</b>}</button>)}
        </div>
        <span className="sp" />
        {tab === 'terminal' && (
          <>
            {(terms?.length ?? 0) > 1 && terms!.map((t, i) => <button key={t.id} className="ttab" aria-pressed={active === t.id} title={`Terminal ${i + 1}: ${t.name}`} onClick={() => setActive(t.id)}>{t.name} {i + 1}</button>)}
            <button className="ico" title="New terminal" aria-label="New terminal" onClick={() => void add()}><Ico name="plus" size={15} /></button>
            <button className="ico" title="End this terminal" aria-label="End this terminal" disabled={!active} onClick={() => void api('/api/term', { id: active, close: true }).catch(sayError)}><Ico name="trash" size={14} /></button>
          </>
        )}
        <button className="ico" title={withKey('Close the panel', 'panel')} aria-label="Close the panel" onClick={() => work.put({ panel: null })}><Ico name="close" size={15} /></button>
      </header>
      <div className="panb" hidden={tab !== 'terminal'}>{terms?.map((t) => <Screen key={t.id} info={t} on={active === t.id && w.panel === 'terminal'} />)}{!terms && <p className="mut pad" role="status">Starting a terminal…</p>}</div>
      {tab === 'problems' && <Problems list={problems} />}
      {tab === 'runs' && <Runs />}
    </section>
  );
}

function Screen({ info, on }: { info: Info; on: boolean }): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const it = useRef<{ term: Terminal; fit: FitAddon } | null>(null);
  const { connected } = useCv();
  useEffect(() => {
    let over = false;
    let seen = info.n;
    let clean = (): void => undefined;
    const early: TermPart[] = [];
    const take = (p: TermPart): void => {
      if (p.term !== info.id) return;
      if (!it.current) { early.push(p); return; }
      if (p.n > seen) { seen = p.n; it.current.term.write(p.data); }
    };
    const off = onTerm(take);
    void import('./terminal.js').then(({ screen, look }) => {
      if (over || !host.current) return;
      const s = screen();
      s.term.open(host.current);
      s.term.write(info.text);
      it.current = s;
      early.forEach(take);
      let line = Promise.resolve();
      let wait = '';
      // One request after the other, so what is typed arrives in order; keys pressed meanwhile go together.
      const send = (data: string): void => {
        wait += data;
        line = line.then(async () => {
          if (!wait) return;
          const now = wait.slice(0, 200_000);
          wait = wait.slice(now.length);
          await api('/api/term', { id: info.id, data: now }).catch(() => undefined);
          if (wait) send('');
        });
      };
      s.term.onData(send);
      let size = '';
      const fit = (): void => {
        if (!host.current?.offsetParent) return;
        s.fit.fit();
        const now = `${s.term.cols}x${s.term.rows}`;
        if (now !== size) { size = now; void api('/api/term', { id: info.id, cols: s.term.cols, rows: s.term.rows }).catch(() => undefined); }
      };
      s.term.attachCustomKeyEventHandler((e) => {
        if (e.type !== 'keydown') return true;
        // Copy when something is selected; without a selection Ctrl+C stops the program.
        if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'c' && s.term.hasSelection()) { void navigator.clipboard.writeText(s.term.getSelection()); s.term.clearSelection(); e.preventDefault(); return false; }
        if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'v') return false; // the browser pastes, and xterm takes it
        return true;
      });
      const ro = new ResizeObserver(() => window.requestAnimationFrame(fit));
      ro.observe(host.current);
      const mo = new MutationObserver(() => (s.term.options.theme = look()));
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      fit();
      if (work.get().panel === 'terminal') s.term.focus();
      clean = () => { ro.disconnect(); mo.disconnect(); s.term.dispose(); it.current = null; };
    });
    return () => { over = true; off(); clean(); };
  }, [info.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // The window was cut off for a while: draw again what the server kept.
  const was = useRef(connected);
  useEffect(() => {
    if (connected && !was.current) { it.current?.term.reset(); it.current?.term.write(info.text); }
    was.current = connected;
  }, [connected, info]);
  useEffect(() => { if (on) window.setTimeout(() => it.current?.term.focus(), 0); }, [on]);
  return <div className="xt" hidden={!on} ref={host} />;
}

function Problems({ list }: { list: Mark[] }): JSX.Element {
  const by = new Map<string, Mark[]>();
  for (const p of list) by.set(p.path, [...(by.get(p.path) ?? []), p]);
  return (
    <div className="tree probs">
      {list.length === 0 && <p className="mut pad">No problems. This list shows syntax errors in the files you have open, and what broke in the last test run.</p>}
      {[...by].map(([path, l]) => (
        <div key={path}>
          <div className="tr feat"><FileIcon path={path} /><span className="tn1">{path.split('/').pop()}</span><span className="dir">{path.split('/').slice(0, -1).join('/')}</span><em>{l.length}</em></div>
          {l.map((p, i) => (
            <button key={i} className="tr prob" title={p.message} onClick={() => work.open(path, { line: p.line, col: p.col })}>
              <span className={p.bad ? 'badtxt' : 'warntxt'}><Ico name={p.bad ? 'close' : 'warn'} size={13} /></span>
              <span className="tn1">{p.message}</span><span className="dir">line {p.line}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Commands whose result Codeville understands: tests, checks and builds. */
function Runs(): JSX.Element {
  const { run, output } = useCv();
  const [cmd, setCmd] = useState('');
  const hist = useRef<string[]>([]);
  const idx = useRef(0);
  const out = useRef<HTMLDivElement>(null);
  const last = output[output.length - 1];
  useEffect(() => void out.current?.scrollTo({ top: out.current.scrollHeight }), [last]);
  const go = (c: string): void => {
    if (!c.trim()) return;
    hist.current.push(c);
    idx.current = hist.current.length;
    void run(c);
    setCmd('');
  };
  const lines = output.filter((o) => o.stream !== 'delta' && o.stream !== 'tool').slice(-250);
  return (
    <div className="runs">
      <div className="tq">{['npm test', 'npm run lint', 'npm run build', 'python -m pytest -q'].map((c) => <button key={c} onClick={() => go(c)}>{c}</button>)}</div>
      <div className="termout" ref={out} role="log" aria-label="Output of the runs">
        {lines.length === 0 && <div className="dim">Run tests or a build here. Codeville reads the result: what failed shows in Problems, and agents can see it.</div>}
        {lines.map((o, i) => <div key={i} className={o.stream === 'err' ? 'tbad' : ''}>{o.line}</div>)}
      </div>
      <form className="tin" onSubmit={(e) => { e.preventDefault(); go(cmd); }}>
        <span aria-hidden="true">$</span>
        <input value={cmd} spellCheck={false} aria-label="Command to run" placeholder="npm test" onChange={(e) => setCmd(e.target.value)} onKeyDown={(e) => {
          const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
          if (!by) return;
          e.preventDefault();
          idx.current = Math.max(0, Math.min(hist.current.length, idx.current + by));
          setCmd(hist.current[idx.current] ?? '');
        }} />
      </form>
    </div>
  );
}
