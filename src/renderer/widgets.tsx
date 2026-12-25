import { useEffect, useMemo, useRef, useState } from 'react';
import type { CvEvent } from '../shared/events.js';
import { useCv, type Note } from './state.js';
import { Ico, type IconName } from './icons.js';
import { useAgentLink } from './agentlink.js';
import { openHub } from './aihub.js';
import { openEngines, useEngines } from './engines.js';
import { TeamRunCard, TeamToggle, handleOf, useTeam } from './team.js';
import { api, inEditor } from './api.js';
import { openPalette } from './palette.js';
import { work } from './work.js';
import { Attached, ContextPicker, SuggestionCard, remember, type PastSession } from './memory.js';
import { GoBack } from './checkpoint.js';
import { GoOn, makeKit, useKits } from './handoff.js';
import { withKey, keyOf } from './keymap.js';
import { buildItems, TurnView, UsageRing, type ChatItem, type ChatTurn } from './chat.js';

const OPEN_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <path d="M9 2h5v5M14 2 7 9M12 9v4H3V4h4" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);

export function NoteCard({ note, onClose }: { note: Note; onClose?: () => void }): JSX.Element {
  return (
    <div className={`cc ${note.kind}`} role={note.kind === 'err' ? 'alert' : 'status'}>
      <b>{note.title}</b>
      {note.broke && (
        <div>
          <i>Broke</i>
          {note.broke}
        </div>
      )}
      {note.next && (
        <div>
          <i>Next</i>
          {note.next}
        </div>
      )}
      <div className="mbtn">
        {note.action && <button onClick={note.action.run}>{note.action.label}</button>}
        {onClose && <button onClick={onClose}>Close</button>}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------------------------------------- Chat */

const MODELS: { label: string; value: string }[] = [
  { label: 'Default', value: '' },
  { label: 'Opus', value: 'opus' },
  { label: 'Sonnet', value: 'sonnet' },
  { label: 'Haiku', value: 'haiku' },
];

interface Session {
  id: string;
  cwd: string;
  start: number;
  last: number;
  first: string;
}

const norm = (p: string): string => p.split('\\').join('/').replace(/\/+$/, '').toLowerCase();

/** The Claude Code sessions that worked in this project, newest first. */
function sessionsOf(events: CvEvent[], root: string): Session[] {
  const m = new Map<string, Session>();
  for (const e of events) {
    if (!e.sessionId) continue;
    let s = m.get(e.sessionId);
    if (!s) {
      s = { id: e.sessionId, cwd: '', start: e.ts, last: e.ts, first: '' };
      m.set(e.sessionId, s);
    }
    s.last = Math.max(s.last, e.ts);
    s.start = Math.min(s.start, e.ts);
    if (e.type === 'session.start') s.cwd = e.cwd;
    if (e.type === 'prompt' && !s.first) s.first = e.text;
  }
  const r = norm(root);
  return [...m.values()].filter((s) => !r || !s.cwd || norm(s.cwd) === r || norm(s.cwd).startsWith(`${r}/`)).sort((a, b) => b.last - a.last);
}

const clock = (t: number): string => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const sessionName = (s: Session): string => `${clock(s.start)} · ${s.first ? s.first.slice(0, 26) : 'Claude Code session'}`;

const STARTS: [IconName, string, string, () => void][] = [
  ['file', 'Open a file', 'files', () => openPalette()],
  ['search', 'Find in all files', 'find', () => work.search('')],
  ['terminal', 'Open a terminal', 'term', () => work.put({ panel: 'terminal' })],
  ['right', 'Run a command', 'palette', () => openPalette('commands')],
];

/** The same, for somebody who does not write code. */
const EASY: [IconName, string][] = [
  ['feature', 'Make a landing page for my idea: '],
  ['phone', 'Make this look good on a phone'],
  ['warn', 'Something is broken. When I '],
  ['eye', 'Tell me in plain words what this project does'],
];

export function ChatWidget(): JSX.Element {
  const { events, root, git, sendPrompt, agentParts, agentRunning, agentSince, pending, clearPending, stopAgent, note, setNote, openEditor, analysis, askMap, mapping, features, may, mode } = useCv();
  // What is typed stays with its project, so switching projects or restarting does not lose it.
  const draftKey = `cv.chat.draft:${root}`;
  const [text, setText] = useState(() => localStorage.getItem(draftKey) ?? '');
  useEffect(() => {
    setText(localStorage.getItem(draftKey) ?? '');
    // Only when the project changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);
  useEffect(() => {
    try {
      if (text) localStorage.setItem(draftKey, text);
      else localStorage.removeItem(draftKey);
    } catch {
      // Keeping the draft is a convenience only.
    }
  }, [text, draftKey]);
  const [model, setModel] = useState('');
  const [menu, setMenu] = useState(false);
  // Which AI engine the Chat sends to. Claude Code has named models; the others use their own default.
  // A provider the person has a key for is `key:<provider>`: the same agent work, billed to that key.
  const { engines, keys, keyAgent } = useEngines();
  const [chosen, setEngine] = useState(() => localStorage.getItem('cv.chat.engine') ?? '');
  const claudeHere = engines?.some((e) => e.id === 'claude' && e.found) ?? true;
  // A key that was removed cannot be used any more, so the choice falls back like a first start: Claude Code, else a key.
  const usable = chosen && (chosen !== 'claude' || claudeHere || !keys.length) && (!chosen.startsWith('key:') || !engines || keys.some((k) => k.id === chosen));
  const engine = usable ? chosen : claudeHere || !keys.length ? 'claude' : keys[0]!.id;
  const byKey = engine.startsWith('key:');
  const talks = engine === 'claude' || byKey; // has sessions, can ask for permission, and says how full its memory is
  const [engMenu, setEngMenu] = useState(false);
  // Team mode: the prompt goes to the Lead, who picks the specialists it needs.
  const [teamWanted, setTeamOn] = useState(() => localStorage.getItem('cv.chat.team') === '1');
  const teamOn = teamWanted && may('team');
  const setTeam = (v: boolean): void => {
    setTeamOn(v);
    try {
      localStorage.setItem('cv.chat.team', v ? '1' : '0');
    } catch {
      // Remembering the switch is a convenience only.
    }
  };
  // Plan first: the agent can only read, and answers with a plan. The team has its own moment to agree on a design.
  const [planOn, setPlanOn] = useState(() => localStorage.getItem('cv.chat.plan') === '1');
  const setPlan = (v: boolean): void => {
    setPlanOn(v);
    try {
      localStorage.setItem('cv.chat.plan', v ? '1' : '0');
    } catch {
      // Remembering the switch is a convenience only.
    }
  };
  const { run: teamRun, info: teamInfo } = useTeam();
  const myTeamRun = teamRun && root && teamRun.root.replace(/[\\/]+$/, '').toLowerCase() === root.replace(/[\\/]+$/, '').toLowerCase() ? teamRun : null;
  const teamBusy = !!myTeamRun && !['done', 'stopped', 'failed'].includes(myTeamRun.state);
  const engineLabel = keys.find((k) => k.id === engine)?.label ?? engines?.find((e) => e.id === engine)?.label ?? (engine === 'claude' ? 'Claude Code' : engine);
  const pickEngine = (id: string): void => {
    // The other AI knows nothing of this conversation, so its notes go along. The chip above the box takes them off again.
    const now = sessions.find((x) => x.id === shownId);
    if (id !== engine && now?.first && shown.length) attach({ id: now.id, agent: agents.get(now.id) ?? '', title: now.first.slice(0, 200), started: now.start, last: now.last });
    setEngine(id);
    setEngMenu(false);
    localStorage.setItem('cv.chat.engine', id);
  };
  // "@name" at the start gives the work straight to that agent. While the name is typed, the agents are offered.
  const callable = (may('team') ? (teamInfo?.roles ?? []) : []).filter((r) => r.id !== 'lead' && r.enabled).sort((a, b) => Number(!!b.own) - Number(!!a.own)); // the person's own first
  const typing = /^@([a-z0-9-]*)$/i.exec(text);
  const offered = typing ? callable.filter((r) => handleOf(r).startsWith(typing[1]!.toLowerCase()) || r.label.toLowerCase().startsWith(typing[1]!.toLowerCase())) : [];
  // "/name" uses one of the project's skills. The list is read again each time a / is typed, so a new skill is there.
  const slash = /^\/([a-z0-9-]*)$/i.exec(text)?.[1]?.toLowerCase();
  const slashing = slash !== undefined;
  const [skillList, setSkillList] = useState<{ name: string; description: string }[]>([]);
  useEffect(() => {
    if (slashing && root) void api<{ skills: { name: string; description: string }[] }>('/api/skills', { path: root }).then((x) => setSkillList(x.skills)).catch(() => undefined);
  }, [slashing, root]);
  const options = [
    ...offered.map((r) => ({ id: r.id, put: `@${handleOf(r)} `, about: r.job, color: r.color as string | undefined })),
    ...(slashing ? [...skillList.map((k) => ({ id: k.name, put: `/${k.name} `, about: k.description, color: undefined })), { id: 'remember', put: '/remember ', about: 'Tells every agent something from now on.', color: undefined }, ...(may('handoff') ? [{ id: 'handoff', put: '/handoff', about: 'Saves where this conversation stands, so another one or another AI can go on.', color: undefined }] : [])].filter((o) => o.id.includes(slash)) : []),
  ];
  const [at, setAt] = useState(0);
  useEffect(() => setAt(0), [text]);
  const called = callable.find((r) => handleOf(r) === /^@([a-z0-9-]+)[\s,:]+\S/i.exec(text)?.[1]?.toLowerCase());
  const byTeam = teamOn || !!called;
  // Nothing could answer: no key, and Claude Code is not on this computer.
  const nobody = !!engines && !claudeHere && (byTeam ? !keys.length : engine === 'claude');
  const [confirm, setConfirm] = useState(false);
  // Earlier conversations whose notes go with the next message.
  const [attached, setAttached] = useState<PastSession[]>([]);
  const attach = (s: PastSession): void => setAttached((l) => (l.some((x) => x.id === s.id) ? l : [...l, s].slice(-3)));
  useEffect(() => setAttached([]), [root]);
  useEffect(() => {
    const on = (e: Event): void => {
      attach((e as CustomEvent<PastSession>).detail);
      box.current?.focus();
    };
    window.addEventListener('cv:attach', on);
    return () => window.removeEventListener('cv:attach', on);
  }, []);
  const kits = useKits();
  const [early, setEarly] = useState(false);
  // Another part of the app, or VS Code, puts a request in the box. It is never sent without the person.
  useEffect(() => {
    const onDraft = (e: Event): void => {
      const add = String((e as CustomEvent).detail ?? '');
      if (add) setText((now) => (now.trim() ? `${now.trimEnd()}\n\n${add}` : add));
      requestAnimationFrame(() => {
        grow();
        box.current?.focus();
      });
    };
    window.addEventListener('cv:draft', onDraft);
    return () => window.removeEventListener('cv:draft', onDraft);
  }, []);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [newSince, setNewSince] = useState(0);
  const [sesMenu, setSesMenu] = useState(false);
  const link = useAgentLink();
  // When Team is on, the Architect reads the project once for the town's map. It changes no code. It uses the person's
  // Claude Code, so it happens only when they see the town and send to Claude Code anyway, never behind another choice.
  const drawsMap = (features.visualizer || features.testVisualizer) && engine === 'claude';
  useEffect(() => {
    if (!drawsMap || !teamOn || !root || !analysis || mapping || agentRunning) return;
    if (analysis.flow?.source === 'agent' || !link.claudeFound || !link.signedIn) return;
    const key = `cv.team.read:${root}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {
      return;
    }
    void askMap();
  }, [drawsMap, teamOn, root, analysis, mapping, agentRunning, link.claudeFound, link.signedIn, askMap]);
  // Who answered in each conversation, so an old one keeps its name when the engine changes.
  const agents = useMemo(() => new Map(events.flatMap((e) => (e.type === 'session.start' && e.sessionId ? [[e.sessionId, e.agent] as const] : []))), [events]);
  const sessions = useMemo(() => sessionsOf(events, root), [events, root]);
  // After "New session", follow the first session that starts afterwards.
  useEffect(() => {
    if (picked !== 'new') return;
    const fresh = sessions.find((x) => x.start > newSince);
    if (fresh) setPicked(null);
  }, [sessions, picked, newSince]);
  const shownId = picked === 'new' ? null : (picked ?? sessions[0]?.id ?? null);
  // Events with no session (git commits, pushes) belong to the project, so they show in every view.
  const mine = useMemo(() => events.filter((e) => !e.sessionId || e.sessionId === shownId), [events, shownId]);
  // A new session starts empty and shows only what happens from then on. An engine without sessions (anything but
  // Claude Code) never starts one, so its prompts and answers are shown here by time instead.
  const seen = useMemo(() => (picked === 'new' ? mine.filter((e) => e.ts >= newSince) : mine), [mine, picked, newSince]);
  const items = useMemo(() => buildItems(seen, root), [seen, root]);
  // A prompt shows the moment it is sent. The agent reports it back a few seconds later; until then it is added here.
  const { shown, liveTurn } = useMemo((): { shown: ChatItem[]; liveTurn: ChatTurn | null } => {
    const list = [...items];
    const lastTurn = (): ChatTurn | null => {
      for (let i = list.length - 1; i >= 0; i--) {
        const it = list[i]!;
        if (it.kind === 'turn') return it.turn;
      }
      return null;
    };
    if (pending && !seen.some((e) => e.type === 'prompt' && e.ts > pending.after)) {
      const end = lastTurn();
      // It ended before it could report the prompt (it could not start): the prompt still belongs above its error.
      if (end && end.prompt === undefined && end.ts > pending.after) end.prompt = pending.text;
      else list.push({ kind: 'turn', turn: { id: `pending${pending.at}`, ts: pending.at, prompt: pending.text, steps: [], answer: '', ended: false, failed: false } });
    }
    const end = lastTurn();
    return { shown: list, liveTurn: end && pending && end.ts > pending.after ? end : null };
  }, [items, pending, seen]);

  // Follow the answer as it is written, unless the user has scrolled up to read something.
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  const toEnd = (): void => {
    stick.current = true;
    setAway(false);
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  };
  const onScroll = (): void => {
    const el = scroller.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    setAway(!stick.current);
  };
  useEffect(() => {
    if (stick.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [shown, agentParts, agentRunning, shownId]);
  useEffect(() => {
    // The box is ready for the next message as soon as the answer is in.
    if (!agentRunning) box.current?.focus();
  }, [agentRunning]);
  const lastPrompt = useMemo(() => {
    for (let i = shown.length - 1; i >= 0; i--) {
      const it = shown[i]!;
      if (it.kind === 'turn' && it.turn.prompt) return it.turn.prompt;
    }
    return '';
  }, [shown]);

  const grow = (): void => {
    const t = box.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${Math.min(150, t.scrollHeight + 2)}px`;
  };

  /** Sends one prompt to the engine and the session that are picked. */
  const send = async (prompt: string, allowDenied = false, withNotes: string[] = [], plan = false): Promise<boolean> => {
    toEnd();
    // A new session starts a fresh conversation; a picked older one is continued; otherwise the current one goes on.
    // Only Claude Code has named models and sessions; the other engines take the prompt on its own.
    return sendPrompt(prompt, engine === 'claude' ? model : '', { fresh: picked === 'new', sessionId: picked && picked !== 'new' ? picked : undefined, engine, allowDenied, attach: withNotes, plan });
  };

  const go = async (): Promise<void> => {
    const prompt = text.trim();
    if (!prompt || !root || agentRunning) return;
    if (/^\/handoff\s*$/i.exec(prompt) && may('handoff')) {
      if (!shownId || picked === 'new') return setNote({ kind: 'err', title: 'There is nothing to hand over yet', next: 'Ask something first.' });
      setText('');
      requestAnimationFrame(grow);
      const kit = await makeKit(root, shownId);
      if (kit) setNote({ kind: 'ok', title: 'The handoff is saved', next: kit.working ? 'Your AI is adding what works and what is next. Read it on the Memory page.' : 'Read it on the Memory page, or start a new session and go on from it.' });
      return;
    }
    const keepIt = /^\/remember\s+([\s\S]+)$/i.exec(prompt)?.[1];
    if (keepIt) {
      try {
        await remember(root, keepIt);
        setText((now) => (now === text ? '' : now));
        requestAnimationFrame(grow);
        setNote({ kind: 'ok', title: 'Every agent will be told that from now on', next: 'Change or remove it on the Memory page.' });
      } catch (err) {
        const p = (err as { problem?: { what: string; why: string[]; next: string } }).problem;
        setNote({ kind: 'err', title: p?.what ?? 'Could not remember that', broke: p?.why.join('. '), next: p?.next ?? (err instanceof Error ? err.message : undefined) });
      }
      return;
    }
    // Before the list of AIs is in, nobody knows whether Claude Code or the person's key should get it. It goes out then.
    if (!engines && !byTeam) {
      setEarly(true);
      return;
    }
    if (nobody) return openHub('free'); // the text stays in the box
    if (!localStorage.getItem('cv.app.agentOk')) {
      setConfirm(true);
      return;
    }
    if (byTeam) {
      try {
        await api('/api/team/start', { path: root, request: prompt, attach: attached.map((s) => s.id) });
        setAttached([]);
        setText((now) => (now === text ? '' : now));
        requestAnimationFrame(grow);
      } catch (err) {
        const p = (err as { problem?: { what: string; why: string[]; next: string } }).problem;
        setNote({ kind: 'err', title: p?.what ?? 'Could not start the team', broke: p?.why.join('. '), next: p?.next ?? (err instanceof Error ? err.message : undefined) });
      }
      return;
    }
    // The box empties at once, like every chat. If sending fails, the words come back.
    setText('');
    requestAnimationFrame(grow);
    const notes = attached;
    setAttached([]);
    if (!(await send(prompt, false, notes.map((s) => s.id), planOn))) {
      setAttached(notes);
      setText((now) => now || prompt);
      requestAnimationFrame(grow);
    }
  };

  useEffect(() => {
    if (!early || !engines) return;
    setEarly(false);
    void go();
  }, [early, engines]);

  // Nothing said yet: in the window the box stands in the middle, with the ways to start under it.
  const fresh = !!root && !inEditor() && shown.length === 0 && !myTeamRun && !agentRunning;
  return (
    <div className={`chat${fresh ? ' fresh' : ''}`}>
      <div className="sesbar">
        <div className="menuwrap">
          <button className="ch" aria-haspopup="menu" aria-expanded={sesMenu} onClick={() => setSesMenu((v) => !v)} title="Switch session">
            <span>{picked === 'new' ? 'New session' : shownId ? `${sessions[0]?.id === shownId ? 'Current · ' : ''}${sessionName(sessions.find((x) => x.id === shownId)!)}` : 'No session yet'}</span> <Ico name="down" size={12} />
          </button>
          {sesMenu && (
            <div className="menu" role="menu">
              <div className="mh">Sessions in this project</div>
              {sessions.length === 0 && <div className="mut small pad">Nothing yet. Start Claude Code here, or send a prompt below.</div>}
              {sessions.slice(0, 20).map((x, i) => (
                <button
                  key={x.id}
                  role="menuitem"
                  onClick={() => {
                    clearPending();
                    setPicked(i === 0 ? null : x.id);
                    setSesMenu(false);
                  }}
                >
                  <span>{i === 0 ? 'Current · ' : ''}{sessionName(x)}</span>
                  {x.id === shownId && picked !== 'new' && <i>on</i>}
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="sp" />
        <button
          className="btn sm ib"
          title="New session"
          aria-label="New session"
          onClick={() => {
            // The conversation that ends leaves its handoff, memories and skill for later ones.
            if (shownId && picked !== 'new' && shown.length && may('handoff') && kits?.settings.auto) void makeKit(root, shownId, true);
            clearPending();
            setNewSince(Date.now());
            setPicked('new');
            setSesMenu(false);
          }}
        >
          <Ico name="newChat" />
        </button>
      </div>
      <div className="msgs" ref={scroller} onScroll={onScroll} role="log" aria-label="Conversation">
        {!root && <p className="mut">Open a project to start.</p>}
        {fresh && <h1 className="ask1">What should we build in {root.split(/[\\/]/).filter(Boolean).pop()}?</h1>}
        {root && shown.length === 0 && !nobody && (
          <p className="mut">{teamOn ? 'Describe a feature or a fix. The Lead picks the specialists it needs and shows you its pick before anyone starts.' : engine === 'claude' ? 'Tell Claude Code what to build. It runs on this computer with your own sign-in, remembers this conversation, and everything it does shows up here.' : byKey ? `Tell ${engineLabel} what to build. It works in this folder with your own key, remembers this conversation, and asks before it runs a command.` : `Tell ${engineLabel} what to build. It runs on this computer with your own sign-in, and what it prints shows up here.`}</p>
        )}
        {root && nobody && (
          <div className="cc info"><b>Connect an AI first</b><div>It does the work for you. A free key from Groq, Gemini or OpenRouter is enough to start.</div><div className="mbtn"><button className="big" onClick={() => openHub('free')}>Get a free key</button><button onClick={() => openHub('accounts')}>I have an account</button></div></div>
        )}
        {root && engine === 'claude' && link.claudeFound && !link.signedIn && (
          <div className="cc err"><b>Claude Code is not signed in</b><div><i>Next</i>Open a terminal, run `claude` and sign in. This message goes away by itself.</div></div>
        )}
        {root && byKey && !keyAgent && (
          <div className="cc err"><b>The key agent is missing</b><div><i>Next</i>Reinstall Codeville. In a source checkout run `npm run prepare:opencode`.</div></div>
        )}
        {shown.map((it, i) =>
          it.kind === 'note' ? (
            <div key={it.id} className="tool dim">
              <i />
              <span className="steptext">{it.text}</span>
              {it.undo && <GoBack id={it.undo} undo />}
            </div>
          ) : (
            <TurnView
              key={it.turn.id}
              turn={it.turn}
              root={root}
              who={it.turn === liveTurn ? engineLabel : ((shownId && agents.get(shownId)) || 'Claude Code')}
              live={it.turn === liveTurn ? { parts: agentParts, since: (pending?.at ?? agentSince) + 500, running: agentRunning } : undefined}
              onOpen={openEditor}
              onRetry={i === shown.length - 1 && !agentRunning && it.turn.prompt ? () => void send(it.turn.prompt!, false, [], it.turn.plan) : undefined}
              onBuild={i === shown.length - 1 && !agentRunning ? (plan) => {
                setPlan(false);
                void send(`Build this plan:\n\n${plan}`);
              } : undefined}
              onAllow={i === shown.length - 1 && !agentRunning && talks && picked !== 'new' ? () => void send('I allow it. Run what you were stopped from running, then finish.', true) : undefined}
            />
          ),
        )}
        {myTeamRun && <TeamRunCard run={myTeamRun} />}
      </div>
      {away && (
        <button className="tolatest" onClick={toEnd}>
          {agentRunning ? 'Follow the answer' : 'Go to the latest'}
        </button>
      )}

      <div className="composer">
        {note && note.from !== 'git' && <NoteCard note={note} onClose={() => setNote(null)} />}
        {root && shown.length === 0 && !agentRunning && !text && !attached.length && may('handoff') && <GoOn not={[]} />}
        {may('memory') && <SuggestionCard />}
        {confirm && !nobody && (
          <div className="cc info">
            <b>Run {called ? called.label : teamOn ? 'the team' : engineLabel} in this folder?</b>
            <div>
              <i>Note</i>
              {byTeam ? `The team runs on ${teamInfo?.engineLabel ?? 'Claude Code'} and can edit files in ${root}. Codeville limits what each agent may change.` : byKey ? `It can read and edit files in ${root}. It asks before it runs a command. What it reads is sent to ${engineLabel}, and the use is billed to your key.` : `It can read and edit files in ${root}. Your ${engineLabel} settings and sign-in apply.`}
            </div>
            <div className="mbtn">
              <button
                onClick={() => {
                  localStorage.setItem('cv.app.agentOk', '1');
                  setConfirm(false);
                  void go();
                }}
              >
                Run, and don't ask again
              </button>
              <button onClick={() => setConfirm(false)}>Cancel</button>
            </div>
          </div>
        )}
        <div className="pbox">
          {options.length > 0 && (
            <div className="menu mentions" id="chat-options" role="listbox" aria-label={slashing ? 'Skills' : 'Give it to'}>
              {options.map((o, i) => (
                <button
                  key={o.id} id={`chat-option-${i}`} role="option" tabIndex={-1} aria-selected={i === at} ref={i === at ? (el) => void el?.scrollIntoView({ block: 'nearest' }) : undefined}
                  onMouseDown={(e) => e.preventDefault()} // the box keeps the keyboard
                  onClick={() => { setText(o.put); box.current?.focus(); }}
                >
                  <span><b style={{ ['--c' as string]: o.color }}>{o.put.trim()}</b> {o.about}</span>
                </button>
              ))}
            </div>
          )}
          <Attached picked={attached} onRemove={(id) => setAttached((l) => l.filter((x) => x.id !== id))} />
          <textarea
            ref={box}
            rows={2}
            value={text}
            aria-label="Prompt"
            aria-controls={options.length ? 'chat-options' : undefined}
            aria-activedescendant={options.length ? `chat-option-${at}` : undefined}
            placeholder={!root ? 'Open a project first' : teamOn ? 'Describe a feature or a fix for the team' : planOn ? 'Describe what to plan. Nothing is changed yet' : 'Describe what to build or fix'}
            disabled={!root}
            onChange={(e) => {
              setText(e.target.value);
              grow();
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Tab' || e.key === 'Enter') && options.length && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                setText((options[at] ?? options[0]!).put);
              } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length) {
                e.preventDefault();
                setAt((n) => (n + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
              } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void go();
              } else if (e.key === 'Escape' && agentRunning) {
                e.preventDefault();
                void stopAgent();
              } else if (e.key === 'ArrowUp' && !text && lastPrompt) {
                // Up in an empty box brings back the last prompt, to change it and send it again.
                e.preventDefault();
                setText(lastPrompt);
                requestAnimationFrame(grow);
              }
            }}
          />
          <div className="pbar">
            {may('memory') && <ContextPicker picked={attached} onPick={attach} />}
            {may('team') && <TeamToggle on={teamOn} onChange={setTeam} />}
            {!teamOn && (
              <button className="ch team" aria-pressed={planOn} aria-label="Plan first" onClick={() => setPlan(!planOn)} title={planOn ? 'Plan is on: the agent only reads, and answers with a plan' : 'Plan first: see the plan before anything is changed'}>
                <Ico name="plan" size={13} /> <span>Plan</span>
              </button>
            )}
            {!teamOn && <div className="menuwrap">
              <button className="ch" aria-haspopup="menu" onClick={() => setEngMenu((v) => !v)} title="AI engine">
                {nobody ? 'No AI yet' : engineLabel}
              </button>
              {engMenu && (
                <div className="menu" role="menu">
                  {keys.length > 0 && <div className="mh">Your keys</div>}
                  {keys.map((k) => (
                    <button key={k.id} role="menuitem" onClick={() => pickEngine(k.id)}>
                      <span>{k.label} · {k.model}</span>
                      {k.id === engine && <i>on</i>}
                    </button>
                  ))}
                  <div className="mh">Your accounts</div>
                  {(engines ?? []).map((e) => (
                    <button key={e.id} role="menuitem" disabled={!e.found} title={e.found ? undefined : 'Not installed. Set it up in Extensions.'} onClick={() => pickEngine(e.id)}>
                      <span>{e.label}{e.found ? '' : ' (not installed)'}</span>
                      {e.id === engine && <i>on</i>}
                    </button>
                  ))}
                  <button role="menuitem" onClick={() => { setEngMenu(false); openEngines(); }}>
                    <span>Set up engines…</span>
                  </button>
                  <button role="menuitem" onClick={() => { setEngMenu(false); openHub('free'); }}>
                    <span>Add a key…</span>
                  </button>
                </div>
              )}
            </div>}
            {!teamOn && engine === 'claude' && <div className="menuwrap">
              <button className="ch" aria-haspopup="menu" onClick={() => setMenu((v) => !v)} title="Model">
                {MODELS.find((m) => m.value === model)?.label ?? 'Default'}
              </button>
              {menu && (
                <div className="menu" role="menu">
                  <div className="mh">Model</div>
                  {MODELS.map((m) => (
                    <button
                      key={m.value}
                      role="menuitem"
                      onClick={() => {
                        setModel(m.value);
                        setMenu(false);
                      }}
                    >
                      <span>{m.label}</span>
                      {m.value === model && <i>on</i>}
                    </button>
                  ))}
                </div>
              )}
            </div>}
            <span className="sp" />
            {!teamOn && talks && <UsageRing events={picked === 'new' ? [] : mine.filter((e) => e.sessionId === shownId)} who={engineLabel} />}
            {agentRunning ? (
              <button className="send stop" onClick={() => void stopAgent()} title="Stop (Esc)" aria-label="Stop">
                <Ico name="stop" />
              </button>
            ) : (
              <button className="send" onClick={() => void go()} disabled={!root || !text.trim() || (teamOn && teamBusy)} title={teamOn && teamBusy ? 'The team is working. Wait for it, or press Stop on the run.' : 'Send (Enter)'} aria-label="Send">
                <Ico name="send" />
              </button>
            )}
          </div>
        </div>
        <div className="phint" aria-live="polite">
          <span className="branch" title="Current git branch">{git?.branch ?? 'no branch'}</span>
          {early ? 'Looking for your AI…' : agentRunning ? (text.trim() ? `${engineLabel} is still working. Stop it (Esc) to send this now, or wait.` : `${engineLabel} is working · Esc to stop`) : 'Enter to send · Shift+Enter for a new line'}
        </div>
      </div>
      {fresh && (
        <div className="starts" role="group" aria-label="Or start here">
          {mode === 'vibe' ? EASY.map(([icon, what]) => <button key={what} onClick={() => { setText(what); requestAnimationFrame(() => { grow(); box.current?.focus(); box.current?.setSelectionRange(what.length, what.length); }); }}><Ico name={icon} size={14} /><span>{what.endsWith('I ') ? `${what.trim()}…` : what.replace(/[: ]+$/, '')}</span></button>)
            : STARTS.filter(([, , id]) => id !== 'term' || may('terminal')).map(([icon, name, id, run]) => <button key={name} title={withKey(name, id)} onClick={run}><Ico name={icon} size={14} /><span>{name}</span><kbd>{keyOf(id)}</kbd></button>)}
        </div>
      )}
    </div>
  );
}
