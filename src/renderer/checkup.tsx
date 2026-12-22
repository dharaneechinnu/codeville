import { useMemo } from 'react';
import type { CvEvent } from '../shared/events.js';
import type { Analysis, Feature } from '../shared/types.js';
import type { GitChanges } from './state.js';
import { useCv } from './state.js';
import { Ico } from './icons.js';
import type { FeatureChanges } from './town.js';

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '');

/** Uncommitted files, grouped by the feature (house) they belong to. */
export function changesByFeature(a: Analysis | null, git: GitChanges | null): Record<string, FeatureChanges & { files: string[] }> {
  const out: Record<string, FeatureChanges & { files: string[] }> = {};
  if (!a || !git?.files.length) return out;
  const owner = new Map<string, string>();
  for (const f of a.features) for (const file of f.files) owner.set(norm(file.path), f.id);
  for (const c of git.files) {
    const id = owner.get(norm(c.path));
    if (!id) continue;
    const o = (out[id] ??= { n: 0, add: 0, del: 0, files: [] });
    o.n++;
    o.add += c.add;
    o.del += c.del;
    o.files.push(norm(c.path));
  }
  return out;
}

/** The failure of the latest test run, if the latest run failed. */
function lastFailure(events: CvEvent[]): Extract<CvEvent, { type: 'step.fail' }> | 'run' | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type !== 'run.start') continue;
    if (e.kind !== 'test') return null;
    const mine = events.slice(i).filter((x) => 'runId' in x && x.runId === e.runId);
    const end = mine.find((x) => x.type === 'run.end');
    if (!end || end.type !== 'run.end' || end.status !== 'fail') return null;
    return mine.find((x): x is Extract<CvEvent, { type: 'step.fail' }> => x.type === 'step.fail') ?? 'run';
  }
  return null;
}

export interface CheckItem {
  id: string;
  kind: 'fail' | 'tests' | 'changes';
  title: string;
  detail: string;
  /** The house to show in the town. */
  feature?: string;
  /** What to ask the AI: put in the chat box, never sent by itself. */
  prompt: string;
}

const list = (paths: string[], n = 8): string => paths.slice(0, n).join(', ') + (paths.length > n ? ` and ${paths.length - n} more` : '');

/** What needs attention in the project, most urgent first: a failing test, houses with no tests, uncommitted work. */
export function checkup(a: Analysis | null, git: GitChanges | null, events: CvEvent[]): CheckItem[] {
  if (!a) return [];
  const items: CheckItem[] = [];
  const fail = lastFailure(events);
  if (fail === 'run') {
    items.push({ id: 'fail', kind: 'fail', title: 'The last test run failed', detail: 'Open the Test view to see the output.', prompt: 'The last test run failed. Run the tests, find the cause of the failure, fix it, then run the tests again.' });
  } else if (fail) {
    const where = fail.problem.file ? `${fail.problem.file}${fail.problem.line ? `:${fail.problem.line}` : ''}` : fail.path ?? '';
    items.push({
      id: 'fail',
      kind: 'fail',
      title: `Test failing: ${fail.name}`,
      detail: fail.problem.what,
      prompt: `The test "${fail.name}" fails: ${fail.problem.what}${where ? ` (${where})` : ''}. Find the cause and fix it, then run the tests again.`,
    });
  }
  const houses = a.features.filter((f: Feature) => f.kind === 'feature' && f.files.length > 0);
  const untested = houses.filter((f) => f.layers.tests === 0 && f.layers.frontend + f.layers.backend > 0);
  for (const f of untested) {
    const code = f.files.filter((x) => x.layer !== 'tests').map((x) => norm(x.path));
    items.push({
      id: `tests:${f.id}`,
      kind: 'tests',
      feature: f.id,
      title: `${f.name} has no tests`,
      detail: `No roof on this house: ${code.length} file${code.length === 1 ? '' : 's'}, none tested.`,
      prompt: `Add tests for the ${f.name} feature. Its files: ${list(code)}. Use the test setup this project already has, keep each test small and named for what a user does, then run them.`,
    });
  }
  const changed = changesByFeature(a, git);
  for (const f of houses) {
    const c = changed[f.id];
    if (!c) continue;
    items.push({
      id: `changes:${f.id}`,
      kind: 'changes',
      feature: f.id,
      title: `${f.name}: ${c.n} file${c.n === 1 ? '' : 's'} not committed`,
      detail: `+${c.add} −${c.del} lines in ${list(c.files.map((p) => p.split('/').pop() ?? p), 3)}`,
      prompt: `Review the uncommitted changes in the ${f.name} feature: ${list(c.files)}. Tell me in plain words what changed and anything that looks wrong or untested. Do not change any files.`,
    });
  }
  return items;
}

const KIND: Record<CheckItem['kind'], { ico: 'flask' | 'flag' | 'branch'; label: string }> = {
  fail: { ico: 'flag', label: 'Broken' },
  tests: { ico: 'flask', label: 'No tests' },
  changes: { ico: 'branch', label: 'Not committed' },
};

/** Counts for the toolbar button: everything, and whether anything is broken. */
export function useCheckup(): { items: CheckItem[]; broken: boolean; tested: number; houses: number } {
  const { analysis, git, events } = useCv();
  return useMemo(() => {
    const items = checkup(analysis, git, events);
    const houses = analysis?.features.filter((f) => f.kind === 'feature' && f.files.length > 0) ?? [];
    return { items, broken: items.some((i) => i.kind === 'fail'), tested: houses.filter((f) => f.layers.tests > 0).length, houses: houses.length };
  }, [analysis, git, events]);
}

/** The check-up: what in this project needs attention, with a prompt ready for the AI for each one. */
export function CheckupPanel({ onClose, onShow }: { onClose: () => void; onShow: (featureId: string) => void }): JSX.Element {
  const { askAI } = useCv();
  const { items, tested, houses } = useCheckup();
  return (
    <section className="checkup" aria-label="Town check-up">
      <header>
        <b>Town check-up</b>
        <span className="cmeter" title={`${tested} of ${houses} houses have tests`}>
          <i style={{ width: `${houses ? (tested / houses) * 100 : 0}%` }} />
        </span>
        <em>{tested}/{houses} tested</em>
        <button className="ico" onClick={onClose} title="Close" aria-label="Close the check-up">
          <Ico name="close" />
        </button>
      </header>
      {items.length === 0 ? (
        <p className="cempty">
          <Ico name="check" /> Nothing needs attention: every house has tests, the last run passed and all work is committed.
        </p>
      ) : (
        <ul>
          {items.map((it) => (
            <li key={it.id} className={it.kind}>
              <span className="cico" title={KIND[it.kind].label}>
                <Ico name={KIND[it.kind].ico} />
              </span>
              <div>
                <b>{it.title}</b>
                <small>{it.detail}</small>
                <div className="cact">
                  <button className="cask" onClick={() => askAI(it.prompt)} title="Put a prompt for this in the chat box. You read it and send it.">
                    <Ico name="sparkle" /> Ask AI
                  </button>
                  {it.feature && (
                    <button onClick={() => onShow(it.feature!)} title="Fly to this house in the town">
                      Show
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
