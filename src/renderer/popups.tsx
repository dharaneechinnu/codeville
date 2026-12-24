import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, bridge } from './api.js';
import { ALL, PRESETS, TITLES, type Layout } from './layout.js';
import { useAgentLink } from './agentlink.js';
import { ThemePick } from './theme.js';
import { Ico } from './icons.js';
import { openSkills } from './skills.js';
import { useCv } from './state.js';
import { AIBar, AIModels, AIReview } from './aiedit.js';
import { EnginesSummary } from './engines.js';
import type { AIEdit } from './ai.js';

interface PopupProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  initial?: { right?: number; bottom?: number; top?: number; left?: number };
}

/** A window that floats above the layout. Drag its header to move it; pull the corner to resize it. */
export function Popup({ title, onClose, children, className = '', initial }: PopupProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  useEffect(() => {
    const move = (e: PointerEvent): void => {
      if (!drag.current || !ref.current) return;
      const el = ref.current;
      el.style.left = `${Math.max(0, Math.min(window.innerWidth - 80, e.clientX - drag.current.dx))}px`;
      el.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, e.clientY - drag.current.dy))}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    };
    const up = (): void => {
      drag.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, []);

  return (
    <div
      ref={ref}
      className={`tpop ${className}`}
      role="dialog"
      aria-label={title}
      style={{ right: initial?.right ?? 18, bottom: initial?.bottom, top: initial?.top, left: initial?.left }}
      onPointerDown={() => {
        document.querySelectorAll<HTMLElement>('.tpop').forEach((p) => (p.style.zIndex = '70'));
        if (ref.current) ref.current.style.zIndex = '71';
      }}
    >
      <div
        className="tph"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          const r = ref.current!.getBoundingClientRect();
          drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
          e.preventDefault();
        }}
      >
        <span className="grip" aria-hidden="true">::</span>
        <b>{title}</b>
        <span className="sp" />
        <button className="ib" onClick={onClose} aria-label={`Close ${title}`} title="Close"><Ico name="close" size={14} /></button>
      </div>
      <div className="tpb">{children}</div>
    </div>
  );
}

export function TerminalPopup(): JSX.Element | null {
  const { terminalOpen, setTerminalOpen, run, root, output } = useCv();
  const [cmd, setCmd] = useState('');
  const hist = useRef<string[]>([]);
  const idx = useRef(0);
  const out = useRef<HTMLDivElement>(null);

  useEffect(() => {
    out.current?.scrollTo({ top: out.current.scrollHeight });
  }, [output.length, terminalOpen]);

  if (!terminalOpen) return null;
  const submit = (c: string): void => {
    if (!c.trim()) return;
    hist.current.push(c);
    idx.current = hist.current.length;
    void run(c);
    setCmd('');
  };

  return (
    <Popup title="Terminal" onClose={() => setTerminalOpen(false)} className="term" initial={{ right: 18, bottom: 18 }}>
      <div className="tq">
        {['npm test', 'npm run lint', 'npm run build', 'git status'].map((c) => (
          <button key={c} onClick={() => submit(c)} disabled={!root}>
            {c}
          </button>
        ))}
      </div>
      <div className="termout" ref={out} role="log" aria-label="Terminal output">
        {output.length === 0 && <div className="dim">Run a command. Test, lint and build results also show in the Test view.</div>}
        {output.filter((o) => o.stream !== 'delta').slice(-250).map((o, i) => (
          <div key={i} className={o.stream === 'err' ? 'tbad' : ''}>
            {o.line}
          </div>
        ))}
      </div>
      <form
        className="tin"
        onSubmit={(e) => {
          e.preventDefault();
          submit(cmd);
        }}
      >
        <span>$</span>
        <input
          value={cmd}
          autoFocus
          spellCheck={false}
          aria-label="Terminal command"
          placeholder={root ? 'npm test' : 'Open a project first'}
          disabled={!root}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' && hist.current.length) {
              idx.current = Math.max(0, idx.current - 1);
              setCmd(hist.current[idx.current] ?? '');
            }
            if (e.key === 'ArrowDown') {
              idx.current = Math.min(hist.current.length, idx.current + 1);
              setCmd(hist.current[idx.current] ?? '');
            }
          }}
        />
      </form>
    </Popup>
  );
}

interface FileBody {
  file: string;
  text: string;
  lines: number;
  truncated: boolean;
}

/** The floating editor window. While the editor is docked beside the town, the dock shows it instead. */
export function EditorPopup(): JSX.Element | null {
  const { editorOpen, setEditorOpen, editorFile, editorDocked } = useCv();
  if (!editorOpen || editorDocked) return null;
  return (
    <Popup title={editorFile ?? 'Editor'} onClose={() => setEditorOpen(false)} className="editor" initial={{ top: 90, right: 40 }}>
      <EditorBody />
    </Popup>
  );
}

