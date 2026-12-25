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
import { askAI, findUsages, selection } from './editor.js';
import { useKits, useKitSync } from './handoff.js';
import { HowPage } from './how.js';
import { commandFor, useKeyOf, withKey } from './keymap.js';
import { way } from './mode.js';
import { PhonesPage } from './phones.js';
import { RunBar, useTargets } from './runbar.js';
import { ModePick, openSettings, Paused, SettingsPage, type Section } from './settings.js';
import { VibeDeck } from './vibe.js';
import { openPalette, Palette, type Command } from './palette.js';
import { useMarks } from './panel.js';
import { Deck, editorDoes, FlashBar, QuestionBox, StatusBar } from './shell.js';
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
  const vibe = cv.mode === 'vibe' && !inEditor();
  const [menu, setMenu] = useState(false);
  const [more, setMore] = useState(false);
  const [ext, setExt] = useState(false);
  const [newp, setNewp] = useState(false);
  // One page covers the whole window, on top of the project or the welcome screen.
  const [page, setPage] = useState<PageId | null>(null);
  const [hub, setHub] = useState<HubTab>('accounts');
  const [part, setPart] = useState<{ kind: 'feature' | 'folder'; id: string } | null>(null);
  const [section, setSection] = useState<Section>('mode');
  const closePages = useCallback((): void => setPage(null), []);
  const isVibe = useRef(vibe);
  isVibe.current = vibe;
  useEffect(() => {
    const go = (id: PageId, f?: (detail: unknown) => void) => (e: Event): void => { f?.((e as CustomEvent).detail); setPage(id); };
    const engines = go('hub', () => setHub('accounts'));
    const on: [string, (e: Event) => void][] = [
      ['cv:open-engines', engines], ['cv:open-ai-setup', engines],
      ['cv:open-hub', go('hub', (d) => setHub((d as HubTab) ?? 'accounts'))],
      ['cv:open-agents', go('agents')], ['cv:open-team', go('team')], ['cv:open-skills', go('skills')], ['cv:open-memory', go('memory')],
      ['cv:open-settings', go('settings', (d) => setSection((d as typeof section) ?? 'mode'))],
      // The simple window has these two next to the Chat, so there they are no page of their own.
      ['cv:open-phones', (e) => { if (isVibe.current) { setPage(null); window.dispatchEvent(new Event('cv:vibe-phone')); } else go('phones')(e); }],
      ['cv:open-how', (e) => { setPart(((e as CustomEvent).detail as typeof part) ?? null); setPage(isVibe.current ? null : 'how'); }],
      ['cv:open-chat', closePages],
    ];
    on.forEach(([n, f]) => window.addEventListener(n, f));
    return () => on.forEach(([n, f]) => window.removeEventListener(n, f));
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

  const key = useKeyOf();
  const { may: allowed } = cv;
  const commands = useMemo((): Command[] => {
    const view = (v: View) => (): void => { closePages(); work.put({ view: v, side: true }); };
    const tell = (name: string) => (): void => void window.dispatchEvent(new Event(name));
    const ed = editorDoes;
    const all: (Command & { part?: string })[] = [
      { id: 'run', name: 'Run the project', icon: 'play', part: 'terminal', run: tell('cv:run') },
      { id: 'stop', name: 'Stop the project', icon: 'stop', part: 'terminal', run: tell('cv:stop') },
      { id: 'ask', name: 'Edit this file with AI', icon: 'sparkle', part: 'suggestions', run: askAI },
      { id: 'chat', name: 'Add the selection to the Chat', icon: 'chat', run: () => toChat(selection()) },
      { id: 'files', name: 'Find a file', icon: 'file', run: () => window.setTimeout(() => openPalette(), 0) },
      { id: 'symbols', name: 'Find a class or function in the project', icon: 'search', part: 'developerMode', run: () => window.setTimeout(() => openPalette('symbols'), 0) },
      { id: 'recent', name: 'Go to an open file', icon: 'files', run: () => window.setTimeout(() => openPalette('recent'), 0) },
      { id: 'save', name: 'Save', icon: 'check', run: () => { const f = work.file(); if (f) void work.save(f); } },
      { id: 'saveall', name: 'Save all files', icon: 'check', run: () => void work.saveAll() },
      { id: 'new', name: 'New file', icon: 'newFile', run: () => { view('explorer')(); window.setTimeout(() => window.dispatchEvent(new CustomEvent('cv:new', { detail: 'file' })), 0); } },
      { id: 'newf', name: 'New folder', icon: 'newFolder', run: () => { view('explorer')(); window.setTimeout(() => window.dispatchEvent(new CustomEvent('cv:new', { detail: 'folder' })), 0); } },
      { id: 'line', name: 'Go to a line', icon: 'right', run: () => window.setTimeout(() => openPalette('line'), 0) },
      { id: 'symbol', name: 'Go to a symbol in this file', icon: 'right', run: ed('editor.action.quickOutline') },
      { id: 'def', name: 'Go to where it is defined', icon: 'right', part: 'developerMode', run: ed('editor.action.revealDefinition') },
      { id: 'usages', name: 'Find where it is used', icon: 'search', part: 'developerMode', run: findUsages },
      { id: 'rename', name: 'Rename in this file', icon: 'sliders', run: ed('editor.action.rename') },
      { id: 'format', name: 'Tidy up this file', icon: 'sliders', run: ed('editor.action.formatDocument') },
      { id: 'comment', name: 'Comment lines in or out', icon: 'sliders', run: ed('editor.action.commentLine') },
      { id: 'dup', name: 'Repeat the line', icon: 'copy', run: ed('editor.action.copyLinesDownAction') },
      { id: 'delline', name: 'Delete the line', icon: 'trash', run: ed('editor.action.deleteLines') },
      { id: 'lineup', name: 'Move the line up', icon: 'up', run: ed('editor.action.moveLinesUpAction') },
      { id: 'linedown', name: 'Move the line down', icon: 'down', run: ed('editor.action.moveLinesDownAction') },
      { id: 'grow', name: 'Select more', icon: 'plus', run: ed('editor.action.smartSelect.expand') },
      { id: 'shrink', name: 'Select less', icon: 'minus', run: ed('editor.action.smartSelect.shrink') },
      { id: 'fix', name: 'Quick fix', icon: 'build', run: ed('editor.action.quickFix') },
      { id: 'nextbad', name: 'Go to the next problem', icon: 'warn', run: ed('editor.action.marker.next') },
      { id: 'replace', name: 'Replace in this file', icon: 'sliders', run: ed('editor.action.startFindReplaceAction') },
      { id: 'diff', name: 'Show the changes in this file', icon: 'diff', part: 'sourceControl', run: () => { const f = work.file(); if (f) work.openDiff(f, false, false); } },
      { id: 'explorer', name: 'Show the Explorer', icon: 'files', run: view('explorer') },
      { id: 'find', name: 'Find in all files', icon: 'search', run: () => work.search(selection()?.text.split('\n')[0] ?? '') },
      { id: 'scm', name: 'Show Source control', icon: 'branch', part: 'sourceControl', run: view('scm') },
      { id: 'branch', name: 'Switch or make a branch', icon: 'branch', part: 'sourceControl', run: () => window.setTimeout(() => openPalette('branch'), 0) },
      { id: 'term', name: 'Show or hide the terminal', icon: 'terminal', part: 'terminal', run: () => work.put({ panel: work.get().panel === 'terminal' ? null : 'terminal' }) },
      { id: 'problems', name: 'Show problems', icon: 'warn', run: () => work.put({ panel: 'problems' }) },
      { id: 'tests', name: 'Run tests and builds', icon: 'flask', part: 'terminal', run: () => work.put({ panel: 'runs' }) },
      { id: 'side', name: 'Show or hide the side bar', icon: 'sideLeft', run: () => work.put({ side: !work.get().side }) },
      { id: 'panel', name: 'Show or hide the panel', icon: 'sideBottom', run: () => work.put({ panel: work.get().panel ? null : 'terminal' }) },
      { id: 'how', name: 'How it works: by feature and by folder', icon: 'layout', part: 'howItWorks', run: tell('cv:open-how') },
      { id: 'phones', name: 'Open Phones: Android and iPhone', icon: 'phone', part: 'phones', run: tell('cv:open-phones') },
      { id: 'agents', name: 'Open Agents', icon: 'bot', run: tell('cv:open-agents') },
      { id: 'team', name: 'Open Team', icon: 'team', part: 'team', run: tell('cv:open-team') },
      { id: 'skills', name: 'Open Skills', icon: 'bolt', part: 'skills', run: tell('cv:open-skills') },
      { id: 'memory', name: 'Open Memory', icon: 'memory', part: 'memory', run: tell('cv:open-memory') },
      { id: 'hub', name: 'Open AI Hub: keys, accounts and models', icon: 'sparkle', run: () => openHub('accounts') },
      { id: 'settings', name: 'Settings', icon: 'gear', run: () => openSettings('mode') },
      { id: 'mode', name: vibe ? 'Change to Developer mode' : 'Change to Vibe coder mode', icon: 'layout', part: vibe ? 'developerMode' : 'vibeMode', run: () => way.mode(vibe ? 'developer' : 'vibe') },
      { id: 'suggest', name: 'Switch AI suggestions on or off', icon: 'sparkle', part: 'suggestions', run: () => prefs.set({ suggest: !prefs.get().suggest }) },
      { id: 'wrap', name: 'Wrap long lines, or not', icon: 'sliders', run: () => prefs.set({ wrap: !prefs.get().wrap }) },
      { id: 'close', name: 'Close the tab', icon: 'close', run: () => work.closeActive() },
      { id: 'closeall', name: 'Close all tabs', icon: 'close', run: () => void work.close(work.get().tabs.map((t) => t.id)) },
      { id: 'open', name: 'Open another project', icon: 'folder', run: () => (bridge().pickFolder ? void cv.chooseFolder() : setMenu(true)) },
      { id: 'newp', name: 'New or copy a project', icon: 'plus', run: () => setNewp(true) },
    ];
    return all.filter((c) => (!c.part || allowed(c.part)) && !(vibe && NOT_VIBE.has(c.id))).map(({ part: _, ...c }) => ({ ...c, keys: key(c.id) || undefined }));
  }, [closePages, cv.chooseFolder, vibe, allowed, key]);

  useEffect(() => {
    const extra: Record<string, () => void> = { palette: () => openPalette('commands'), next: () => work.step(1), prev: () => work.step(-1) };
    let shift = 0;
    const onKey = (e: KeyboardEvent): void => {
      if (!desk || document.querySelector('dialog[open]')) return;
      // Shift twice finds anything, for hands that know IntelliJ.
      if (e.key !== 'Shift') shift = 0;
      const id = e.key === 'F1' ? 'palette' : commandFor(e);
      const go = id && (extra[id] ?? commands.find((c) => c.id === id)?.run);
      if (!go) return;
      e.preventDefault();
      e.stopPropagation();
      go();
    };
    const onUp = (e: KeyboardEvent): void => {
      if (e.key !== 'Shift' || way.get().keymap !== 'intellij' || !desk) return;
      if (e.timeStamp - shift < 350) { shift = 0; openPalette(); } else shift = e.timeStamp;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onUp, true);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onUp, true); };
  }, [commands, desk]);
  // Not in the first phase, so a menu or a box that is open closes first.
  useEffect(() => {
    const onEsc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      setMenu(false);
      setMore(false);
      closePages();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [closePages]);
  // Hooks must run on every render, so this one stays above the early return below.
  const link = useAgentLink();
  useMemorySync();

  useKitSync();
  useTargets();

  const working = cv.activity?.running ?? [];
  const needs = working.some((r) => r.state === 'waiting');
  const asked = useMemory()?.memories.filter((m) => !m.kept).length ?? 0;
  const drafts = useKits()?.kits.filter((k) => k.skill && !k.skill.kept).length ?? 0;
  const changes = cv.git?.files.length ?? 0;
  if (cv.me && !cv.me.open) return <><Paused /><FlashBar /></>;
  const { may } = cv;
  /** Opens one page, or goes back to the work when it is the open one. */
  const toggle = (id: PageId): void => { if (id === 'hub') setHub('accounts'); if (id === 'how') setPart(null); setPage(page === id ? null : id); };
  const pages = (
    <>
      {teamModels}
      {page === 'hub' && <AIHub tab={hub} setTab={setHub} onBack={closePages} />}
      {page === 'team' && may('team') && <TeamPage onBack={closePages} />}
      {page === 'skills' && cv.root && may('skills') && <SkillsPage onBack={closePages} />}
      {page === 'memory' && cv.root && may('memory') && <MemoryPage onBack={closePages} />}
      {page === 'agents' && <AgentsPage onBack={closePages} />}
      {page === 'how' && cv.root && may('howItWorks') && <HowPage start={part} onBack={closePages} />}
      {page === 'phones' && cv.root && may('phones') && <PhonesPage onBack={closePages} />}
      {page === 'settings' && <SettingsPage start={section} onBack={closePages} />}
    </>
  );
  const left = asked + drafts;
  // The parts with a page of their own: a place in the rail, or in the menu of the simple window.
  const places: { id: PageId; icon: IconName; name: string; tip: string; badge?: ReactNode; on: boolean }[] = [
    { id: 'how', icon: 'layout', name: 'How it works', tip: 'How it works: by feature and by folder', on: may('howItWorks') && !vibe },
    { id: 'phones', icon: 'phone', name: 'Phones', tip: 'Phones: your app on Android and iPhone', on: may('phones') && !vibe && !inEditor() },
    { id: 'agents', icon: 'bot', name: 'Agents', tip: needs ? 'Agents: one needs you' : 'Agents at work', badge: working.length > 0 && <b className={needs ? 'needs' : ''}>{needs ? '!' : working.length}</b>, on: true },
    { id: 'team', icon: 'team', name: 'Team', tip: 'Team', on: may('team') },
    { id: 'skills', icon: 'bolt', name: 'Skills', tip: 'Skills: how to work in this project', on: may('skills') },
    { id: 'memory', icon: 'memory', name: 'Memory', tip: left ? `Memory: ${left} suggested` : 'Memory: what every agent is told', badge: left > 0 && <b>{left}</b>, on: may('memory') },
  ];
  const railPlaces = places.filter((x) => x.on).map((x) => <RailBtn key={x.id} icon={x.icon} name={x.name} tip={x.tip} on={page === x.id} onClick={() => toggle(x.id)}>{x.badge}</RailBtn>);
  if (inEditor()) {
    return (
      <div className="app editor">
        <nav className="rail" aria-label="Codeville">
          <RailBtn icon="chat" name="Chat" on={!page} onClick={closePages} />
          {railPlaces}
          <span className="sp" />
          <RailBtn icon="sparkle" name="AI Hub" tip="AI Hub: accounts, keys and local models" on={page === 'hub'} onClick={() => toggle('hub')} />
          <RailBtn icon="gear" name="Settings" on={page === 'settings'} onClick={() => { setSection('end'); toggle('settings'); }} />
        </nav>
        <main className="work">
          {!cv.connected && cv.analysis && <div className="notice" role="status">Reconnecting to Codeville Server…</div>}
          {cv.analysis ? <ChatWidget /> : <EditorStart />}
          {pages}
        </main>
        <FlashBar />
        <Toasts />
      </div>
    );
  }
  if (!cv.analysis) return <>{<Welcome />}{pages}<FlashBar /><Toasts /></>;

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
        {vibe ? <span className="sp" /> : (
          <>
            <button className="cmdbox" onClick={() => openPalette()} title={withKey('Find a file or run a command', 'files')}>
              <Ico name="search" size={14} /><span>Find a file or a command</span><kbd>{key('files')}</kbd>
            </button>
            <span className="sp" />
            {may('terminal') && <RunBar />}
            <div className="paneb" role="group" aria-label="Panes">
              <button className="ico" aria-pressed={w.side} title={withKey('Side bar', 'side')} aria-label="Side bar" onClick={() => work.put({ side: !w.side })}><Ico name="sideLeft" /></button>
              <button className="ico" aria-pressed={w.panel !== null} title={withKey('Panel', 'panel')} aria-label="Panel" onClick={() => work.put({ panel: w.panel ? null : 'terminal' })}><Ico name="sideBottom" /></button>
              <button className="ico" aria-pressed={w.chat || !w.tabs.length} disabled={!w.tabs.length} title={w.tabs.length ? 'Chat' : 'The Chat has the middle while no file is open'} aria-label="Chat" onClick={() => work.put({ chat: !w.chat })}><Ico name="sideRight" /></button>
            </div>
          </>
        )}
        {vibe && (may('sourceControl') || may('checkpoints')) && <button className="btn ib" onClick={() => { closePages(); window.dispatchEvent(new Event('cv:vibe-versions')); }}><Ico name="check" size={14} /><span>Save my work</span></button>}
        <Bell />
        <button className="btn hubbtn" aria-pressed={page === 'hub'} onClick={() => toggle('hub')} title="AI Hub: accounts, keys, local models and the server">
          <Ico name="sparkle" size={15} />
          <span>AI Hub</span>
        </button>
        {vibe && (
          <>
            <div className="menuwrap">
              <button className="btn ib" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore(!more)}><span>More</span><Ico name="down" size={13} /></button>
              {more && <div className="menu moremenu" role="menu">{places.filter((x) => x.on).map((x) => <button key={x.id} role="menuitem" onClick={() => { setMore(false); setPage(x.id); }}><span className="ib"><Ico name={x.icon} size={15} /> {x.name}</span>{x.badge}</button>)}</div>}
            </div>
            <button className="ico" data-settings aria-pressed={page === 'settings'} title={withKey('Settings', 'settings')} aria-label="Settings" onClick={() => { setSection('mode'); toggle('settings'); }}><Ico name="gear" size={17} /></button>
          </>
        )}
      </header>

      <div className="shell">
        {!vibe && <nav className="rail" aria-label="Tools">
          {VIEWS.filter(([id]) => id !== 'scm' || may('sourceControl')).map(([id, icon, name, k]) => (
            <RailBtn key={id} icon={icon} name={name} tip={withKey(name, k)} on={!page && w.side && w.view === id} onClick={() => { const shown = !page && w.side && w.view === id; closePages(); work.put(shown ? { side: false } : { view: id, side: true }); }}>
              {id === 'scm' && changes > 0 && <b className="calm">{changes > 99 ? '99+' : changes}</b>}
            </RailBtn>
          ))}
          {withViz && <RailBtn icon="feature" name="Visualizer" on={!page && w.active === 'viz'} onClick={() => { closePages(); work.showViz(); }} />}
          <hr />
          {railPlaces}
          <span className="sp" />
          <RailBtn icon="extensions" name="Extensions" on={ext} onClick={() => setExt(!ext)} />
          <button data-settings aria-pressed={page === 'settings'} title={withKey('Settings', 'settings')} aria-label="Settings" onClick={() => { setSection('mode'); toggle('settings'); }}><Ico name="gear" size={19} /></button>
        </nav>}
        <main className="work">
          {cv.error && (
            <div className="notice bad" role="alert">
              <b>That did not work.</b> {cv.error}
            </div>
          )}
          {vibe && !cv.connected && <div className="notice" role="status">Reconnecting to Codeville Server…</div>}
          {vibe ? <VibeDeck how={part} /> : <Deck />}
          {pages}
        </main>
      </div>

      {!vibe && <StatusBar claude={claude} claudeTone={link.state === 'active' ? 'go' : link.state === 'installed' ? 'warn' : ''} onClaude={() => setExt(true)} onServer={() => { setHub('server'); setPage('hub'); }} />}
      <Palette commands={commands} />
      <QuestionBox />
      <FlashBar />
      {ext && <ExtensionsPopup onClose={() => setExt(false)} />}
      {newp && <NewProjectPopup onClose={() => setNewp(false)} />}
      <Toasts />
    </div>
  );
}

const VIEWS: [View, IconName, string, string][] = [['explorer', 'files', 'Explorer', 'explorer'], ['search', 'search', 'Search', 'find'], ['scm', 'branch', 'Source control', 'scm']];
type PageId = 'hub' | 'team' | 'skills' | 'memory' | 'agents' | 'how' | 'phones' | 'settings';
/** What the simple window leaves out: there is no place there where these would show. */
const NOT_VIBE = new Set(['find', 'usages', 'explorer', 'scm', 'branch', 'term', 'problems', 'tests', 'side', 'panel', 'new', 'newf']);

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

  const [both] = useState(!way.get().mode && cv.may('developerMode') && cv.may('vibeMode'));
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

        {both && (
          <section className="wstep" aria-label="How you work">
            <div className="wsh"><h2>How do you want to work?</h2></div>
            <ModePick first />
          </section>
        )}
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
