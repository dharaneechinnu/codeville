import { useEffect, useState } from 'react';
import type { CvEvent, TodoItem } from '../shared/events.js';
import type { LivePart } from './api.js';
import { GoBack } from './checkpoint.js';
import { Ico } from './icons.js';
import { Md } from './md.js';

/**
 * The conversation, as turns: what you asked, what the agent did, what it answered. The same shape for every AI engine.
 * A finished turn is read from the saved events, so it is still there after a restart. The turn that is running is
 * shown from the live stream, word by word.
 */

export interface Step {
  id: string;
  text: string;
  /** A project file this step touched; it opens in the editor. */
  path?: string;
  bad?: boolean;
}

export interface ChatTurn {
  id: string;
  ts: number;
  /** Missing when the turn started somewhere the app did not see, such as a terminal. */
  prompt?: string;
  /** How the files were before this message, or why that could not be kept. */
  checkpoint?: { id: string; why?: string };
  /** It asked for a plan only: nothing was changed. */
  plan?: boolean;
  steps: Step[];
  /** The to-do list the agent kept in this turn, as it is now. */
  todos?: TodoItem[];
  answer: string;
  ended: boolean;
  failed: boolean;
}

export type ChatItem = { kind: 'turn'; turn: ChatTurn } | { kind: 'note'; id: string; text: string; undo?: string };

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const TODO_CHANGED = 'Updated its to-do list';
const FILE_OPS: Record<string, string> = { edit: 'Edited', write: 'Wrote', create: 'Created', delete: 'Deleted' };

/** A path inside the project is shown from the project folder; anything else as it is. */
function tidy(target: string, root: string): string {
  const t = target.split('\\').join('/');
  const r = root.split('\\').join('/').replace(/\/+$/, '');
  return r && t.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? t.slice(r.length + 1) : t;
}

/** What a tool did, in plain words. */
export function toolLabel(tool: string, target: string, root: string): string {
  const t = tidy(target, root);
  const mcp = /^(?:mcp__)?(?:plugin_[\w-]+_)?codeville(?:__|: )(\w+)/.exec(tool);
  if (mcp) return `Asked Codeville: ${mcp[1]!.replace(/_/g, ' ')}`;
  switch (tool) {
    case 'Read': return `Read ${t}`;
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return `Edited ${t}`;
    case 'Write': return `Wrote ${t}`;
    case 'Bash': return `Ran ${t}`;
    case 'Grep': return `Searched the code for ${t}`;
    case 'Glob': return `Looked for files ${t}`;
    case 'WebFetch': return `Opened ${t}`;
    case 'WebSearch': return `Searched the web for ${t}`;
    case 'ToolSearch': return 'Looked for the right tool';
    case 'Task': case 'Agent': return `Asked a sub-agent${t ? `: ${t}` : ''}`;
    case 'TodoWrite': case 'todowrite': case 'TaskCreate': case 'TaskUpdate': return TODO_CHANGED;
    case 'todoread': case 'TaskList': case 'TaskGet': return 'Looked at its to-do list';
    default: return `${tool.replace(/^mcp__/, '').replace(/__/g, ': ')} ${t}`.trim();
  }
}

/** A live tool line looks like "→ Read src/a.ts". */
export function liveToolLabel(line: string, root: string): string {
  const m = /^→ (\S+: \S+|\S+)\s?(.*)$/.exec(line);
  return m ? toolLabel(m[1]!, m[2] ?? '', root) : line;
}

