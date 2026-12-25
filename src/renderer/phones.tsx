/** Android and iPhone: what is needed is set up with one button, and the phone's screen is here to look at and to touch. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SetupJob, Target } from '../shared/types.js';
import { api } from './api.js';
import { Ico, type IconName } from './icons.js';
import { start as startTarget, useRun } from './run.js';
import { adopt, Helps, setUp, SetupCard, useSetup } from './setup.js';
import { problemOf, useCv } from './state.js';
import { say, sayError, toChat } from './work.js';

interface Phone { id: string; system: 'android' | 'ios'; name: string; state: 'on' | 'starting' | 'off'; real: boolean; note: string }
interface Phones { os: 'windows' | 'mac' | 'linux'; room: number; sdk: string; helper: string; job: SetupJob | null; phones: Phone[]; android: boolean; ios: boolean; runs: Target[]; web: boolean }
const LICENCE = 'https://developer.android.com/studio/terms';
const system = { android: 'Android', ios: 'iPhone' } as const;

export function PhonesView(): JSX.Element {
  const { root } = useCv();
  const [p, setP] = useState<Phones | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [setup, setSetup] = useState(false);
  const job = useSetup();
  const load = useCallback(async (): Promise<void> => {
    try {
      const r = await api<Phones>('/api/phones', { path: root });
      setP(r);
      setErr('');
      adopt(root, r.job);
    } catch (e) {
      const x = problemOf(e);
      setErr(x ? `${x.what}. ${x.next}` : 'The phones could not be read');
    }
  }, [root]);
  useEffect(() => { void load(); }, [load]);
  const waiting = p?.phones.some((x) => x.state === 'starting') || !!busy;
  useEffect(() => {
    const t = window.setInterval(() => { if (!document.hidden) void load(); }, waiting ? 2500 : 8000);
    window.addEventListener('cv:setup-over', load);
    return () => { window.clearInterval(t); window.removeEventListener('cv:setup-over', load); };
  }, [load, waiting]);
  const act = async (id: string, what: 'start' | 'stop'): Promise<void> => {
    setBusy(id);
    try {
      await api('/api/phones/one', { path: root, id, act: what });
      if (what === 'start') setOpen(id); else if (open === id) setOpen(null);
      await load();
    } catch (e) { sayError(e); } finally { setBusy(''); }
  };
  if (err && !p) return <div className="cc err" role="alert"><b>{err}</b></div>;
  if (!p) return <p className="mut" role="status">Looking for phones…</p>;
  const settingUp = job && (job.kind === 'android' || job.kind === 'ios');
  const shown = p.phones.find((x) => x.id === open && x.state === 'on') ?? p.phones.find((x) => x.state === 'on') ?? null;
  const none = !p.phones.length;
  return (
    <div className="phones">
      <div className="phonesl">
        {settingUp ? <SetupCard onRetry={() => void setUp(root, job.kind as 'android' | 'ios', job.helps, job.kind === 'android')} />
          : (none || setup) && <SetUpPhones p={p} />}
        {!none && (
          <ul className="rows phonerows">
            {p.phones.map((x) => (
              <li key={x.id} className={shown?.id === x.id ? 'on' : ''}>
                <Ico name="phone" size={18} />
                <div><b>{x.name}</b><span>{x.real ? 'Your own phone, on the cable' : `${system[x.system]} on this computer`}{x.note ? `. ${x.note}` : ''}</span></div>
                {x.state === 'starting' ? <span className="mut small" role="status">Starting…</span>
                  : x.state === 'on' ? <>{shown?.id !== x.id && <button className="btn sm" onClick={() => setOpen(x.id)}>Show</button>}{!x.real && <button className="btn sm" disabled={busy === x.id} onClick={() => void act(x.id, 'stop')}>Switch off</button>}</>
                  : !x.real && <button className={p.phones.some((y) => y.state === 'on') ? 'btn sm' : 'big'} disabled={!!busy} onClick={() => void act(x.id, 'start')}>{busy === x.id ? 'Starting…' : 'Switch on'}</button>}
              </li>
            ))}
          </ul>
        )}
        {!none && !settingUp && !setup && (!p.android || (p.os === 'mac' && !p.ios)) && <button className="lnk" onClick={() => setSetup(true)}>Set up {!p.android ? 'an Android phone' : 'an iPhone'} too</button>}
        {shown && <PutOn phone={shown} p={p} />}
      </div>
      {shown ? <Screen key={shown.id} phone={shown} /> : !none && !settingUp && <div className="phoneoff"><Ico name="phone" size={34} /><p>Switch a phone on to see its screen here.</p></div>}
    </div>
  );
}

function SetUpPhones({ p }: { p: Phones }): JSX.Element {
  const { root } = useCv();
  const [which, setWhich] = useState<'android' | 'ios'>(p.android && p.os === 'mac' ? 'ios' : 'android');
  const [agree, setAgree] = useState(false);
  const [helps, setHelps] = useState(!!p.helper);
  const mac = p.os === 'mac';
  const steps = which === 'android'
    ? ['Java, when it is missing', p.sdk ? `The Android tools: found in ${p.sdk}` : "Google's Android tools", 'One phone with Android 15, about 6 GB in all', 'It starts, and its screen shows here']
    : ['Xcode from the App Store: Apple only lets you do this step yourself', "Apple's own setup", 'One iPhone with the newest iOS, about 10 GB', 'It starts, and its screen shows here'];
  const need = which === 'android' ? 10 : 20;
  return (
    <section className="phoneset" aria-label="Set up a phone">
      <h2>See your app on a phone</h2>
      <p className="mut">Codeville puts a phone on this computer. You need no real phone, no account and no other program.</p>
      <div className="seg" role="radiogroup" aria-label="Which phone">
        <button role="radio" aria-checked={which === 'android'} onClick={() => setWhich('android')}>Android</button>
        <button role="radio" aria-checked={which === 'ios'} onClick={() => setWhich('ios')}>iPhone</button>
      </div>
      {which === 'ios' && !mac ? (
        <div className="cc info">
          <b>An iPhone on the screen needs a Mac</b>
          <div>Apple's iOS Simulator runs on macOS only. On {p.os === 'windows' ? 'Windows' : 'Linux'} there are two ways to see your app on iOS:</div>
          <ul>
            <li>With Expo: install the free app Expo Go on your iPhone, run the project here, and scan the code it shows.</li>
            <li>A website: open it on your iPhone over your own Wi-Fi.</li>
          </ul>
        </div>
      ) : (
        <>
          <ol className="setsteps plain">{steps.map((s, i) => <li key={s}><span aria-hidden="true">{i + 1}</span><div>{s}</div></li>)}</ol>
          {p.room < need && <p className="warntxt">Only {p.room} GB are free on this disk. It needs about {need} GB.</p>}
          {which === 'android' && (
            <label className="teamopt">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span><b>I accept Google's licence for the Android tools</b> Google asks everyone for this. <a href={LICENCE} target="_blank" rel="noreferrer">Read it</a></span>
            </label>
          )}
          <Helps helper={p.helper} on={helps} set={setHelps} />
          <div className="wacts"><button className="big" disabled={which === 'android' && !agree} onClick={() => void setUp(root, which, helps && !!p.helper, which === 'android')}>Set it up</button></div>
        </>
      )}
    </section>
  );
}

/** Putting the project on the phone: its own app, or the site that runs on this computer. */
function PutOn({ phone, p }: { phone: Phone; p: Phones }): JSX.Element {
  const { root } = useCv();
  const { app, list } = useRun();
  const [busy, setBusy] = useState('');
  const runs = p.runs.filter((t) => (phone.system === 'ios' ? !/android|gradle/i.test(t.name + t.command) : !/\bios\b|iphone/i.test(t.name + t.command)));
  const site = app?.root === root && app.url ? Number(new URL(app.url).port || 80) : 0;
  const web = list?.targets.find((t) => t.kind === 'app');
  const one = async (what: string, body: Record<string, unknown>, done: string): Promise<void> => {
    setBusy(what);
    try { await api('/api/phones/one', { path: root, id: phone.id, act: what, ...body }); say(done); } catch (e) { sayError(e); } finally { setBusy(''); }
  };
  const crash = async (): Promise<void> => {
    setBusy('crash');
    try {
      const { text } = await api<{ text: string }>('/api/phones/one', { path: root, id: phone.id, act: 'crash' });
      if (!text.trim()) return say('The phone has written down no crash.');
      toChat(null);
      window.setTimeout(() => window.dispatchEvent(new CustomEvent('cv:draft', { detail: `The app broke on the ${system[phone.system]} phone. Find the reason and fix it. This is what the phone wrote:\n\n\`\`\`\n${text.slice(0, 4000)}\n\`\`\`` })), 0);
    } catch (e) { sayError(e); } finally { setBusy(''); }
  };
  return (
    <section className="puton" aria-label="Your project on this phone">
      <h3>Your project on it</h3>
      {runs.map((t) => (
        <div key={t.id} className="putrow">
          <button className="btn" onClick={() => void startTarget(root, t)}><Ico name="play" size={14} /> {t.name}</button>
          {phone.system === 'android' && /installDebug/.test(t.command) && <button className="btn" disabled={!!busy} onClick={() => void one('app', { cwd: t.cwd }, 'Opened on the phone')}>Open it on the phone</button>}
        </div>
      ))}
      {site > 0 ? <button className="btn" disabled={!!busy} onClick={() => void one('web', { port: site }, 'Opened in the phone\'s browser')}><Ico name="external" size={14} /> Show localhost:{site} on the phone</button>
        : web && <button className="btn" onClick={() => void startTarget(root, web)}><Ico name="play" size={14} /> Run {web.name}, then show it here</button>}
      {!runs.length && !web && !site && <p className="mut">This project has no phone app or website that Codeville knows how to start. Ask the Chat to make one, for example with Expo or Flutter.</p>}
      {app?.root === root && app.state === 'starting' && <p className="mut small" role="status">{app.target.name} is starting…</p>}
      <button className="btn" disabled={!!busy} onClick={() => void crash()}><Ico name="warn" size={14} /> {busy === 'crash' ? 'Asking the phone…' : 'The app broke: ask the AI'}</button>
    </section>
  );
}

