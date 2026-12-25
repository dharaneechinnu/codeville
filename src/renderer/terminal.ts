/** The terminal's screen (xterm), loaded when a terminal is first opened. */
import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

const DARK: ITheme = { black: '#3a3f4a', red: '#f47a74', green: '#4cc38a', yellow: '#e2b252', blue: '#6cb0ff', magenta: '#c4a1f5', cyan: '#78ccd4', white: '#d5d9e0', brightBlack: '#8a92a2', brightRed: '#ff9a94', brightGreen: '#74dba8', brightYellow: '#f0c878', brightBlue: '#94c6ff', brightMagenta: '#d7bdfa', brightCyan: '#9be0e6', brightWhite: '#ffffff' };
const LIGHT: ITheme = { black: '#1d2026', red: '#b9232b', green: '#1c7239', yellow: '#835500', blue: '#1b5bb8', magenta: '#7a35c9', cyan: '#0c6c77', white: '#555b68', brightBlack: '#656c7a', brightRed: '#c4323a', brightGreen: '#17702f', brightYellow: '#97520a', brightBlue: '#0b62c4', brightMagenta: '#8a45d9', brightCyan: '#0d7480', brightWhite: '#1d2026' };

export function look(): ITheme {
  const v = (n: string): string => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const light = document.documentElement.dataset.theme === 'light';
  return { ...(light ? LIGHT : DARK), background: v('--bg'), foreground: v('--text'), cursor: v('--link'), cursorAccent: v('--bg'), selectionBackground: light ? '#c8ddf8' : '#2c4a73' };
}

export function screen(): { term: Terminal; fit: FitAddon } {
  const term = new Terminal({ fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--code'), fontSize: 12.5, lineHeight: 1.25, theme: look(), scrollback: 5000, cursorBlink: !window.matchMedia('(prefers-reduced-motion: reduce)').matches, minimumContrastRatio: 4.5, macOptionIsMeta: true });
  const fit = new FitAddon();
  term.loadAddon(fit);
  return { term, fit };
}
