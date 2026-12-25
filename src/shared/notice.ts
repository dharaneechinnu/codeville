/** When an agent deserves the person's attention, how loud, and in which words. The desktop window and the VS Code
 * extension both use this, so a notification says the same thing in either place. */
import type { AgentRun, NotifyLevel, NotifySettings } from './types.js';

export interface Notice {
  /** The run and the moment in it, so one moment is one notice wherever it is seen. */
  id: string;
  kind: 'needs' | 'done' | 'failed' | 'update';
  level: Exclude<NotifyLevel, 'off'>;
  title: string;
  body: string;
  run: AgentRun;
}

const nameOf = (r: AgentRun): string => (r.kind === 'team' ? 'The team' : r.kind === 'skills' ? 'The skill helper' : r.kind === 'agents' ? 'The agent helper' : r.engine || 'The agent');
const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function noticeOf(r: AgentRun): Omit<Notice, 'level' | 'id'> | null {
  const what = short(r.title, 110);
  if (r.state === 'waiting') return { kind: 'needs', title: `${nameOf(r)} is waiting for you`, body: `${r.need}. ${what}`, run: r };
  if (r.state === 'done' && r.asks) return { kind: 'needs', title: `${nameOf(r)} needs your OK`, body: short(r.detail, 160), run: r };
  if (r.state === 'done') return { kind: 'done', title: `${nameOf(r)} finished`, body: r.detail ? `${r.detail}. ${what}` : what, run: r };
  if (r.state === 'failed') return { kind: 'failed', title: `${nameOf(r)} stopped with a problem`, body: r.detail ? short(r.detail, 160) : what, run: r };
  if (r.state === 'working' && r.kind === 'team' && r.who) return { kind: 'update', title: r.who === 'Codeville' ? "Codeville runs the project's checks" : `${r.who} is at work now`, body: what, run: r };
  return null; // working on it, or stopped by the person: nothing they do not know
}

/** Turns the stream of changes into notices: each moment once, and only the ones the person wants. */
export class Noticer {
  private said = new Map<string, { moment: string; began: boolean }>();

  next(r: AgentRun, wants: NotifySettings): Notice | null {
    const moment = r.state === 'working' ? `working:${r.who}` : `${r.state}:${r.need}`;
    const before = this.said.get(r.id);
    if (before?.moment === moment) return null;
    const began = !!before?.began;
    this.said.set(r.id, { moment, began: began || !!r.who });
    if (this.said.size > 200) this.said.delete(this.said.keys().next().value as string);
    const n = noticeOf(r);
    // The first agent starts right after the person pressed Send: that is no news.
    if (!n || (n.kind === 'update' && !began)) return null;
    const level = wants[n.kind];
    return level === 'off' ? null : { ...n, level, id: `${r.id}:${moment}` };
  }
}