/** The editor fixed to the right of the town: what a pinch on a block opens during hand control. */
export function EditorDock(): JSX.Element {
  const { editorFile, setEditorOpen, setEditorDocked } = useCv();
  const name = editorFile?.split('/').pop() ?? 'Editor';
  return (
    <aside className="sidedit" aria-label={`Editor: ${editorFile ?? 'no file'}`}>
      <div className="tph">
        <b title={editorFile ?? ''}>{name}</b>
        <span className="mut small path">{editorFile?.split('/').slice(0, -1).join('/')}</span>
        <span className="sp" />
        <button onClick={() => setEditorDocked(false)} title="Show the editor as a floating window">Float</button>
        <button className="ib" onClick={() => setEditorOpen(false)} aria-label="Close the editor" title="Close"><Ico name="close" size={14} /></button>
      </div>
      <div className="tpb"><EditorBody /></div>
    </aside>
  );
}

/** A file's contents with the AI prompt under it, and the review of a proposed change. */
function EditorBody(): JSX.Element {
  const { editorOpen, editorFile, root, editorAsk, events } = useCv();
  const [body, setBody] = useState<FileBody | null>(null);
  const [err, setErr] = useState('');
  const [proposal, setProposal] = useState<AIEdit | null>(null);
  const [saved, setSaved] = useState('');
  const [reload, setReload] = useState(0);
  const [focus, setFocus] = useState(0);

  useEffect(() => {
    setProposal(null);
    setSaved('');
  }, [editorFile]);

  useEffect(() => {
    if (editorAsk) setFocus((n) => n + 1);
  }, [editorAsk]);

  // The file on the screen follows what an agent, or going back, did to it.
  const lastEvent = events[events.length - 1];
  useEffect(() => {
    if (lastEvent && (lastEvent.type === 'checkpoint.back' || lastEvent.type === 'turn.end')) setReload((n) => n + 1);
  }, [lastEvent]);

  useEffect(() => {
    if (!editorOpen || !editorFile || !root) return;
    let live = true;
    setErr('');
    api<FileBody>('/api/file', { path: root, file: editorFile })
      .then((b) => live && setBody(b))
      .catch((e: unknown) => {
        if (!live) return;
        setBody(null);
        setErr(e instanceof Error ? e.message : 'Could not open that file');
      });
    return () => {
      live = false;
    };
  }, [editorOpen, editorFile, root, reload]);

  const lines = body ? body.text.split(/\r?\n/) : [];
  return (
    <>
      {!editorFile && <p className="mut pad">Pick a file in Files or Source control to see it here.</p>}
      {err && (
        <div className="cc err pad">
          <b>Could not open that file</b>
          <div>
            <i>Broke</i>
            {err}
          </div>
        </div>
      )}
      {proposal && root ? (
        <AIReview
          root={root}
          edit={proposal}
          onRetry={() => {
            setProposal(null);
            setFocus((n) => n + 1);
          }}
          onDone={(ok) => {
            setProposal(null);
            setSaved(ok ? `Saved: ${proposal.summary || 'the change'}` : '');
            if (ok) setReload((n) => n + 1);
          }}
        />
      ) : (
        body && (
          <div className="code" aria-label={`Contents of ${body.file}`}>
            {saved && <div className="aisaved" role="status">{saved}</div>}
            {lines.map((l, i) => (
              <div key={i} className="ln">
                <i>{i + 1}</i>
                <s>{l || ' '}</s>
              </div>
            ))}
            {body.truncated && <div className="mline">Only the first part of this file is shown.</div>}
          </div>
        )
      )}
      {editorFile && root && body && !body.truncated && (
        <div hidden={!!proposal}>
          <AIBar root={root} file={editorFile} focusKey={focus} onProposal={setProposal} />
        </div>
      )}
    </>
  );
}

interface Template {
  id: string;
  title: string;
  about: string;
}

