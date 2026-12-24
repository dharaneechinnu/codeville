import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, bridge, inEditor } from './api.js';
import { Workspace, loadLayout, saveLayout, CODE_PRESETS, PRESETS, type Layout, type WId } from './layout.js';
import { useAgentLink } from './agentlink.js';
import { Ico, type IconName } from './icons.js';
import { ConnectAgent, CustomizePanel, EditorPopup, ExtensionsPopup, NewProjectPopup, TerminalPopup } from './popups.js';
import { AIHub, openHub, type HubTab } from './aihub.js';
import { useEngines } from './engines.js';
import { HudBar, Toasts } from './hud.js';
import { ThemePick } from './theme.js';
import { TeamPage, teamModels } from './team.js';
import { MemoryPage, useMemory, useMemorySync } from './memory.js';
import { SkillsPage } from './skills.js';
import { AgentsPage, Notifier } from './agents.js';
import { CvProvider, useCv } from './state.js';
import { AnalysisProgress, VizWidget } from './viz.js';
import { ChatWidget, FilesWidget, GitWidget } from './widgets.js';

export default function App(): JSX.Element {
  return (
    <CvProvider>
      <Shell />
      <Notifier />
    </CvProvider>
  );
}

function Shell(): JSX.Element {
  const cv = useCv();
  // The visualizer is a feature the admin switches on. Without it the window is a plain coding workspace.
  const withViz = cv.features.visualizer || cv.features.testVisualizer;
  const presets = withViz ? PRESETS : CODE_PRESETS;
  const [layouts, setLayouts] = useState(() => ({ viz: loadLayout(true), code: loadLayout(false) }));
  const layout = withViz ? layouts.viz : layouts.code;
  const [adjust, setAdjust] = useState(false);
  const [custom, setCustom] = useState(false);
  const [menu, setMenu] = useState(false);
  const [ext, setExt] = useState(false);
  const [newp, setNewp] = useState(false);
  // The AI Hub and the Team page cover the whole window, on top of the project or the welcome screen.
  const [hub, setHub] = useState<HubTab | null>(null);
  const [team, setTeam] = useState(false);
  const [skills, setSkills] = useState(false);
  const [memory, setMemory] = useState(false);
  const [agents, setAgents] = useState(false);
  useEffect(() => {
    const show = (): void => setAgents(true);
    window.addEventListener('cv:open-agents', show);
    return () => window.removeEventListener('cv:open-agents', show);
  }, []);
  // The list of agents lies over the other pages, so opening one of those closes it.
  useEffect(() => setAgents(false), [hub, team, skills, memory]);
  useEffect(() => {
    const open = (tab: HubTab) => (): void => {
      setTeam(false);
      setSkills(false);
      setMemory(false);
      setHub(tab);
    };
    const openAccounts = open('accounts');
    const onHub = (e: Event): void => open(((e as CustomEvent).detail as HubTab) ?? 'accounts')();
    const openT = (): void => {
      setHub(null);
      setSkills(false);
      setMemory(false);
      setTeam(true);
    };
    const openS = (): void => {
      setHub(null);
      setTeam(false);
      setMemory(false);
      setSkills(true);
    };
    const openM = (): void => {
      setHub(null);
      setTeam(false);
      setSkills(false);
      setMemory(true);
    };
    window.addEventListener('cv:open-engines', openAccounts);
    window.addEventListener('cv:open-ai-setup', openAccounts);
    window.addEventListener('cv:open-hub', onHub);
    window.addEventListener('cv:open-team', openT);
    window.addEventListener('cv:open-skills', openS);
    window.addEventListener('cv:open-memory', openM);
    return () => {
      window.removeEventListener('cv:open-memory', openM);
      window.removeEventListener('cv:open-engines', openAccounts);
      window.removeEventListener('cv:open-ai-setup', openAccounts);
      window.removeEventListener('cv:open-hub', onHub);
      window.removeEventListener('cv:open-team', openT);
      window.removeEventListener('cv:open-skills', openS);
    };
  }, []);

  const setLayout = useCallback((fn: (l: Layout) => Layout) => {
    setLayouts((all) => {
      const mode = withViz ? 'viz' : 'code';
      const next = fn(all[mode]);
      saveLayout(next, withViz);
      return { ...all, [mode]: next };
    });
  }, [withViz]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key === '`') {
        e.preventDefault();
        cv.setTerminalOpen(!cv.terminalOpen);
      }
      if (e.key === 'Escape') {
        setMenu(false);
        setCustom(false);
        setAdjust(false);
        setHub(null);
        setTeam(false);
        setSkills(false);
        setMemory(false);
        setAgents(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cv]);

  // Hooks must run on every render, so this one stays above the early return below.
  const link = useAgentLink();
  useMemorySync();

  const toolbox = cv.activity?.running ?? [];
  const needs = toolbox.some((r) => r.state === 'waiting');
  const pageOpen = !!hub || team || skills || memory || agents;
  const asked = useMemory()?.memories.filter((m) => !m.kept).length ?? 0;
  const closePages = (): void => {
    setHub(null);
    setTeam(false);
    setSkills(false);
    setMemory(false);
    setAgents(false);
  };
  /** Opens one page, or goes back to the work when it is the open one. */
  const toggle = (open: boolean, set: (v: boolean) => void) => (): void => {
    closePages();
    set(!open);
  };
  const pages = (
    <>
      {teamModels}
      {hub ? <AIHub tab={hub} setTab={setHub} onBack={() => setHub(null)} /> : null}
      {team ? <TeamPage onBack={() => setTeam(false)} /> : null}
      {skills && cv.root ? <SkillsPage onBack={() => setSkills(false)} /> : null}
      {memory && cv.root ? <MemoryPage onBack={() => setMemory(false)} /> : null}
      {agents ? <AgentsPage onBack={() => setAgents(false)} /> : null}
    </>
  );
  if (inEditor()) {
    return (
      <div className="app editor">
        <nav className="rail" aria-label="Codeville">
          <RailBtn icon="chat" name="Chat" on={!pageOpen} onClick={closePages} />
          <RailBtn icon="bot" name="Agents" tip={needs ? 'Agents: one needs you' : 'Agents at work'} on={agents} onClick={toggle(agents, setAgents)}>
            {toolbox.length > 0 && <b className={needs ? 'needs' : ''}>{needs ? '!' : toolbox.length}</b>}
          </RailBtn>
          <RailBtn icon="team" name="Team" on={team} onClick={toggle(team, setTeam)} />
          <RailBtn icon="bolt" name="Skills" tip="Skills: how to work in this project" on={skills} onClick={toggle(skills, setSkills)} />
          <RailBtn icon="memory" name="Memory" tip={asked ? `Memory: ${asked} suggested` : 'Memory: what every agent is told'} on={memory} onClick={toggle(memory, setMemory)}>
            {asked > 0 && <b>{asked}</b>}
          </RailBtn>
          <span className="sp" />
          <RailBtn icon="sparkle" name="AI Hub" tip="AI Hub: accounts, keys and local models" on={!!hub} onClick={() => { const open = !!hub; closePages(); setHub(open ? null : 'accounts'); }} />
        </nav>
        <main className="work">
          {!cv.connected && cv.analysis && <div className="notice" role="status">Reconnecting to Codeville Server…</div>}
          {cv.analysis ? <ChatWidget /> : <EditorStart />}
          {pages}
        </main>
        <Toasts />
      </div>
    );
  }
  if (!cv.analysis) return <>{<Welcome />}{pages}<Toasts /></>;

  const render = (id: WId): JSX.Element => (id === 'chat' ? <ChatWidget /> : id === 'viz' ? <VizWidget /> : id === 'files' ? <FilesWidget /> : <GitWidget />);
  const claude = link.state === 'active' ? 'Claude Code is connected' : link.state === 'installed' ? 'Claude Code: waiting for a session' : 'Connect Claude Code';
  const server = cv.connected ? 'Codeville Server is answering' : 'Reconnecting to Codeville Server';

  return (
    <div className="app">
      <header className="top">
        <div className="brand" title="Codeville">
          <i aria-hidden="true" />
          <span>Codeville</span>
        </div>
        <div className="menuwrap">
          <button className="btn proj" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)} title={`${cv.analysis.title || cv.analysis.name}: ${cv.analysis.kind}. Open another project`}>
            <span>{cv.analysis.name}</span>
            <Ico name="down" size={13} />
          </button>
          {menu && (
            <div className="menu pmenu" role="menu">
              <button role="menuitem" onClick={() => { setMenu(false); void cv.chooseFolder(); }}>
                <span>Open a folder…</span>
              </button>
              <button role="menuitem" onClick={() => { setMenu(false); setNewp(true); }}>
                <span>New or copy a project…</span>
              </button>
              {cv.recent.some((r) => r !== cv.root) && <div className="mh">Recent</div>}
              {cv.recent.filter((r) => r !== cv.root).map((r) => (
                <button key={r} role="menuitem" onClick={() => { setMenu(false); void cv.openProject(r); }} title={r}>
                  <span>{r.split(/[\\/]/).pop()}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="sp" />
        <button className="btn hubbtn" aria-pressed={!!hub} onClick={() => { const open = !!hub; closePages(); setHub(open ? null : 'accounts'); }} title="AI Hub: accounts, keys, local models and the server">
          <Ico name="sparkle" size={15} />
          <span>AI Hub</span>
        </button>
      </header>

      <div className="shell">
        <nav className="rail" aria-label="Tools">
          <RailBtn icon="chat" name="Workspace" on={!pageOpen} onClick={closePages} />
          <RailBtn icon="bot" name="Agents" tip={needs ? 'Agents: one needs you' : 'Agents at work'} on={agents} onClick={toggle(agents, setAgents)}>
            {toolbox.length > 0 && <b className={needs ? 'needs' : ''}>{needs ? '!' : toolbox.length}</b>}
          </RailBtn>
          <RailBtn icon="team" name="Team" on={team} onClick={toggle(team, setTeam)} />
          <RailBtn icon="bolt" name="Skills" tip="Skills: how to work in this project" on={skills} onClick={toggle(skills, setSkills)} />
          <RailBtn icon="memory" name="Memory" tip={asked ? `Memory: ${asked} suggested` : 'Memory: what every agent is told'} on={memory} onClick={toggle(memory, setMemory)}>
            {asked > 0 && <b>{asked}</b>}
          </RailBtn>
          <hr />
          <RailBtn icon="terminal" name="Terminal" tip="Terminal (Ctrl+`)" on={cv.terminalOpen} onClick={() => cv.setTerminalOpen(!cv.terminalOpen)} />
          <RailBtn icon="editor" name="Editor" on={cv.editorOpen} onClick={() => cv.setEditorOpen(!cv.editorOpen)} />
          <RailBtn icon="extensions" name="Extensions" on={ext} onClick={() => setExt(!ext)} />
          <span className="sp" />
          <RailBtn icon="layout" name="Adjust layout" on={adjust} onClick={() => { closePages(); setAdjust(!adjust); }} />
          <RailBtn icon="gear" name="Settings" tip="Theme and layout" on={custom} onClick={() => setCustom(!custom)} />
        </nav>
        <main className="work">
          {cv.error && (
            <div className="notice bad" role="alert">
              <b>That did not work.</b> {cv.error}
            </div>
          )}
          {adjust && (
            <div className="adjbar">
              <span>Drag a panel by its title to move it. Drag the lines to resize; double-click one to reset it.</span>
              <span className="sp" />
              {Object.entries(presets).map(([k, p]) => (
                <button key={k} className="btn sm" onClick={() => setLayout(() => structuredClone(p.layout))}>
                  {p.name}
                </button>
              ))}
              <button className="btn sm" onClick={() => setAdjust(false)}>
                Done
              </button>
            </div>
          )}
          <Workspace layout={layout} setLayout={setLayout} adjust={adjust} withViz={withViz} render={render} />
          {pages}
          {custom && <CustomizePanel presets={presets} withViz={withViz} layout={layout} setLayout={setLayout} onClose={() => setCustom(false)} />}
        </main>
      </div>

      <footer className="statusbar">
        <HudBar withViz={withViz} />
        <span className="sp" />
        <div className="lamps" role="group" aria-label="Connections">
          <button className={`lampbtn ${link.state === 'active' ? 'go' : link.state === 'installed' ? 'warn' : ''}`} onClick={() => setExt(true)} title={claude} aria-label={claude}>
            <i aria-hidden="true" /> Claude Code
          </button>
          <button className={`lampbtn ${cv.connected ? 'go' : 'bad'}`} onClick={() => { closePages(); setHub('server'); }} title={server} aria-label={server}>
            <i aria-hidden="true" /> {cv.connected ? 'Server' : 'Reconnecting…'}
          </button>
        </div>
      </footer>

      <TerminalPopup />
      <EditorPopup />
      {ext && <ExtensionsPopup onClose={() => setExt(false)} />}
      {newp && <NewProjectPopup onClose={() => setNewp(false)} />}
      <Toasts />
    </div>
  );
}

function RailBtn({ icon, name, tip, on, onClick, children }: { icon: IconName; name: string; tip?: string; on: boolean; onClick: () => void; children?: ReactNode }): JSX.Element {
  return (
    <button aria-pressed={on} onClick={onClick} title={tip ?? name} aria-label={name}>
      <Ico name={icon} size={19} />
      {children}
    </button>
  );
}

/** Until the open folder has been read, or when none is open. */
function EditorStart(): JSX.Element {
  const cv = useCv();
  return (
    <div className="edstart">
      {cv.error ? (
        <div className="cc err" role="alert">
          <b>Could not read this folder</b>
          <div>{cv.error}</div>
          <div className="mbtn"><button onClick={() => void cv.openProject(cv.root)}>Try again</button></div>
        </div>
      ) : cv.root ? (
        <><p className="mut" role="status">Reading the project…</p><AnalysisProgress /></>
      ) : (
        <p className="mut">Open a folder in the editor (File, Open Folder). Codeville works on the folder that is open.</p>
      )}
    </div>
  );
}

interface Check {
  id: string;
  title: string;
  about: string;
  required: boolean;
  ok: boolean;
  version: string;
  next: string;
}

function Welcome(): JSX.Element {
  const cv = useCv();
  const b = bridge();
  const [typed, setTyped] = useState(cv.root);
  const [newp, setNewp] = useState(false);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const link = useAgentLink();

  const runChecks = useCallback(() => {
    api<{ checks: Check[] }>('/api/doctor')
      .then((d) => setChecks(d.checks))
      .catch(() => setChecks(null));
  }, []);
  useEffect(() => {
    if (cv.connected) runChecks();
  }, [cv.connected, runChecks]);

  const gitMissing = checks?.some((c) => c.required && !c.ok) ?? false;


  const step1 = cv.connected && !gitMissing;
  const { keys } = useEngines();
  const withViz = cv.features.visualizer || cv.features.testVisualizer;
  const step2 = link.state !== 'none' || keys.length > 0;
  return (
    <div className="welcome">
      <div className="wstart">
        <header className="whead">
          <div className="brand">
            <i aria-hidden="true" />
            <div>
              <h1>Codeville</h1>
              <p>{withViz ? 'Build with your own AI, and see what it changes.' : 'Build with your own AI. Your keys, your computer, no account.'}</p>
            </div>
          </div>
          <ThemePick />
        </header>

        <section className="wstep" aria-label="Open a project">
          <div className="wsh">
            <h2>Open a project</h2>
          </div>
          {cv.error && (
            <div className="cc err" role="alert">
              <b>Could not open that folder</b>
              <div>{cv.error}</div>
            </div>
          )}
          {b.pickFolder ? (
            <div className="wacts">
              <button className="big wgo" disabled={cv.busy} onClick={() => void cv.chooseFolder()}>
                <Ico name="folder" size={16} /> {cv.busy ? 'Reading the project…' : 'Open a folder'}
              </button>
              <button className="btn" onClick={() => setNewp(true)}>New or copy…</button>
            </div>
          ) : (
            <>
              <form
                className="pathform"
                onSubmit={(e) => {
                  e.preventDefault();
                  void cv.openProject(typed);
                }}
              >
                <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="C:\path\to\project" aria-label="Project folder" />
                <button className="big" type="submit" disabled={cv.busy}>
                  {cv.busy ? 'Reading…' : 'Open'}
                </button>
              </form>
              <div className="wacts"><button className="btn" onClick={() => setNewp(true)}>New or copy…</button></div>
            </>
          )}
          <AnalysisProgress />
          {cv.recent.length > 0 && (
            <>
              <p className="wsub">Recent</p>
              <div className="recent" role="group" aria-label="Recent projects">
                {cv.recent.map((r) => (
                  <button key={r} className="rchip" onClick={() => void cv.openProject(r)} title={r}>
                    <Ico name="folder" size={15} />
                    {r.split(/[\\/]/).pop()}
                    <span>{r}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>

        <div className="wcol">
          <section className="wstep" aria-label="Connect an AI">
            <div className="wsh">
              <h2>Connect an AI</h2>
              {step2 && <span className="wdone"><Ico name="check" size={13} /> Ready</span>}
            </div>
            {keys.length > 0 && <p className="cs">{keys.map((k) => k.label).join(', ')}. The Chat can use it now.</p>}
            {link.claudeFound ? <ConnectAgent /> : keys.length === 0 && <p className="cs">Paste a key, or use an agent you already have.</p>}
            <div className="wais" role="group" aria-label="Ways to add an AI">
              <button className="aichip" onClick={() => openHub('free')}><Ico name="key" size={15} />Free key<span>Groq, Gemini, OpenRouter</span></button>
              <button className="aichip" onClick={() => openHub('paid')}><Ico name="key" size={15} />Paid key<span>Anthropic, OpenAI, DeepSeek and others</span></button>
              <button className="aichip" onClick={() => openHub('accounts')}><Ico name="bot" size={15} />Your account<span>Claude Code, Codex, Gemini, Copilot</span></button>
              <button className="aichip" onClick={() => openHub('local')}><Ico name="cpu" size={15} />On this computer<span>Ollama, LM Studio, llama.cpp, vLLM</span></button>
            </div>
          </section>

          <section className="wstep" aria-label="This computer">
            <div className="wsh">
              <h2>This computer</h2>
              {step1 && <span className="wdone"><Ico name="check" size={13} /> Ready</span>}
            </div>
            {!cv.connected && <p className="cs">Starting the server…</p>}
            {checks && (
              <ul className="checks">
                {checks.filter((c) => !c.ok || c.required).map((c) => (
                  <li key={c.id} className={c.ok ? 'ok' : c.required ? 'bad' : 'warn'} title={c.ok ? c.version : `${c.about} ${c.next}`}>
                    <b aria-hidden="true">{c.ok ? <Ico name="check" size={14} /> : c.required ? <Ico name="close" size={14} /> : <Ico name="minus" size={14} />}</b>
                    <span>
                      {c.title}{!c.ok && !c.required && <span className="opt"> optional</span>}
                      {!c.ok && <em>{c.next}</em>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {checks && checks.some((c) => !c.ok) && (
              <div className="wacts">
                <button className="btn sm" onClick={runChecks}>
                  <Ico name="refresh" size={13} /> Check again
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
      {newp && <NewProjectPopup onClose={() => setNewp(false)} />}
    </div>
  );
}