export function buildItems(events: CvEvent[], root: string): ChatItem[] {
  const items: ChatItem[] = [];
  let cur: ChatTurn | null = null;
  let point: Extract<CvEvent, { type: 'checkpoint' }> | null = null;
  const turn = (e: CvEvent, prompt?: string): ChatTurn => {
    cur = { id: e.id, ts: e.ts, prompt, steps: [], answer: '', ended: false, failed: false };
    items.push({ kind: 'turn', turn: cur });
    return cur;
  };
  for (const e of events.slice(-400)) {
    if (e.team) continue; // the team's work is shown on its own card
    if (e.type === 'checkpoint') point = e;
    else if (e.type === 'prompt') {
      const t = turn(e, e.text);
      // It is made just before the message is sent, so it belongs to the next message with those words.
      if (point && e.text.trim().split(/\s+/).join(' ').startsWith(point.title)) {
        t.checkpoint = point.plan ? undefined : { id: point.checkpoint, why: point.why };
        t.plan = point.plan;
      }
      point = null;
    } else if (e.type === 'checkpoint.back') {
      items.push({ kind: 'note', id: e.id, text: `You put ${e.files === 1 ? 'one file' : `${e.files} files`} back to before “${e.title.replace(/^Before going back to: /, '')}”.`, undo: e.undo });
      cur = null;
    } else if (e.type === 'tool') {
      if (e.phase === 'end' || (e.phase === 'start' && FILE_TOOLS.has(e.tool))) continue; // a file change says it better
      const label = toolLabel(e.tool, e.target ?? '', root);
      const t: ChatTurn = cur ?? turn(e);
      // Something that was tried and did not happen (it needed approval, or it failed) is one step, marked, not two.
      const tried = e.phase === 'fail' ? t.steps.find((s) => s.text === label && !s.bad) : undefined;
      if (tried) tried.bad = true;
      else t.steps.push({ id: e.id, text: label, bad: e.phase === 'fail' });
    } else if (e.type === 'todo') (cur ?? turn(e)).todos = e.items;
    else if (e.type === 'file.change') {
      if (!e.quiet) (cur ?? turn(e)).steps.push({ id: e.id, text: FILE_OPS[e.op] ?? 'Changed', path: e.path });
    } else if (e.type === 'agent.start') (cur ?? turn(e)).steps.push({ id: e.id, text: `Started a sub-agent${e.agentType ? ` (${e.agentType})` : ''}` });
    else if (e.type === 'turn.end') {
      const t: ChatTurn = cur ?? turn(e);
      // With the plugin, the same ending arrives twice (from its hook and from the app). The fuller one is the answer.
      if (e.message && e.message.length >= t.answer.length) t.answer = e.message;
      t.ended = true;
      t.failed = t.failed || !!e.failed;
    } else if (e.type === 'git.commit') items.push({ kind: 'note', id: e.id, text: `Committed ${e.files} ${e.files === 1 ? 'file' : 'files'} on ${e.branch}` });
    else if (e.type === 'git.push') items.push({ kind: 'note', id: e.id, text: `Pushed ${e.branch}` });
  }
  return items.slice(-60);
}