/** Start a project: a new folder from a template, or a copy of a repository. */
export function NewProjectPopup({ onClose }: { onClose: () => void }): JSX.Element {
  const { openProject } = useCv();
  const b = bridge();
  const [mode, setMode] = useState<'new' | 'clone'>('new');
  const [templates, setTemplates] = useState<Template[]>([]);
  const [template, setTemplate] = useState('node');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [parent, setParent] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ what: string; next: string } | null>(null);

  useEffect(() => {
    api<{ templates: Template[] }>('/api/project/templates')
      .then((d) => setTemplates(d.templates))
      .catch(() => setTemplates([]));
  }, []);

  const pick = async (): Promise<void> => {
    const p = await b.pickFolder?.();
    if (p) setParent(p);
  };

  const submit = async (): Promise<void> => {
    setBusy(true);
    setErr(null);
    try {
      const res =
        mode === 'new'
          ? await api<{ root: string }>('/api/project/new', { parent, name, template })
          : await api<{ root: string }>('/api/project/clone', { parent, url });
      await openProject(res.root);
      onClose();
    } catch (e) {
      const p = (e as { problem?: { what: string; why: string[]; next: string } }).problem;
      setErr({ what: p ? p.what : e instanceof Error ? e.message : 'Could not start the project', next: p?.next ?? 'Check the fields and try again.' });
    } finally {
      setBusy(false);
    }
  };

  const ready = !!parent && (mode === 'new' ? !!name : !!url);
  return (
    <Popup title="Start a project" onClose={onClose} className="newp" initial={{ top: 90, left: 140 }}>
      <form
        className="newform"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) void submit();
        }}
      >
        <div className="seg" role="tablist" aria-label="How to start">
          <button type="button" role="tab" aria-selected={mode === 'new'} aria-pressed={mode === 'new'} onClick={() => setMode('new')}>New</button>
          <button type="button" role="tab" aria-selected={mode === 'clone'} aria-pressed={mode === 'clone'} onClick={() => setMode('clone')}>Copy a repository</button>
        </div>

        {mode === 'new' && (
          <>
            <label className="fl" htmlFor="np-name">Name</label>
            <input id="np-name" type="text" value={name} placeholder="my-shop" onChange={(e) => setName(e.target.value)} autoFocus />
            <div className="fl">Template</div>
            <div className="tpls">
              {templates.map((t) => (
                <button type="button" key={t.id} className={`tpl ${template === t.id ? 'on' : ''}`} aria-pressed={template === t.id} onClick={() => setTemplate(t.id)}>
                  <b>{t.title}</b>
                  <span>{t.about}</span>
                </button>
              ))}
            </div>
          </>
        )}
        {mode === 'clone' && (
          <>
            <label className="fl" htmlFor="np-url">Repository link</label>
            <input id="np-url" type="text" value={url} placeholder="https://github.com/you/project.git" onChange={(e) => setUrl(e.target.value)} autoFocus />
          </>
        )}

        <label className="fl" htmlFor="np-parent">Put it in</label>
        <div className="pathform">
          <input id="np-parent" type="text" value={parent} placeholder="C:\Users\you\projects" onChange={(e) => setParent(e.target.value)} />
          {b.pickFolder && (
            <button type="button" className="btn" onClick={() => void pick()}>
              Browse
            </button>
          )}
        </div>

        {err && (
          <div className="cc err" role="alert">
            <b>{err.what}</b>
            <div>
              <i>Next</i>
              {err.next}
            </div>
          </div>
        )}
        <button className="big" type="submit" disabled={!ready || busy}>
          {busy ? (mode === 'new' ? 'Creating…' : 'Copying…') : mode === 'new' ? 'Create project' : 'Copy and open'}
        </button>
      </form>
    </Popup>
  );
}

/** The one place that connects Claude Code: a single button, then proof that events arrive. */
export function ConnectAgent(): JSX.Element {
  const link = useAgentLink();
  const [copied, setCopied] = useState(false);
  const plugin = bridge().pluginPath ?? '<path to the plugin folder>';
  const commands = `/plugin marketplace add ${plugin}\n/plugin install code-visualizer@code-visualizer`;
  const copy = (): void => {
    const done = (): void => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    };
    navigator.clipboard.writeText(commands).then(done, done);
  };

  const off = (
    <>
      {link.error && (
        <div className="cc err" role="alert">
          <b>{link.error.what}</b>
          <div>
            <i>Next</i>
            {link.error.next}
          </div>
        </div>
      )}
      <button className="btn sm ib" disabled={link.disconnecting} onClick={() => void link.disconnect()} title="Remove the Codeville plugin from Claude Code" aria-label="Disconnect Claude Code">
        <Ico name="unlink" />
        {link.disconnecting ? 'Disconnecting…' : 'Disconnect'}
      </button>
    </>
  );

  if (link.state === 'active') {
    return (
      <>
        <p className="cs ok">Connected. Claude Code activity is arriving.</p>
        {off}
      </>
    );
  }
  if (link.state === 'installed' || link.justConnected) {
    return (
      <div className="cc info">
        <b>Plugin installed</b>
        <div>
          <i>Next</i>
          Start a new Claude Code session (or restart the open one), then ask it anything. This turns green when the first event arrives.
        </div>
        {off}
      </div>
    );
  }
  return (
    <>
      <button className="big" disabled={link.connecting || !link.claudeFound} onClick={() => void link.connect()}>
        {link.connecting ? 'Connecting…' : 'Connect Claude Code'}
      </button>
      {!link.claudeFound && (
        <div className="cc err">
          <b>Claude Code was not found</b>
          <div>
            <i>Next</i>
            Install Claude Code, then restart Codeville.
          </div>
        </div>
      )}
      {link.error && (
        <div className="cc err" role="alert">
          <b>{link.error.what}</b>
          <div>
            <i>Next</i>
            {link.error.next}
          </div>
        </div>
      )}
      <details className="manual">
        <summary>Connect by hand instead</summary>
        <p className="mut small">Run these inside Claude Code:</p>
        <pre className="cmd">{commands}</pre>
        <button className="btn sm" onClick={copy}>{copied ? 'Copied' : 'Copy commands'}</button>
      </details>
    </>
  );
}