const KEYS: [string, string, IconName][] = [['back', 'Back', 'back'], ['home', 'Home', 'home'], ['recent', 'Open apps', 'feature'], ['power', 'Screen on or off', 'power']];

function Screen({ phone }: { phone: Phone }): JSX.Element {
  const { root } = useCv();
  const [shot, setShot] = useState<{ png: string; w: number; h: number; touch: boolean } | null>(null);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const from = useRef<{ x: number; y: number } | null>(null);
  const again = useRef<() => void>(() => undefined);
  useEffect(() => {
    let live = true;
    let t = 0;
    let bad = 0;
    const look = async (): Promise<void> => {
      window.clearTimeout(t);
      if (!document.hidden) {
        try {
          const s = await api<NonNullable<typeof shot>>('/api/phones/one', { path: root, id: phone.id, act: 'screen' });
          if (!live) return;
          setShot(s); setErr(''); bad = 0;
        } catch (e) {
          if (!live) return;
          bad += 1;
          if (bad > 2) setErr(problemOf(e)?.what ?? 'The phone does not answer');
        }
      }
      if (live) t = window.setTimeout(() => void look(), bad ? 2500 : 700);
    };
    again.current = () => { window.clearTimeout(t); t = window.setTimeout(() => void look(), 180); };
    void look();
    return () => { live = false; window.clearTimeout(t); };
  }, [root, phone.id]);
  const touch = (body: Record<string, unknown>): void => void api('/api/phones/one', { path: root, id: phone.id, act: 'touch', ...body }).then(() => again.current()).catch(sayError);
  const spot = (e: React.PointerEvent<HTMLElement>): { x: number; y: number } => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.round(((e.clientX - r.left) / r.width) * shot!.w), y: Math.round(((e.clientY - r.top) / r.height) * shot!.h) };
  };
  return (
    <section className="phone" aria-label={`Screen of ${phone.name}`}>
      <div className="phonebox">
        {shot ? (
          <img
            src={`data:image/png;base64,${shot.png}`} alt={`What ${phone.name} shows now`} draggable={false} className={shot.touch ? 'can' : ''} style={{ aspectRatio: `${shot.w} / ${shot.h}` }}
            onPointerDown={(e) => { if (shot.touch) { from.current = spot(e); e.currentTarget.setPointerCapture(e.pointerId); } }}
            onPointerUp={(e) => {
              const a = from.current;
              from.current = null;
              if (!a || !shot.touch) return;
              const b = spot(e);
              touch(Math.hypot(b.x - a.x, b.y - a.y) > shot.w / 25 ? { ...a, x2: Math.max(0, b.x), y2: Math.max(0, b.y) } : a);
            }}
          />
        ) : <p className="mut" role="status">{err || 'Waiting for its screen…'}</p>}
      </div>
      {shot && err && <p className="badtxt small" role="alert">{err}</p>}
      {shot?.touch && (
        <div className="phonekeys">
          {KEYS.map(([key, name, icon]) => <button key={key} className="ico" title={name} aria-label={name} onClick={() => touch({ key })}><Ico name={icon} size={16} /></button>)}
          <form onSubmit={(e) => { e.preventDefault(); if (text) touch({ text }); else touch({ key: 'enter' }); setText(''); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type on the phone" aria-label="Type on the phone" onKeyDown={(e) => { if (e.key === 'Backspace' && !text) { e.preventDefault(); touch({ key: 'delete' }); } }} />
          </form>
        </div>
      )}
      {shot && !shot.touch && <p className="mut small">Tap in the Simulator's own window next to Codeville: Apple lets no other program do it.</p>}
    </section>
  );
}

export function PhonesPage({ onBack }: { onBack: () => void }): JSX.Element {
  return (
    <div className="page" role="region" aria-label="Phones">
      <header className="pagehead">
        <button className="btn ib" onClick={onBack} title="Back to the project (Esc)" aria-label="Back to the project"><Ico name="back" size={15} /></button>
        <h1>Phones</h1>
      </header>
      <div className="pagebody"><PhonesView /></div>
    </div>
  );
}