function Elapsed({ since }: { since: number }): JSX.Element {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  const s = Math.max(0, Math.round((Date.now() - since) / 1000));
  return <span className="elapsed">{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`}</span>;
}

function Copy({ text }: { text: string }): JSX.Element {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

function StepRow({ s, onOpen }: { s: Step; onOpen: (path: string) => void }): JSX.Element {
  return (
    <div className={`tool ${s.bad ? 'bad' : ''}`}>
      <i />
      <span className="steptext">
        {s.bad && <b>Not done · </b>}
        {s.text}
        {s.path && <> <button className="lnk" onClick={() => onOpen(s.path!)}>{s.path}</button></>}
      </span>
    </div>
  );
}

const TODO_WORDS: Record<TodoItem['state'], string> = { done: 'Done', doing: 'Working on it', todo: 'Not started' };

/** The agent's to-do list. Open while it works and when something is left; closed once all of it is done. */
function Todos({ items, running }: { items: TodoItem[]; running: boolean }): JSX.Element {
  const done = items.filter((t) => t.state === 'done').length;
  return (
    <details className="todos" open={running || done < items.length}>
      <summary>To-do list · {done} of {items.length} done</summary>
      <ul>
        {items.map((t) => (
          <li key={t.id} className={t.state}>
            <span className="todomark" aria-hidden="true">
              {t.state === 'done' ? <Ico name="check" size={14} /> : t.state === 'doing' && running ? <span className="aispin" /> : <i />}
            </span>
            <span className="steptext"><span className="vh">{t.state === 'doing' && !running ? 'Not finished' : TODO_WORDS[t.state]}: </span>{t.text}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** What the agent did in a finished turn. Closed by default: the answer is what people came for. */
function Steps({ steps, onOpen }: { steps: Step[]; onOpen: (path: string) => void }): JSX.Element {
  const files = steps.filter((s) => s.path).length;
  const bad = steps.filter((s) => s.bad).length;
  return (
    <details className="steps" open={bad > 0}>
      <summary>
        {steps.length} {steps.length === 1 ? 'step' : 'steps'}
        {files > 0 && ` · ${files} file ${files === 1 ? 'change' : 'changes'}`}
        {bad > 0 && <b className="badtxt"> · {bad} not done</b>}
      </summary>
      {steps.map((s) => <StepRow key={s.id} s={s} onOpen={onOpen} />)}
    </details>
  );
}

function Prompt({ text, waiting }: { text: string; waiting?: boolean }): JSX.Element {
  const [all, setAll] = useState(false);
  const long = text.length > 700;
  return (
    <div className={`m user ${waiting ? 'waiting' : ''}`}>
      <span className="who">You</span>
      {long && !all ? `${text.slice(0, 600)}…` : text}
      {long && <button className="lnk more" onClick={() => setAll((v) => !v)}>{all ? 'Show less' : 'Show all'}</button>}
    </div>
  );
}

/** The plan, before anything is built: read it, change it, then start. */
function PlanCard({ text, who, onBuild }: { text: string; who: string; onBuild?: (plan: string) => void }): JSX.Element {
  const [mine, setMine] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const now = mine ?? text;
  return (
    <section className="plancard" aria-label="Plan">
      <div className="planh"><b>Plan</b><span className="mut small">{who}{mine !== null && mine !== text ? ' · changed by you' : ''}</span></div>
      {editing ? <textarea aria-label="Change the plan" value={now} rows={Math.min(24, now.split('\n').length + 2)} onChange={(e) => setMine(e.target.value)} /> : <Md text={now} />}
      <div className="mbtn">
        {onBuild && <button className="big" disabled={!now.trim()} onClick={() => onBuild(now.trim())}>Build this</button>}
        {onBuild && <button onClick={() => setEditing((v) => !v)}>{editing ? 'Show it' : 'Change it'}</button>}
        <Copy text={now} />
      </div>
      {onBuild && <p className="small mut">Nothing is changed yet. You can also answer its questions below: with Plan on, it writes a new plan.</p>}
    </section>
  );
}

export interface TurnProps {
  turn: ChatTurn;
  root: string;
  /** Who answers, as the user knows it: "Claude Code", "Codex", ... */
  who: string;
  /** Set while this turn is being worked on: the live stream, and when the prompt was sent. */
  live?: { parts: LivePart[]; since: number; running: boolean };
  onOpen: (path: string) => void;
  /** Sends this turn's prompt again. */
  onRetry?: () => void;
  /** Builds the plan of this turn, as the person left it. */
  onBuild?: (plan: string) => void;
  /** Lets the agent run what it was refused in this turn, and go on. */
  onAllow?: () => void;
}

export function TurnView({ turn, root, who, live, onOpen, onRetry, onAllow, onBuild }: TurnProps): JSX.Element {
  const running = !!live?.running;
  const parts = live?.parts ?? [];
  // The list itself says what changed on it, so "Updated its to-do list" is not repeated beside it.
  const todos = turn.todos?.length ? turn.todos : null;
  const steps = todos ? turn.steps.filter((s) => s.bad || s.text !== TODO_CHANGED) : turn.steps;
  // While it works, and when it ended without a final message, the live stream is the best account of the turn.
  const stopped = turn.ended && !turn.failed && turn.answer === 'Stopped.';
  // What it had written before it was stopped stays on the screen.
  const showLive = parts.length > 0 && (running || !turn.answer || stopped);
  const lastPart = parts[parts.length - 1];
  const status = !lastPart ? `Starting ${who}` : lastPart.kind === 'tool' ? liveToolLabel(lastPart.text, root) : lastPart.kind === 'text' ? 'Writing' : 'Working';
  return (
    <div className="turn">
      {turn.prompt !== undefined && <Prompt text={turn.prompt} waiting={running && parts.length === 0} />}
      {!running && turn.checkpoint?.id && <GoBack id={turn.checkpoint.id} />}
      {!running && turn.checkpoint?.why && <p className="goback small">No way back from here: {turn.checkpoint.why}</p>}
      {showLive ? (
        <div className="m ai" aria-live="polite" aria-busy={running}>
          <span className="who">{who}</span>
          {parts.map((p, i) =>
            p.kind === 'text' ? <Md key={i} text={p.text} /> : todos && p.kind === 'tool' && liveToolLabel(p.text, root) === TODO_CHANGED ? null : p.kind === 'tool' ? (
              <div key={i} className="tool"><i /><span className="steptext">{liveToolLabel(p.text, root)}</span></div>
            ) : (
              <div key={i} className="tool bad"><i /><span className="steptext">{p.text}</span></div>
            ),
          )}
        </div>
      ) : (
        <>
          {steps.length > 0 && <Steps steps={steps} onOpen={onOpen} />}
          {todos && !running && <Todos items={todos} running={false} />}
          {turn.answer && !stopped && turn.plan && !turn.failed && <PlanCard text={turn.answer} who={who} onBuild={onBuild} />}
          {turn.answer && !stopped && !(turn.plan && !turn.failed) && (
            <div className={`m ai ${turn.failed ? 'failed' : ''}`}>
              <span className="who">{who}{turn.failed ? ' · did not finish' : ''}</span>
              <Md text={turn.answer} />
              <div className="mact">
                <Copy text={turn.answer} />
                {turn.failed && onRetry && <button onClick={onRetry}>Try again</button>}
                {turn.failed && /\bAI Hub\b/.test(turn.answer) && <button onClick={() => window.dispatchEvent(new CustomEvent('cv:open-hub', { detail: 'free' }))}>Open the AI Hub</button>}
              </div>
            </div>
          )}
          {turn.ended && !turn.answer && <div className="tool dim"><i /><span className="steptext">Finished without a message.</span></div>}
        </>
      )}
      {todos && (running || showLive) && <Todos items={todos} running={running} />}
      {onAllow && !turn.plan && !running && turn.ended && turn.steps.some((s) => s.bad) && (
        <div className="cc warn" role="status">
          <b>{who} was stopped {turn.steps.filter((s) => s.bad).length === 1 ? 'once' : `${turn.steps.filter((s) => s.bad).length} times`}: it needs your OK</b>
          {turn.steps.filter((s) => s.bad).map((s) => <code key={s.id} className="asked">{s.text.replace(/^Ran /, '')}</code>)}
          <div><i>Note</i>Allowing covers these exact commands, for the next reply only.</div>
          <div className="mbtn">
            <button onClick={onAllow}>Allow and continue</button>
          </div>
        </div>
      )}
      {stopped && !running && (
        <div className="tool dim">
          <i />
          <span className="steptext">You stopped this. {onRetry && <button className="lnk" onClick={onRetry}>Send it again</button>}</span>
        </div>
      )}
      {running && (
        <div className="working" role="status">
          <span className="aispin" aria-hidden="true" />
          <span className="worktext">{status}…</span>
          <Elapsed since={live!.since} />
        </div>
      )}
    </div>
  );
}

/** How full the conversation's memory is, as a ring: the same idea as the circle in Claude Code's own window. */
export function UsageRing({ events, who }: { events: CvEvent[]; who: string }): JSX.Element | null {
  const [open, setOpen] = useState(false);
  let last: { used: number; window: number; out: number; cost: number | null } | null = null;
  let spent = 0;
  let turns = 0;
  for (const e of events) {
    if (e.type !== 'turn.end' || !e.usage) continue;
    last = e.usage;
    spent += e.usage.cost ?? 0;
    turns += 1;
  }
  const share = last ? Math.min(1, last.used / last.window) : 0;
  const pct = Math.round(share * 100);
  const level = pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : 'ok';
  const R = 7;
  const C = 2 * Math.PI * R;
  const k = (n: number): string => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : String(n));
  const label = last ? `${pct}% of the conversation's memory is used` : 'Memory use shows after the first reply';
  return (
    <div className="menuwrap usage">
      <button className={`ring ${level}`} aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen((v) => !v)}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <circle cx="10" cy="10" r={R} className="track" />
          <circle cx="10" cy="10" r={R} className="fill" strokeDasharray={`${share * C} ${C}`} transform="rotate(-90 10 10)" />
        </svg>
        {last && pct >= 70 && <span>{pct}%</span>}
      </button>
      {open && (
        <div className="menu usagecard" role="dialog" aria-label="Usage">
          <div className="mh">{who} usage</div>
          {last ? (
            <>
              <div className="ubar" aria-hidden="true"><i className={level} style={{ width: `${Math.max(2, pct)}%` }} /></div>
              <dl>
                <dt>Memory used</dt><dd>{k(last.used)} of {k(last.window)} tokens ({pct}%)</dd>
                <dt>Room left</dt><dd>{k(Math.max(0, last.window - last.used))} tokens</dd>
                <dt>Last reply</dt><dd>{k(last.out)} tokens written{last.cost !== null ? ` · about $${last.cost.toFixed(2)}` : ''}</dd>
                <dt>This conversation</dt><dd>{turns} {turns === 1 ? 'reply' : 'replies'}{spent > 0 ? ` · about $${spent.toFixed(2)}` : ''}</dd>
              </dl>
              <p className="mut small">{pct >= 70 ? 'It is getting full. Start a new session (the + button above) for a new task, so answers stay sharp.' : 'Every reply rereads the whole conversation. A new session starts again from empty.'}</p>
              {spent > 0 && <p className="mut small">Cost is what the tokens would cost at list price. On a subscription plan it is not billed per reply.</p>}
            </>
          ) : (
            <p className="mut small pad">Send a prompt. After the reply, this shows how much of the conversation's memory is used and what the reply cost.</p>
          )}
        </div>
      )}
    </div>
  );
}
