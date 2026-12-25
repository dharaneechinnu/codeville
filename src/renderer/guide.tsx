/** Help with writing instructions for an agent or a skill: parts to add, what a good one has, and a trial before saving. */
import { useRef, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { Ico } from './icons.js';
import { useCv } from './state.js';

export interface Problem {
  what: string;
  why?: string[];
  next: string;
}

export const problemOf = (e: unknown): Problem => (e as { problem?: Problem }).problem ?? { what: e instanceof Error ? e.message : 'That did not work', next: 'Try again.' };

export function Trouble({ problem }: { problem: Problem | null }): JSX.Element | null {
  return problem && (
    <div className="cc err" role="alert">
      <b>{problem.what}</b>
      {!!problem.why?.length && <div><i>Why</i>{problem.why.join('. ')}</div>}
      <div><i>Next</i>{problem.next}</div>
    </div>
  );
}

// A form that waits for an AI stays as it is while the person looks at something else, and has the answer when they return.
const keptNow = new Map<string, unknown>();
const keptSubs = new Set<() => void>();

export function keep<T>(key: string, value: T | undefined): void {
  if (value === undefined) keptNow.delete(key);
  else keptNow.set(key, value);
  keptSubs.forEach((f) => f());
}
export const keptAt = <T,>(key: string): T | undefined => keptNow.get(key) as T | undefined;
export const useKept = <T,>(key: string): T | undefined => useSyncExternalStore((f) => (keptSubs.add(f), () => void keptSubs.delete(f)), () => keptNow.get(key) as T | undefined);

export interface Part {
  name: string;
  text: string;
}
export interface Hint {
  name: string;
  ok: (text: string) => boolean;
}

const LIST = /^\s*(?:[-*]|\d+[.)])\s+\S/gm;
const REAL = /`[^`\n]+`|(?:[\w.-]+\/)+[\w.-]+|\b[\w-]+\.(?:[jt]sx?|py|css|html|json|md|go|rs|java|rb|php|vue|svelte|ya?ml|toml|sql|sh)\b/;

export const AGENT_PARTS: Part[] = [
  { name: 'Steps', text: '## Do this\n1. ' },
  { name: 'What to check', text: '## Check\n- ' },
  { name: 'What to leave alone', text: '## Never\n- ' },
  { name: 'What to report', text: '## Report\n- What you found or changed, file by file.' },
];
export const AGENT_HINTS: Hint[] = [
  { name: 'Says what to do in a list, one thing on each line', ok: (t) => (t.match(LIST)?.length ?? 0) >= 2 },
  { name: 'Names real files, folders or commands', ok: (t) => REAL.test(t) },
  { name: 'Says what to leave alone', ok: (t) => /\b(never|do not|don't|leave|only|without|avoid)\b/i.test(t) },
  { name: 'Says what a good result looks like', ok: (t) => /\b(report|result|finish|done|end with|list each|give each|answer)\b/i.test(t) },
];
export const SKILL_PARTS: Part[] = [
  { name: 'Steps', text: '## Steps\n1. ' },
  { name: 'Files to copy from', text: '## Copy from\n- `' },
  { name: 'Rules', text: '## Rules\n- Always \n- Never ' },
  { name: 'How to check it', text: '## Check\n- Run `' },
];
export const SKILL_HINTS: Hint[] = [
  { name: 'Has the steps in order', ok: (t) => (t.match(LIST)?.length ?? 0) >= 2 },
  { name: 'Names real files to copy from', ok: (t) => REAL.test(t) },
  { name: 'Says what this project always or never does', ok: (t) => /\b(always|never|do not|don't|must|only)\b/i.test(t) },
  { name: 'Says how to know it is right', ok: (t) => /\b(check|test|tests|run|verify|should)\b/i.test(t) },
];

/** The big text field of a form, with parts that can be added and what is still missing. */
export function Instructions({ id, label, value, onChange, parts, hints, placeholder, rows = 10 }: { id: string; label: string; value: string; onChange: (v: string) => void; parts: Part[]; hints: Hint[]; placeholder: string; rows?: number }): JSX.Element {
  const box = useRef<HTMLTextAreaElement>(null);
  const add = (p: Part): void => {
    const next = `${value.trimEnd()}${value.trim() ? '\n\n' : ''}${p.text}`;
    flushSync(() => onChange(next)); // the text is there before the cursor goes behind it, and no key gets lost
    const t = box.current;
    t?.focus();
    t?.setSelectionRange(next.length, next.length);
    if (t) t.scrollTop = t.scrollHeight;
  };
  const good = hints.filter((h) => h.ok(value)).length;
  return (
    <div className="instr">
      <label htmlFor={id}><span>{label}</span></label>
      <div className="chips" role="group" aria-label="Parts to add">
        {parts.map((p) => {
          const there = value.includes(p.text.split('\n')[0]!);
          return <button key={p.name} type="button" className="btn sm ib" disabled={there} onClick={() => add(p)}><Ico name={there ? 'check' : 'plus'} size={12} /> {p.name}</button>;
        })}
      </div>
      <textarea ref={box} id={id} rows={rows} required value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      <ul className="hints" aria-label={`${good} of ${hints.length} signs of good instructions`}>
        {hints.map((h) => {
          const ok = h.ok(value);
          return <li key={h.name} className={ok ? 'ok' : ''}><Ico name={ok ? 'check' : 'minus'} size={13} /><span>{h.name}</span><span className="vh">{ok ? ': yes' : ': not yet'}</span></li>;
        })}
      </ul>
    </div>
  );
}

/** What an agent of this kind is doing right now, in one line. */
export function LiveLine({ kind }: { kind: 'skills' | 'agents' }): JSX.Element {
  const { activity } = useCv();
  const now = activity?.running.find((r) => r.kind === kind)?.now;
  return <p className="mut small" role="status"><span className="aispin" /> {now ? `Reading: ${now}` : 'Reading the project. This can take a minute; you can look at something else meanwhile.'}</p>;
}

/** A request to try something with, and the button for it. */
export function TryRow({ id, task, onTask, busy, disabled, onTry, placeholder }: { id: string; task: string; onTask: (v: string) => void; busy: boolean; disabled: boolean; onTry: () => void; placeholder: string }): JSX.Element {
  return (
    <div className="idea">
      <input
        id={id} type="text" value={task} placeholder={placeholder} aria-label="A request to try it with" onChange={(e) => onTask(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault(); // Enter here starts the trial; it does not save
          if (task.trim() && !disabled) onTry();
        }}
      />
      <button type="button" className="btn ib" disabled={disabled || !task.trim()} onClick={onTry}><Ico name="play" size={12} /> {busy ? 'Trying…' : 'Try it'}</button>
    </div>
  );
}

