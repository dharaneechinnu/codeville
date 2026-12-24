/** When an agent deserves the person's attention, and in which words. The desktop window and the VS Code extension
 * both use this, so a notification says the same thing in either place. */
import type { AgentRun, NotifySettings } from './types.js';

export interface Notice {
  kind: 'needs' | 'done' | 'failed';
  title: string;
  body: string;
  run: AgentRun;
}

const nameOf = (r: AgentRun): string => (r.kind === 'team' ? 'The team' : r.kind === 'skills' ? 'The skills writer' : r.kind === 'agents' ? 'The agent writer' : r.engine || 'The agent');
const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function noticeOf(r: AgentRun): Notice | null {
  const what = short(r.title, 110);
  if (r.state === 'waiting') return { kind: 'needs', title: `${nameOf(r)} is waiting for you`, body: `${r.need}. ${what}`, run: r };
  if (r.state === 'done' && r.asks) return { kind: 'needs', title: `${nameOf(r)} needs your OK`, body: short(r.detail, 160), run: r };
  if (r.state === 'done') return { kind: 'done', title: `${nameOf(r)} finished`, body: r.detail ? `${r.detail}. ${what}` : what, run: r };
  if (r.state === 'failed') return { kind: 'failed', title: `${nameOf(r)} stopped with a problem`, body: r.detail ? short(r.detail, 160) : what, run: r };
  return null; // working, or stopped by the person: nothing they do not know
}

/** Turns the stream of changes into notices: each moment once, and only the ones the person wants. */
export class Noticer {
  private said = new Map<string, string>();

  next(r: AgentRun, wants: NotifySettings): Notice | null {
    const moment = `${r.state}:${r.need}`;
    if (this.said.get(r.id) === moment) return null;
    this.said.set(r.id, moment);
    if (this.said.size > 200) this.said.delete(this.said.keys().next().value as string);
    const n = noticeOf(r);
    return n && wants[n.kind] ? n : null;
  }
}
