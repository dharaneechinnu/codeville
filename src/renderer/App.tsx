import { useCallback, useEffect, useState } from 'react';
import { api, bridge } from './api.js';
import { Workspace, loadLayout, saveLayout, CODE_PRESETS, PRESETS, type Layout, type WId } from './layout.js';
import { useAgentLink } from './agentlink.js';
import { Ico } from './icons.js';
import { ConnectAgent, CustomizePanel, EditorPopup, ExtensionsPopup, NewProjectPopup, TerminalPopup } from './popups.js';
import { AIHub, openHub, type HubTab } from './aihub.js';
import { useEngines } from './engines.js';
import { HudBar, Toasts } from './hud.js';
import { MiniTown } from './minitown.js';
import { TeamPage, teamModels } from './team.js';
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
  const [agents, setAgents] = useState(false);
  useEffect(() => {
    const show = (): void => setAgents(true);
    window.addEventListener('cv:open-agents', show);
    return () => window.removeEventListener('cv:open-agents', show);
  }, []);
  // The list of agents lies over the other pages, so opening one of those closes it.
  useEffect(() => setAgents(false), [hub, team, skills]);
  useEffect(() => {
    const open = (tab: HubTab) => (): void => {
      setTeam(false);
      setSkills(false);
      setHub(tab);
    };
    const openAccounts = open('accounts');
    const onHub = (e: Event): void => open(((e as CustomEvent).detail as HubTab) ?? 'accounts')();
    const openT = (): void => {
      setHub(null);
      setSkills(false);
      setTeam(true);
    };
    const openS = (): void => {
      setHub(null);
      setTeam(false);
      setSkills(true);
    };
    window.addEventListener('cv:open-engines', openAccounts);
    window.addEventListener('cv:open-ai-setup', openAccounts);
    window.addEventListener('cv:open-hub', onHub);
    window.addEventListener('cv:open-team', openT);
    window.addEventListener('cv:open-skills', openS);
    return () => {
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
        setAgents(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cv]);

  // Hooks must run on every render, so this one stays above the early return below.
  const link = useAgentLink();

  const enginesPage = (
    <>
      {teamModels}
      {hub ? <AIHub tab={hub} setTab={setHub} onBack={() => setHub(null)} /> : null}
      {team ? <TeamPage onBack={() => setTeam(false)} /> : null}
      {skills && cv.root ? <SkillsPage onBack={() => setSkills(false)} /> : null}
      {agents ? <AgentsPage onBack={() => setAgents(false)} /> : null}
    </>
  );
  if (!cv.analysis) return <>{<Welcome />}{enginesPage}<Toasts /></>;

  const render = (id: WId): JSX.Element => (id === 'chat' ? <ChatWidget /> : id === 'viz' ? <VizWidget /> : id === 'files' ? <FilesWidget /> : <GitWidget />);

  return (
    <div className="app">
      <header className="top">
        <div className="brand" title="Codeville">
          <i aria-hidden="true" />
          <span>Codeville</span>
        </div>
        <div className="menuwrap">
          <button className="btn proj" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)} title={`${cv.analysis.title || cv.analysis.name}: ${cv.analysis.kind}. Open another project`}>
            <Ico name="folder" size={15} />
            <span>{cv.analysis.name}</span>
            <Ico name="down" size={13} />
          </button>
          {menu && (
            <div className="menu pmenu" role="menu">
              <div className="mh">Project</div>
              <button role="menuitem" onClick={() => { setMenu(false); void cv.chooseFolder(); }}>
                <span>Open a folder…</span>
              </button>
              <button role="menuitem" onClick={() => { setMenu(false); setNewp(true); }}>
                <span>New or copy a project…</span>
              </button>
              {cv.recent.filter((r) => r !== cv.root).map((r) => (
                <button key={r} role="menuitem" onClick={() => { setMenu(false); void cv.openProject(r); }} title={r}>
                  <span>{r.split(/[\\/]/).pop()}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <HudBar />
        <span className="sp" />
        <div className="lamps" role="group" aria-label="Connections">
          <button
            className={`lampbtn ${link.state === 'active' ? 'go' : link.state === 'installed' ? 'warn' : 'off'}`}
            onClick={() => setExt(true)}
            title={link.state === 'active' ? 'Claude Code is connected' : link.state === 'installed' ? 'Claude Code: waiting for a session' : 'Connect Claude Code'}
            aria-label={link.state === 'active' ? 'Claude Code is connected' : link.state === 'installed' ? 'Claude Code: waiting for a session' : 'Connect Claude Code'}
          >
            <Ico name="plug" size={15} />
            <i aria-hidden="true" />
          </button>
          <button
            className={`lampbtn ${cv.connected ? 'go' : 'bad'}`}
            onClick={() => setHub('server')}
            title={cv.connected ? 'Codeville Server is answering' : 'Reconnecting to Codeville Server'}
            aria-label={cv.connected ? 'Codeville Server is answering' : 'Reconnecting to Codeville Server'}
          >
            <Ico name="server" size={15} />
            <i aria-hidden="true" />
          </button>
        </div>
        <div className="tbar" role="toolbar" aria-label="Tools">
          <button className="btn ib" aria-pressed={cv.terminalOpen} onClick={() => cv.setTerminalOpen(!cv.terminalOpen)} title="Terminal (Ctrl+`)" aria-label="Terminal">
            <Ico name="terminal" />
          </button>
          <button className="btn ib" aria-pressed={cv.editorOpen} onClick={() => cv.setEditorOpen(!cv.editorOpen)} title="Editor" aria-label="Editor">
            <Ico name="editor" />
          </button>
          <button className="btn ib" aria-pressed={team} onClick={() => { setHub(null); setSkills(false); setTeam(!team); }} title="Team" aria-label="Team">
            <Ico name="team" />
          </button>
          <button className="btn ib" aria-pressed={skills} onClick={() => { setHub(null); setTeam(false); setSkills(!skills); }} title="Skills: how to work in this project" aria-label="Skills">
            <Ico name="bolt" />
          </button>
          <button className="btn ib" aria-pressed={ext} onClick={() => setExt(!ext)} title="Extensions" aria-label="Extensions">
            <Ico name="extensions" />
          </button>
          <button className="btn ib" aria-pressed={adjust} onClick={() => setAdjust(!adjust)} title="Adjust layout" aria-label="Adjust layout">
            <Ico name="layout" />
          </button>
          <button className="btn ib" aria-expanded={custom} onClick={() => setCustom(!custom)} title="Customize" aria-label="Customize">
            <Ico name="sliders" />
          </button>
        </div>
        <button className="big ib hubbtn" aria-pressed={!!hub} onClick={() => { setTeam(false); setSkills(false); setHub(hub ? null : 'accounts'); }} title="AI Hub: accounts, keys, local models and the server">
          <Ico name="sparkle" size={16} />
          <span>AI</span>
        </button>
        {custom && <CustomizePanel presets={presets} withViz={withViz} layout={layout} setLayout={setLayout} onClose={() => setCustom(false)} />}
      </header>

      {enginesPage}
      {cv.error && (
        <div className="notice bad" role="alert">
          <b>Broke</b> {cv.error}
        </div>
      )}
      {adjust && (
        <div className="adjbar">
          <b>Adjust layout</b>
          <span>Drag a widget to move it. Drag the bright bars to resize. Double-click a bar to reset it.</span>
          <span className="sp" />
          {Object.entries(presets).map(([k, p]) => (
            <button key={k} className="btn sm" onClick={() => setLayout(() => structuredClone(p.layout))}>
              {p.name}
            </button>
          ))}
          <button className="big" onClick={() => setAdjust(false)}>
            Done
          </button>
        </div>
      )}

      <Workspace layout={layout} setLayout={setLayout} adjust={adjust} withViz={withViz} render={render} />
      <TerminalPopup />
      <EditorPopup />
      {ext && <ExtensionsPopup onClose={() => setExt(false)} />}
      {newp && <NewProjectPopup onClose={() => setNewp(false)} />}
      <Toasts />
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
          {withViz && <MiniTown />}
          <div className="brand xl">
            <i aria-hidden="true" />
            <span>Codeville</span>
          </div>
          <h1>{withViz ? 'See what your coding agent builds' : 'Your AI, your keys, one coding agent'}</h1>
        </header>

        <div className="wsteps">
          <section className={`wstep ${step1 ? 'done' : ''}`} aria-label="Step 1: check this computer">
            <div className="wsh">
              <span className="wico"><Ico name="cpu" size={26} /></span>
              <h2>Check</h2>
              <span className={`stepno ${step1 ? 'done' : ''}`}>{step1 ? <Ico name="check" size={14} /> : '1'}</span>
            </div>
            {!cv.connected && <p className="cs">Starting the server…</p>}
            {checks && (
              <ul className="checks">
                {checks.map((c) => (
                  <li key={c.id} className={c.ok ? 'ok' : c.required ? 'bad' : 'warn'} title={c.ok ? c.version : `${c.about} ${c.next}`}>
                    <b aria-hidden="true">{c.ok ? <Ico name="check" size={13} /> : c.required ? <Ico name="close" size={13} /> : '!'}</b>
                    <span>
                      {c.title}
                      {!c.ok && <em>{c.next}</em>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {checks && checks.some((c) => !c.ok) && (
              <button className="btn sm ib" onClick={runChecks}>
                <Ico name="refresh" size={13} /> Check again
              </button>
            )}
          </section>

          <section className={`wstep ${step2 ? 'done' : ''}`} aria-label="Step 2: connect an AI (optional)">
            <div className="wsh">
              <span className="wico"><Ico name="bot" size={26} /></span>
              <h2>Connect AI <span className="opt">optional</span></h2>
              <span className={`stepno ${step2 ? 'done' : ''}`}>{step2 ? <Ico name="check" size={14} /> : '2'}</span>
            </div>
            {keys.length > 0 && <p className="cs">Ready: {keys.map((k) => k.label).join(', ')}. The Chat can use it now.</p>}
            {link.claudeFound ? <ConnectAgent /> : keys.length === 0 && <p className="cs">Paste a key, or use an agent you already have.</p>}
            <div className="wais" role="group" aria-label="Other ways to add an AI">
              <button className="aichip" onClick={() => openHub('accounts')} title="Codex, Gemini, Copilot and other agents"><Ico name="bot" size={15} />Codex &amp; more</button>
              <button className="aichip" onClick={() => openHub('free')} title="Groq, Gemini, OpenRouter"><Ico name="gift" size={15} />Free key</button>
              <button className="aichip" onClick={() => openHub('paid')} title="Anthropic, OpenAI, DeepSeek, any OpenAI-compatible"><Ico name="coin" size={15} />Paid key</button>
              <button className="aichip" onClick={() => openHub('local')} title="Ollama, LM Studio, llama.cpp, vLLM"><Ico name="cpu" size={15} />Local</button>
            </div>
          </section>

          <section className="wstep go" aria-label="Step 3: open a project">
            <div className="wsh">
              <span className="wico"><Ico name="folder" size={26} /></span>
              <h2>Open a project</h2>
              <span className="stepno">3</span>
            </div>
            {cv.error && (
              <div className="cc err" role="alert">
                <b>Could not open that folder</b>
                <div>{cv.error}</div>
              </div>
            )}
            {b.pickFolder ? (
              <button className="big wgo" disabled={cv.busy} onClick={() => void cv.chooseFolder()}>
                <Ico name="folder" size={16} /> {cv.busy ? 'Reading the project…' : 'Open a folder'}
              </button>
            ) : (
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
            )}
            <AnalysisProgress />
            <button className="btn ib" onClick={() => setNewp(true)}>
              <Ico name="plus" size={14} /> New or copy
            </button>
            {cv.recent.length > 0 && (
              <div className="recent" role="group" aria-label="Recent projects">
                {cv.recent.map((r) => (
                  <button key={r} className="rchip" onClick={() => void cv.openProject(r)} title={r}>
                    <Ico name="home" size={13} />
                    {r.split(/[\\/]/).pop()}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
      {newp && <NewProjectPopup onClose={() => setNewp(false)} />}
    </div>
  );
}
