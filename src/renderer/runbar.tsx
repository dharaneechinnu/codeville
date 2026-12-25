/** Run: the project's own ways to start, test and build, one click away. Missing tools can be set up from here. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Target } from '../shared/types.js';
import { Ico, type IconName } from './icons.js';
import { withKey, keyOf } from './keymap.js';
import { chosen, loadTargets, start, stop, useRun } from './run.js';
import { adopt, NeedCard, openUrl, useSetup } from './setup.js';
import { useCv } from './state.js';
import { say } from './work.js';

const GROUP: [string, string, IconName, Target['kind'][]][] = [
  ['go', 'Start', 'play', ['app', 'program', 'phone']],
  ['do', 'Scripts', 'terminal', ['script']],
  ['test', 'Tests and builds', 'flask', ['test', 'build']],
];

/** Tests and builds go where Codeville understands their result; everything else runs in a terminal. */
export function useStart(): (t: Target) => void {
  const { root, run } = useCv();
  return useCallback((t) => void (t.kind === 'test' || t.kind === 'build' ? run(t.command, t.cwd || undefined) : start(root, t)), [root, run]);
}

/** Reads the ways to run again when the project's files change in a way that matters, or a tool was installed. */
export function useTargets(): void {
  const { root, events, connected } = useCv();
  const turn = [...events].reverse().find((e) => e.type === 'turn.end' || e.type === 'checkpoint.back' || (e.type === 'file.change' && /(^|\/)(package\.json|pom\.xml|build\.gradle(\.kts)?|requirements\.txt|manage\.py|main\.\w+|index\.html)$/.test(e.path)))?.id ?? '';
  useEffect(() => { if (root && connected) void loadTargets(root); }, [root, connected, turn]);
  useEffect(() => {
    const again = (): void => void loadTargets(root);
    window.addEventListener('cv:setup-over', again);
    return () => window.removeEventListener('cv:setup-over', again);
  }, [root]);
}

export function RunBar(): JSX.Element | null {
  const { root } = useCv();
  const s = useRun();
  const go = useStart();
  const job = useSetup();
  const [open, setOpen] = useState(false);
  const [need, setNeed] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => adopt(root, s.list?.setup ?? null), [root, s.list]);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e: Event): void => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', esc, true); };
  }, [open]);
  const needs = s.list?.needs ?? [];
  const main = chosen(s);
  const app = s.app?.root === root && s.app.state !== 'ended' ? s.app : null;
  const press = useCallback((): void => {
    if (needs[0]) setNeed(needs[0].kind);
    else if (main) go(main);
    else if (s.list) say('Codeville found no way to run this project. Ask the Chat to add one, or type a command in the terminal.');
  }, [needs, main, go, s.list]);
  useEffect(() => {
    const on = (): void => press();
    const off = (): void => void stop();
    window.addEventListener('cv:run', on);
    window.addEventListener('cv:stop', off);
    return () => { window.removeEventListener('cv:run', on); window.removeEventListener('cv:stop', off); };
  }, [press]);
  const asked = needs.find((n) => n.kind === need) ?? (need && job?.kind === need ? { kind: need, title: job.title, why: '' } : null);
  const java = s.list?.java;
  return (
    <div className="menuwrap runbar" ref={box}>
      {app ? (
        <>
          {app.url && <button className="btn" title={`Open ${app.url} in the browser`} onClick={() => openUrl(app.url)}><Ico name="external" size={14} /><span>{app.url.replace('http://', '')}</span></button>}
          <button className="btn stopb" title={withKey(`Stop ${app.target.name}`, 'stop')} aria-label={`Stop ${app.target.name}`} onClick={() => void stop()}><Ico name="stop" size={13} /><span>Stop</span></button>
        </>
      ) : (
        <button className="btn runb" disabled={!s.list} title={main ? withKey(`Run ${main.name}: ${main.command}`, 'run') : 'Run'} aria-label={main ? `Run ${main.name}` : 'Run'} onClick={press}><Ico name="play" size={14} /><span>{main?.name ?? 'Run'}</span></button>
      )}
      <button className="ico" aria-haspopup="menu" aria-expanded={open} title="Everything this project can run" aria-label="Everything this project can run" onClick={() => setOpen(!open)}><Ico name="down" size={13} /></button>
      {open && (
        <div className="menu runmenu" role="menu">
          {needs.map((n) => <button key={n.kind} role="menuitem" className="need" onClick={() => { setOpen(false); setNeed(n.kind); }}><span><Ico name="warn" size={14} />{n.title}<em>{n.why}</em></span></button>)}
          {GROUP.map(([id, title, icon, kinds]) => {
            const list = s.list?.targets.filter((t) => kinds.includes(t.kind)) ?? [];
            return list.length ? (
              <div key={id} role="group" aria-label={title}>
                <div className="mh">{title}</div>
                {list.map((t) => (
                  <button key={t.id} role="menuitem" title={`${t.command}${t.cwd ? ` in ${t.cwd}` : ''}`} onClick={() => { setOpen(false); go(t); }}>
                    <span><Ico name={t.kind === 'phone' ? 'phone' : icon} size={14} />{t.name}<em>{t.about === t.command ? '' : t.about}</em></span>
                    {t.id === main?.id && <kbd>{keyOf('run')}</kbd>}
                  </button>
                ))}
              </div>
            ) : null;
          })}
          {s.list && !s.list.targets.length && !needs.length && <p className="mut pad">Nothing to run was found yet. Codeville reads package.json, Maven, Gradle, Python, Go, Rust and others.</p>}
          {java && java.version > 0 && <p className="mh">{java.tool ? `${java.tool} project, ` : ''}Java {java.version} here{java.wants ? `, the project asks for ${java.wants}` : ''}</p>}
        </div>
      )}
      {asked && <NeedCard need={asked} helper={s.list?.helper ?? ''} onClose={() => setNeed(null)} />}
    </div>
  );
}
