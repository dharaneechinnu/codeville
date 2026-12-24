/** Dark, light, or whatever the computer uses. The choice is kept on this computer. */
import { useSyncExternalStore } from 'react';
import { bridge } from './api.js';

export type Theme = 'system' | 'light' | 'dark';
const KEY = 'cv.theme';
const NAMES: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' };
const light = window.matchMedia('(prefers-color-scheme: light)');
const told = new Set<() => void>();

function saved(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    if (t === 'light' || t === 'dark') return t;
  } catch {
    // Follow the computer.
  }
  return 'system';
}

let theme = saved();

function apply(): void {
  document.documentElement.dataset.theme = theme === 'system' ? (light.matches ? 'light' : 'dark') : theme;
  bridge().theme?.(theme);
}

/** Called once, before the first drawing, so the window never flashes the other theme. */
export function startTheme(): void {
  apply();
  light.addEventListener('change', apply);
}

function setTheme(t: Theme): void {
  theme = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    // It still holds until the window closes.
  }
  apply();
  told.forEach((f) => f());
}

export function ThemePick(): JSX.Element {
  const now = useSyncExternalStore((f) => (told.add(f), () => void told.delete(f)), () => theme);
  return (
    <div className="seg" role="radiogroup" aria-label="Theme">
      {(Object.keys(NAMES) as Theme[]).map((t) => (
        <button key={t} type="button" role="radio" aria-checked={now === t} onClick={() => setTheme(t)}>{NAMES[t]}</button>
      ))}
    </div>
  );
}