/** What can connect to the app: agents, git, AI engines and models, and the project's skills. */
export function ExtensionsPopup({ onClose }: { onClose: () => void }): JSX.Element {
  const { git, root } = useCv();
  const link = useAgentLink();

  return (
    <Popup title="Extensions" onClose={onClose} className="ext" initial={{ top: 90, right: 60 }}>
      <div className="extlist">
        <section className="extcard">
          <div className="exth">
            <b>Claude Code</b>
            <span className={`chip ${link.state === 'active' ? 'ok' : ''}`}>{link.state === 'active' ? 'Connected' : link.state === 'installed' ? 'Installed' : 'Not connected'}</span>
          </div>
          <p className="mut small">
            The Chat runs your own Claude Code on this computer as one continuing conversation, and gives it the Codeville tools (project map, problems, git).
            {link.claudeFound && <> {link.version ? `Version ${link.version}` : 'Installed'}, {link.signedIn ? 'signed in' : <b className="badmsg">not signed in: run `claude` in a terminal and sign in</b>}.</>}
          </p>
          <p className="mut small">Connecting the plugin is optional: it also shows what Claude Code does when you run it yourself in a terminal, and gives it the same tools there.</p>
          <ConnectAgent />
        </section>

        <section className="extcard">
          <div className="exth">
            <b>Git and GitHub</b>
            <span className={`chip ${git ? 'ok' : ''}`}>{git ? `On ${git.branch}` : root ? 'No git repository' : 'No project'}</span>
          </div>
          <p className="mut small">Stage, commit and push from Source control. Pushing uses the git login already on this computer, so nothing is stored here.</p>
        </section>

        <section className="extcard" id="ext-engines">
          <div className="exth">
            <b>AI engines</b>
            <span className="chip">Your own account</span>
          </div>
          <EnginesSummary />
        </section>

        <section className="extcard" id="ext-ai">
          <div className="exth">
            <b>AI models</b>
            <span className="chip">Your own key</span>
          </div>
          <AIModels />
        </section>

        <section className="extcard" id="ext-skills">
          <div className="exth">
            <b>Skills</b>
            <span className="chip">For this project</span>
          </div>
          <p className="mut small">Guides the agents read before they work here. Codeville builds the first ones from your project, and you can copy more from a git repository.</p>
          <button className="big" disabled={!root} onClick={() => { onClose(); openSkills(); }}>Open skills</button>
        </section>

        <section className="extcard soon">
          <div className="exth">
            <b>VS Code extensions</b>
            <span className="chip">Not supported yet</span>
          </div>
          <p className="mut small">They need VS Code's own extension host, which Codeville does not have.</p>
        </section>
      </div>
    </Popup>
  );
}

export function CustomizePanel({ presets, withViz, layout, setLayout, onClose }: { presets: typeof PRESETS; withViz: boolean; layout: Layout; setLayout: (fn: (l: Layout) => Layout) => void; onClose: () => void }): JSX.Element {
  return (
    <div className="cust" role="dialog" aria-label="Settings">
      <div className="fl">Theme</div>
      <ThemePick />
      <div className="fl">Layout</div>
      <div className="row2">
        {Object.entries(presets).map(([k, p]) => (
          <button key={k} className="btn sm" onClick={() => setLayout(() => structuredClone(p.layout))}>
            {p.name}
          </button>
        ))}
      </div>
      <div className="fl">Panels</div>
      {ALL.filter((id) => withViz || id !== 'viz').map((id) => (
        <label key={id}>
          <input type="checkbox" checked={layout.vis[id]} onChange={(e) => setLayout((l) => ({ ...l, vis: { ...l.vis, [id]: e.target.checked } }))} />
          {TITLES[id]}
        </label>
      ))}
      <p className="mut small">Drag a panel by its title to move it. Drag the lines between panels to resize.</p>
      <button className="btn sm" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
