/** How the person works: Developer mode with everything of an editor, or Vibe coder mode with the simple window. The
 * choice and the kind of shortcuts are kept on this computer. */
import { useSyncExternalStore } from 'react';
import type { Features } from '../shared/types.js';
import { api } from './api.js';

export type Mode = 'developer' | 'vibe';
export type Keymap = 'vscode' | 'intellij';
interface Way { mode: Mode | ''; keymap: Keymap }

const read = (key: string): string => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
const keep = (key: string, v: string): void => { try { localStorage.setItem(key, v); } catch { /* It holds until the window closes. */ } };
let now: Way = { mode: (['developer', 'vibe'].includes(read('cv.mode')) ? read('cv.mode') : '') as Way['mode'], keymap: read('cv.keymap') === 'intellij' ? 'intellij' : 'vscode' };
const subs = new Set<() => void>();
const set = (w: Partial<Way>): void => { now = { ...now, ...w }; subs.forEach((f) => f()); };

export const way = {
  get: (): Way => now,
  mode: (m: Mode): void => { keep('cv.mode', m); set({ mode: m }); void api('/api/me', { mode: m }).catch(() => undefined); },
  keymap: (k: Keymap): void => { keep('cv.keymap', k); set({ keymap: k }); },
};
export const useWay = (): Way => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => now);

/** The mode that counts: the chosen one, unless the admin has switched it off. */
export function modeOf(w: Way, f: Features): Mode {
  if (f.developerMode === false) return 'vibe';
  if (f.vibeMode === false) return 'developer';
  return w.mode || 'developer';
}
