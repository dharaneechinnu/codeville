/** The shortcuts of the window, for people who know VS Code and for people who know IntelliJ. */
import { useCallback } from 'react';
import { useWay, way, type Keymap } from './mode.js';

/** Command: [VS Code, IntelliJ, only while the code has the keyboard]. */
const MAP: Record<string, [string, string, boolean?]> = {
  files: ['Ctrl+P', 'Ctrl+Shift+N'],
  palette: ['Ctrl+Shift+P', 'Ctrl+Shift+A'],
  symbols: ['Ctrl+T', 'Ctrl+N'],
  recent: ['', 'Ctrl+E'],
  ask: ['Ctrl+K', 'Ctrl+\\'],
  chat: ['Ctrl+L', 'Ctrl+L'],
  save: ['Ctrl+S', 'Ctrl+S'],
  saveall: ['Ctrl+Shift+S', 'Ctrl+Shift+S'],
  new: ['Ctrl+N', 'Alt+Insert'],
  line: ['Ctrl+G', 'Ctrl+G'],
  symbol: ['Ctrl+Shift+O', 'Ctrl+F12'],
  def: ['F12', 'Ctrl+B', true],
  usages: ['Shift+F12', 'Alt+F7', true],
  rename: ['F2', 'Shift+F6', true],
  format: ['Shift+Alt+F', 'Ctrl+Alt+L', true],
  comment: ['Ctrl+/', 'Ctrl+/', true],
  dup: ['Shift+Alt+ArrowDown', 'Ctrl+D', true],
  delline: ['Ctrl+Shift+K', 'Ctrl+Y', true],
  lineup: ['Alt+ArrowUp', 'Shift+Alt+ArrowUp', true],
  linedown: ['Alt+ArrowDown', 'Shift+Alt+ArrowDown', true],
  grow: ['Shift+Alt+ArrowRight', 'Ctrl+W', true],
  shrink: ['Shift+Alt+ArrowLeft', 'Ctrl+Shift+W', true],
  fix: ['Ctrl+.', 'Alt+Enter', true],
  nextbad: ['F8', 'F2', true],
  replace: ['Ctrl+H', 'Ctrl+R', true],
  explorer: ['Ctrl+Shift+E', 'Alt+1'],
  find: ['Ctrl+Shift+F', 'Ctrl+Shift+F'],
  scm: ['Ctrl+Shift+G', 'Ctrl+K'],
  term: ['Ctrl+`', 'Alt+F12'],
  problems: ['Ctrl+Shift+M', 'Alt+6'],
  side: ['Ctrl+B', 'Alt+7'],
  panel: ['Ctrl+J', 'Ctrl+J'],
  run: ['F5', 'Shift+F10'],
  stop: ['Shift+F5', 'Ctrl+F2'],
  settings: ['Ctrl+,', 'Ctrl+Alt+S'],
  close: ['Ctrl+W', 'Ctrl+F4'],
  next: ['Ctrl+Tab', 'Ctrl+Tab'],
  prev: ['Ctrl+Shift+Tab', 'Ctrl+Shift+Tab'],
};
const MAC = navigator.platform.startsWith('Mac');
const nice = (k: string): string => (MAC ? k.replace('Ctrl+', '⌘').replace('Shift+', '⇧').replace('Alt+', '⌥') : k).replace('ArrowUp', 'Up').replace('ArrowDown', 'Down').replace('ArrowLeft', 'Left').replace('ArrowRight', 'Right');
const at = (m: Keymap): 0 | 1 => (m === 'intellij' ? 1 : 0);

/** The shortcut of a command as the person knows it, or nothing. */
export const keyOf = (id: string, m: Keymap = way.get().keymap): string => nice(MAP[id]?.[at(m)] ?? '');
export function useKeyOf(): (id: string) => string {
  const { keymap } = useWay();
  return useCallback((id: string) => keyOf(id, keymap), [keymap]);
}
/** "Name (Ctrl+P)", or just the name. */
export const withKey = (name: string, id: string): string => { const k = keyOf(id); return k ? `${name} (${k})` : name; };

/** What was pressed, as "Ctrl+Shift+P". On a Mac the Command key counts as Ctrl. */
function pressed(e: KeyboardEvent): string {
  // With Alt or Shift a Mac types other letters, so the place of the key counts.
  const key = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.code === 'Backquote' ? '`' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.altKey ? 'Alt+' : ''}${key}`;
}

/** The command for a key press, or nothing. */
export function commandFor(e: KeyboardEvent): string | null {
  const m = at(way.get().keymap);
  const now = pressed(e);
  const el = e.target as Element | null;
  const inCode = !!el?.closest?.('.monaco-editor');
  // A shell needs its own keys: only the ones it does not use are taken while it has the keyboard.
  const inShell = !!el?.closest?.('.xt') && !e.metaKey;
  if (inShell && !/^(Ctrl\+(`|P|J|Tab|Shift\+.*)|Alt\+(F12|1)|F5|Shift\+F(5|10)|Ctrl\+F2)$/.test(now)) return null;
  for (const [id, [a, b, code]] of Object.entries(MAP)) if ((m ? b : a) === now && (!code || inCode)) return id;
  return null;
}

/** All of them, for the Settings page. */
export const shortcuts = (m: Keymap): { id: string; keys: string }[] => Object.entries(MAP).filter(([, v]) => v[at(m)]).map(([id]) => ({ id, keys: keyOf(id, m) }));
