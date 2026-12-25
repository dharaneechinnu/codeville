import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, bridge, inEditor } from './api.js';
import { useAgentLink } from './agentlink.js';
import { Ico, type IconName } from './icons.js';
import { ConnectAgent, ExtensionsPopup, NewProjectPopup } from './popups.js';
import { AIHub, openHub, type HubTab } from './aihub.js';
import { useEngines } from './engines.js';
import { Toasts } from './hud.js';
import { ThemePick } from './theme.js';
import { TeamPage, teamModels } from './team.js';
import { MemoryPage, useMemory, useMemorySync } from './memory.js';
import { SkillsPage } from './skills.js';
import { AgentsPage } from './agents.js';
import { Bell, Notifier } from './notices.js';
import { CvProvider, useCv } from './state.js';
import { AnalysisProgress } from './viz.js';
import { ChatWidget } from './widgets.js';
import { askAI, keys, selection } from './editor.js';
import { openPalette, Palette, type Command } from './palette.js';
import { useMarks } from './panel.js';
import { Deck, editorDoes, FlashBar, QuestionBox, SettingsPanel, StatusBar } from './shell.js';
import { prefs, toChat, useWork, work, type View } from './work.js';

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
  const w = useWork();
  // The visualizer is a feature the admin switches on. Without it the window is a plain coding workspace.
  const withViz = cv.features.visualizer || cv.features.testVisualizer;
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

  const closePages = useCallback((): void => {
    setHub(null);
    setTeam(false);
    setSkills(false);
    setMemory(false);
    setAgents(false);
  }, []);

  useEffect(() => {
    window.addEventListener('cv:open-chat', closePages);
    return () => window.removeEventListener('cv:open-chat', closePages);
  }, [closePages]);

  // The open files belong to the project. In VS Code the editor itself has them.
  const root = cv.analysis?.root ?? '';
  const desk = !inEditor() && !!root;
  useLayoutEffect(() => { if (desk) work.project(root, withViz); }, [desk, root]); // eslint-disable-line react-hooks/exhaustive-deps
  const hadViz = useRef(false);
  useEffect(() => {
    if (!desk) return;
    if (withViz && !hadViz.current && !work.get().tabs.length) work.showViz();
    if (!withViz && work.get().tabs.some((t) => t.id === 'viz')) void work.close(['viz']);
    hadViz.current = withViz;
  }, [desk, withViz, root]);
  useMarks();

  // Open files follow the disk: agents, commands, git and other programs change them.
  const seen = useRef('');
  useEffect(() => {
    const at = cv.events.findIndex((e) => e.id === seen.current);
    const fresh = cv.events.slice(at + 1);
    seen.current = cv.events[cv.events.length - 1]?.id ?? '';
    if (!desk || !fresh.length) return undefined;
    const files = fresh.flatMap((e) => (e.type === 'file.change' ? [e.path] : []));
    const all = fresh.some((e) => e.type === 'checkpoint.back' || e.type === 'turn.end' || e.type === 'run.end' || e.type === 'agent.run');
    window.setTimeout(() => (all ? work.syncAll() : files.forEach((f) => void work.sync(f))), 150);
    return undefined;
  }, [cv.events, desk]);
  useEffect(() => {
    if (!desk) return undefined;
    const now = (): void => work.syncAll();
    const t = window.setInterval(() => { const f = work.file(); if (f && !document.hidden) void work.sync(f); }, 4000);
    window.addEventListener('focus', now);
    return () => { window.clearInterval(t); window.removeEventListener('focus', now); };
  }, [desk]);

  // A file or a search that opens comes in front of a page such as Team.
  const opened = `${w.reveal?.n ?? 0}|${w.find.n}`;
  const wasOpened = useRef(opened);
  useEffect(() => {
    if (wasOpened.current !== opened) closePages();
    wasOpened.current = opened;
  }, [opened, closePages]);

  const commands = useMemo((): Command[] => {
    const view = (v: View) => (): void => { closePages(); work.put({ view: v, side: true }); };
    const say = (name: string) => (): void => void window.dispatchEvent(new Event(name));
    return [
      { id: 'ask', name: 'Edit this file with AI', icon: 'sparkle', keys: keys('Ctrl+K'), run: askAI },
      { id: 'chat', name: 'Add the selection to the Chat', icon: 'chat', keys: keys('Ctrl+L'), run: () => toChat(selection()) },
      { id: 'save', name: 'Save', icon: 'check', keys: keys('Ctrl+S'), run: () => { const f = work.file(); if (f) void work.save(f); } },
      { id: 'saveall', name: 'Save all files', icon: 'check', keys: keys('Ctrl+Shift+S'), run: () => void work.saveAll() },
      { id: 'new', name: 'New file', icon: 'newFile', keys: keys('Ctrl+N'), run: () => { view('explorer')(); window.setTimeout(() => window.dispatchEvent(new CustomEvent('cv:new', { detail: 'file' })), 0); } },
      { id: 'newf', name: 'New folder', icon: 'newFolder', run: () => { view('explorer')(); window.setTimeout(() => window.dispatchEvent(new CustomEvent('cv:new', { detail: 'folder' })), 0); } },
      { id: 'line', name: 'Go to a line', icon: 'right', keys: keys('Ctrl+G'), run: () => openPalette('line') },
      { id: 'symbol', name: 'Go to a symbol in this file', icon: 'right', keys: keys('Ctrl+Shift+O'), run: editorDoes('editor.action.quickOutline') },
      { id: 'format', name: 'Tidy up this file', icon: 'sliders', keys: keys('Shift+Alt+F'), run: editorDoes('editor.action.formatDocument') },
      { id: 'comment', name: 'Comment lines in or out', icon: 'sliders', keys: keys('Ctrl+/'), run: editorDoes('editor.action.commentLine') },
      { id: 'diff', name: 'Show the changes in this file', icon: 'diff', run: () => { const f = work.file(); if (f) work.openDiff(f, false, false); } },
      { id: 'explorer', name: 'Show the Explorer', icon: 'files', keys: keys('Ctrl+Shift+E'), run: view('explorer') },
      { id: 'find', name: 'Find in all files', icon: 'search', keys: keys('Ctrl+Shift+F'), run: () => work.search('') },
      { id: 'scm', name: 'Show Source control', icon: 'branch', keys: keys('Ctrl+Shift+G'), run: view('scm') },
      { id: 'branch', name: 'Switch or make a branch', icon: 'branch', run: () => window.setTimeout(() => openPalette('branch'), 0) },
      { id: 'term', name: 'Show or hide the terminal', icon: 'terminal', keys: keys('Ctrl+`'), run: () => work.put({ panel: work.get().panel === 'terminal' ? null : 'terminal' }) },
      { id: 'problems', name: 'Show problems', icon: 'warn', keys: keys('Ctrl+Shift+M'), run: () => work.put({ panel: 'problems' }) },
      { id: 'tests', name: 'Run tests and builds', icon: 'flask', run: () => work.put({ panel: 'runs' }) },
      { id: 'side', name: 'Show or hide the side bar', icon: 'sideLeft', keys: keys('Ctrl+B'), run: () => work.put({ side: !work.get().side }) },
      { id: 'panel', name: 'Show or hide the panel', icon: 'sideBottom', keys: keys('Ctrl+J'), run: () => work.put({ panel: work.get().panel ? null : 'terminal' }) },
      { id: 'agents', name: 'Open Agents', icon: 'bot', run: say('cv:open-agents') },
      { id: 'team', name: 'Open Team', icon: 'team', run: say('cv:open-team') },
      { id: 'skills', name: 'Open Skills', icon: 'bolt', run: say('cv:open-skills') },
      { id: 'memory', name: 'Open Memory', icon: 'memory', run: say('cv:open-memory') },
      { id: 'hub', name: 'Open AI Hub: keys, accounts and models', icon: 'sparkle', run: () => openHub('accounts') },
      { id: 'settings', name: 'Settings', icon: 'gear', keys: keys('Ctrl+,'), run: () => setCustom(true) },
      { id: 'suggest', name: 'Switch AI suggestions on or off', icon: 'sparkle', run: () => prefs.set({ suggest: !prefs.get().suggest }) },
      { id: 'wrap', name: 'Wrap long lines, or not', icon: 'sliders', run: () => prefs.set({ wrap: !prefs.get().wrap }) },
      { id: 'closeall', name: 'Close all tabs', icon: 'close', run: () => void work.close(work.get().tabs.map((t) => t.id)) },
      { id: 'open', name: 'Open another project', icon: 'folder', run: () => (bridge().pickFolder ? void cv.chooseFolder() : setMenu(true)) },
      { id: 'newp', name: 'New or copy a project', icon: 'plus', run: () => setNewp(true) },
    ];
  }, [closePages, cv.chooseFolder]);

  useEffect(() => {
    const does = (id: string): void => commands.find((c) => c.id === id)?.run();
    const onKey = (e: KeyboardEvent): void => {
      if (!desk || document.querySelector('dialog[open]')) return;
      const k = e.key.toLowerCase();
      const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
      // A shell needs its own Ctrl keys, so in the terminal only the ones it does not use are taken.
      const shell = !e.metaKey && !e.shiftKey && !!(e.target as Element | null)?.closest?.('.xt') && !['`', 'p', 'j', 'tab'].includes(k);
      let go: (() => void) | undefined;
      if (e.key === 'F1') go = () => openPalette('commands');
      else if (mod && !shell && e.shiftKey) go = ({ p: () => openPalette('commands'), s: () => does('saveall'), e: () => does('explorer'), g: () => does('scm'), m: () => does('problems'), f: () => work.search(selection()?.text.split('\n')[0] ?? ''), tab: () => work.step(-1) } as Record<string, () => void>)[k];
      else if (mod && !shell) go = ({ p: () => openPalette(), s: () => does('save'), w: () => work.closeActive(), k: askAI, l: () => does('chat'), b: () => does('side'), j: () => does('panel'), g: () => does('line'), n: () => does('new'), '`': () => does('term'), ',': () => does('settings'), tab: () => work.step(1) } as Record<string, () => void>)[k];
      if (!go) return;
      e.preventDefault();
      e.stopPropagation();
      go();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [commands, desk]);
  // Not in the first phase, so a menu or a box that is open closes first.
  useEffect(() => {
    const onEsc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      setMenu(false);
      setCustom(false);
      closePages();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [closePages]);
  // Hooks must run on every render, so this one stays above the early return below.
  const link = useAgentLink();
  useMemorySync();

  const toolbox = cv.activity?.running ?? [];
  const needs = toolbox.some((r) => r.state === 'waiting');
  const pageOpen = !!hub || team || skills || memory || agents;
  const asked = useMemory()?.memories.filter((m) => !m.kept).length ?? 0;
  const changes = cv.git?.files.length ?? 0;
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

  const claude = link.state === 'active' ? 'Claude Code is connected' : link.state === 'installed' ? 'Claude Code: waiting for a session' : 'Connect Claude Code';

  return (
    <div className="app desk">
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
        <button className="cmdbox" onClick={() => openPalette()} title={`Find a file or run a command (${keys('Ctrl+P')})`}>
          <Ico name="search" size={14} /><span>Find a file or a command</span><kbd>{keys('Ctrl+P')}</kbd>
        </button>
        <div className="paneb" role="group" aria-label="Panes">
          <button className="ico" aria-pressed={w.side} title={`Side bar (${keys('Ctrl+B')})`} aria-label="Side bar" onClick={() => work.put({ side: !w.side })}><Ico name="sideLeft" /></button>
          <button className="ico" aria-pressed={w.panel !== null} title={`Panel (${keys('Ctrl+J')})`} aria-label="Panel" onClick={() => work.put({ panel: w.panel ? null : 'terminal' })}><Ico name="sideBottom" /></button>
          <button className="ico" aria-pressed={w.chat || !w.tabs.length} disabled={!w.tabs.length} title={w.tabs.length ? 'Chat' : 'The Chat has the middle while no file is open'} aria-label="Chat" onClick={() => work.put({ chat: !w.chat })}><Ico name="sideRight" /></button>
        </div>
        <Bell />
        <button className="btn hubbtn" aria-pressed={!!hub} onClick={() => { const open = !!hub; closePages(); setHub(open ? null : 'accounts'); }} title="AI Hub: accounts, keys, local models and the server">
          <Ico name="sparkle" size={15} />
          <span>AI Hub</span>
        </button>
      </header>

      <div className="shell">
        <nav className="rail" aria-label="Tools">
          {VIEWS.map(([id, icon, name, k]) => (
            <RailBtn key={id} icon={icon} name={name} tip={`${name} (${keys(k)})`} on={!pageOpen && w.side && w.view === id} onClick={() => { const shown = !pageOpen && w.side && w.view === id; closePages(); work.put(shown ? { side: false } : { view: id, side: true }); }}>
              {id === 'scm' && changes > 0 && <b className="calm">{changes > 99 ? '99+' : changes}</b>}
            </RailBtn>
          ))}
          {withViz && <RailBtn icon="feature" name="Visualizer" on={!pageOpen && w.active === 'viz'} onClick={() => { closePages(); work.showViz(); }} />}
          <hr />
          <RailBtn icon="bot" name="Agents" tip={needs ? 'Agents: one needs you' : 'Agents at work'} on={agents} onClick={toggle(agents, setAgents)}>
            {toolbox.length > 0 && <b className={needs ? 'needs' : ''}>{needs ? '!' : toolbox.length}</b>}
          </RailBtn>
          <RailBtn icon="team" name="Team" on={team} onClick={toggle(team, setTeam)} />
          <RailBtn icon="bolt" name="Skills" tip="Skills: how to work in this project" on={skills} onClick={toggle(skills, setSkills)} />
          <RailBtn icon="memory" name="Memory" tip={asked ? `Memory: ${asked} suggested` : 'Memory: what every agent is told'} on={memory} onClick={toggle(memory, setMemory)}>
            {asked > 0 && <b>{asked}</b>}
          </RailBtn>
          <span className="sp" />
          <RailBtn icon="extensions" name="Extensions" on={ext} onClick={() => setExt(!ext)} />
          <button data-settings aria-pressed={custom} title={`Settings (${keys('Ctrl+,')})`} aria-label="Settings" onClick={() => setCustom(!custom)}><Ico name="gear" size={19} /></button>
        </nav>
        <main className="work">
          {cv.error && (
            <div className="notice bad" role="alert">
              <b>That did not work.</b> {cv.error}
            </div>
          )}
          <Deck />
          {pages}
          {custom && <SettingsPanel onClose={() => setCustom(false)} />}
        </main>
      </div>

      <StatusBar claude={claude} claudeTone={link.state === 'active' ? 'go' : link.state === 'installed' ? 'warn' : ''} onClaude={() => setExt(true)} onServer={() => { closePages(); setHub('server'); }} />
      <Palette commands={commands} />
      <QuestionBox />
      <FlashBar />
      {ext && <ExtensionsPopup onClose={() => setExt(false)} />}
      {newp && <NewProjectPopup onClose={() => setNewp(false)} />}
      <Toasts />
    </div>
  );
}

const VIEWS: [View, IconName, string, string][] = [['explorer', 'files', 'Explorer', 'Ctrl+Shift+E'], ['search', 'search', 'Search', 'Ctrl+Shift+F'], ['scm', 'branch', 'Source control', 'Ctrl+Shift+G']];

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
