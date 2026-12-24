/** The AI Hub: every way to give Codeville an AI in one place. Accounts (Claude Code, Codex and the other command-line
 * agents), free and paid API keys, model servers on this computer, and which Codeville Server this window talks to. */
import { useCallback, useEffect, useState } from 'react';
import { api, bridge } from './api.js';
import { useAISettings, type AIProvider } from './ai.js';
import { ProviderRow } from './aiedit.js';
import { EngineRow, useEngines, type Engine } from './engines.js';
import { Ico, type IconName } from './icons.js';

export type HubTab = 'accounts' | 'free' | 'paid' | 'local' | 'server';

const TABS: { id: HubTab; icon: IconName; label: string; tip: string }[] = [
  { id: 'accounts', icon: 'bot', label: 'Accounts', tip: 'Claude Code, Codex and other agents signed in with your own account' },
  { id: 'free', icon: 'gift', label: 'Free keys', tip: 'Providers with a free tier: paste a key' },
  { id: 'paid', icon: 'coin', label: 'Paid keys', tip: 'Paid providers and any OpenAI-compatible address' },
  { id: 'local', icon: 'cpu', label: 'Local', tip: 'Models running on this computer: Ollama, LM Studio, llama.cpp, vLLM' },
  { id: 'server', icon: 'server', label: 'Server', tip: 'The Codeville Server this window uses' },
];

/** Opens the AI Hub at a tab (App listens for this). */
export function openHub(tab: HubTab = 'accounts'): void {
  window.dispatchEvent(new CustomEvent('cv:open-hub', { detail: tab }));
}

// Claude Code and Codex lead; the rest keep the backend's order.
const FIRST = ['claude', 'codex'];
const rank = (e: Engine): number => {
  const i = FIRST.findIndex((f) => e.id.startsWith(f));
  return i < 0 ? 9 : i;
};

export function AIHub({ onBack, tab, setTab }: { onBack: () => void; tab: HubTab; setTab: (t: HubTab) => void }): JSX.Element {
  const { settings, save } = useAISettings();
  const { engines, reload } = useEngines();
  const [local, setLocal] = useState<LocalServer[] | null>(null);
  const scan = useCallback(async () => {
    const r = await api<{ servers: LocalServer[] }>('/api/ai/local').catch(() => ({ servers: [] as LocalServer[] }));
    setLocal(r.servers);
  }, []);
  useEffect(() => void scan(), [scan]);

  const active = settings?.providers.find((p) => p.id === settings.active);
  const signed = (engines ?? []).filter((e) => e.found && e.account.state === 'signedIn').length;
  const keyed = (tier: AIProvider['tier'][]): number => (settings?.providers ?? []).filter((p) => tier.includes(p.tier) && !p.cli && p.ready).length;
  const count: Record<HubTab, number> = {
    accounts: signed,
    free: keyed(['free']),
    paid: keyed(['paid', 'any']),
    local: (local ?? []).filter((l) => l.running).length,
    server: 1,
  };

  return (
    <div className="page hub" role="region" aria-label="AI Hub">
      <header className="pagehead">
        <button className="btn ib" onClick={onBack} title="Back to the project (Esc)" aria-label="Back to the project">
          <Ico name="back" size={15} />
        </button>
        <h1>AI Hub</h1>
        <span className="sp" />
        <span className={`hubnow ${active ? 'ok' : 'none'}`} title="The AI the editor's prompt uses">
          <i aria-hidden="true" />
          {active ? <>{active.label}<em>{active.model || 'default'}</em></> : 'No AI picked'}
        </span>
      </header>
      <nav className="hubtabs" role="tablist" aria-label="Kinds of AI">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} title={t.tip} onClick={() => setTab(t.id)}>
            <Ico name={t.icon} size={16} />
            <span>{t.label}</span>
            {t.id !== 'server' && <b className={count[t.id] ? 'on' : ''}>{count[t.id]}</b>}
          </button>
        ))}
      </nav>
      <div className="pagebody" role="tabpanel">
        {tab === 'accounts' && (
          <>
            <p className="hublead">Agents you already sign in to. Codeville starts them; your account stays with them.</p>
            {!engines && <p className="mut">Looking on this computer…</p>}
            <div className="enggrid">
              {[...(engines ?? [])].sort((a, b) => rank(a) - rank(b) || Number(b.found) - Number(a.found)).map((e) => (
                <EngineRow key={e.id} e={e} model={settings?.providers.find((p) => p.id === e.provider)?.model ?? 'default'} active={settings?.active === e.provider} save={save} reload={reload} />
              ))}
            </div>
          </>
        )}
        {(tab === 'free' || tab === 'paid') && (
          <Providers tiers={tab === 'free' ? ['free'] : ['paid', 'any']} lead={tab === 'free' ? 'Free tiers. Get a key, paste it, press Use.' : 'Paid APIs, or any address that speaks the OpenAI API.'} />
        )}
        {tab === 'local' && <LocalTab servers={local} rescan={scan} save={save} />}
        {tab === 'server' && <ServerTab />}
      </div>
    </div>
  );
}

function Providers({ tiers, lead }: { tiers: AIProvider['tier'][]; lead: string }): JSX.Element {
  const { settings, save } = useAISettings();
  // In the hub every card starts open; a click on its head folds it.
  const [shut, setShut] = useState<string[]>([]);
  if (!settings) return <p className="mut">Loading…</p>;
  const list = settings.providers.filter((p) => tiers.includes(p.tier) && !p.cli);
  return (
    <>
      <p className="hublead">{lead} A saved key runs the Chat, the team and editor prompts. Keys stay on the server and are never shown again.</p>
      <div className="enggrid">
        {list.map((p) => (
          <ProviderRow key={p.id} p={p} active={p.id === settings.active} open={!shut.includes(p.id)} onToggle={() => setShut((l) => (l.includes(p.id) ? l.filter((x) => x !== p.id) : [...l, p.id]))} save={save} />
        ))}
      </div>
    </>
  );
}

interface LocalServer {
  id: string;
  label: string;
  baseUrl: string;
  running: boolean;
  models: string[];
  model: string;
  active: boolean;
  getUrl: string;
}

function LocalTab({ servers, rescan, save }: { servers: LocalServer[] | null; rescan: () => Promise<void>; save: (b: Record<string, unknown>) => Promise<unknown> }): JSX.Element {
  const [busy, setBusy] = useState(false);
  return (
    <>
      <div className="hubrow">
        <p className="hublead">Free and private: the model runs on your machine. Start one, then scan.</p>
        <button
          className="big ib"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void rescan().finally(() => setBusy(false));
          }}
        >
          <Ico name="scan" size={15} /> {busy ? 'Scanning…' : 'Scan'}
        </button>
      </div>
      {!servers && <p className="mut">Scanning…</p>}
      <div className="enggrid">
        {(servers ?? []).map((s) => <LocalCard key={s.id} s={s} save={save} rescan={rescan} />)}
      </div>
    </>
  );
}

function LocalCard({ s, save, rescan }: { s: LocalServer; save: (b: Record<string, unknown>) => Promise<unknown>; rescan: () => Promise<void> }): JSX.Element {
  const [url, setUrl] = useState(s.baseUrl);
  const [model, setModel] = useState(s.model);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setUrl(s.baseUrl);
    setModel(s.model);
  }, [s.baseUrl, s.model]);
  const act = async (fn: () => Promise<string>): Promise<void> => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ ok: true, text: await fn() });
    } catch (e) {
      const p = (e as { problem?: { what: string; next: string } }).problem;
      setMsg({ ok: false, text: p ? `${p.what}. ${p.next}` : e instanceof Error ? e.message : 'That did not work.' });
    } finally {
      setBusy(false);
    }
  };
  const body = { provider: s.id, baseUrl: url, model };
  return (
    <section className={`aiprov local ${s.active ? 'on' : ''} ${s.running ? 'up' : 'down'}`} aria-label={s.label}>
      <div className="aiprovh static">
        <i className="lamp" aria-hidden="true" />
        <b>{s.label}</b>
        {s.active && <span className="chip ok">In use</span>}
        <span className={`chip ${s.running ? 'ok' : 'mut'}`}>{s.running ? `${s.models.length} models` : 'Off'}</span>
      </div>
      <form
        className="aiprovb"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await save({ ...body, makeActive: true });
            await rescan();
            return `The editor now uses ${model || 'the first model'} on ${s.label}.`;
          });
        }}
      >
        <label>
          <span>Address</span>
          <input type="text" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        {s.running && s.models.length > 0 ? (
          <label>
            <span>Model</span>
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              {s.models.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
        ) : (
          <p className="mut small">
            {s.running ? 'Running, but no model is loaded yet.' : 'Not answering at this address.'}{' '}
            {s.getUrl && <a href={s.getUrl} target="_blank" rel="noreferrer">Get {s.label.split(' (')[0]}</a>}
          </p>
        )}
        <div className="aiprovacts">
          <button type="submit" className="big" disabled={busy || !s.running}>{s.active ? 'Save' : 'Use'}</button>
          <button
            type="button"
            className="btn sm"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await save(body);
                await rescan();
                const r = await api<{ model: string; ms: number }>('/api/ai/test', { provider: s.id });
                return `It works: ${r.model} answered in ${(r.ms / 1000).toFixed(1)}s.`;
              })
            }
          >
            Test
          </button>
        </div>
        {msg && <p className={`small ${msg.ok ? 'okmsg' : 'badmsg'}`} role="status">{msg.text}</p>}
      </form>
    </section>
  );
}

interface ServerInfo {
  name: string;
  version: string;
  port: number;
  uptime: number;
  allowRemote: boolean;
  /** Where the server listens right now; port and remote settings saved since apply at its next start. */
  listening: { port: number; host: string };
  platform: string;
  tokenHint: string;
}

const since = (s: number): string => (s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`);

function ServerTab(): JSX.Element {
  const b = bridge();
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [mode, setMode] = useState<'local' | 'remote'>(b.serverMode ?? 'local');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [fingerprint, setFingerprint] = useState('');
  const [savedFingerprint, setSavedFingerprint] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  useEffect(() => {
    void api<ServerInfo>('/api/server').then(setInfo).catch(() => setInfo(null));
    void b.getServer?.().then((c) => {
      setMode(c.mode);
      setHasToken(c.mode === 'remote' && c.hasToken);
      if (c.mode === 'remote') {
        setUrl(c.url);
        setFingerprint(c.fingerprint ?? '');
        setSavedFingerprint(c.fingerprint ?? '');
      }
    });
  }, [b]);
  const canSwitch = !!b.setServer;
  const changed = mode !== (b.serverMode ?? 'local') || (mode === 'remote' && (url.replace(/\/$/, '') !== b.baseUrl || token !== '' || fingerprint.trim() !== savedFingerprint));

  return (
    <>
      <p className="hublead">Codeville Server holds your keys and reads projects. Run it here, or on another computer.</p>
      {b.serverNote && (
        <div className="cc warn" role="alert">
          <b>Using this computer instead</b>
          <div>{b.serverNote}</div>
        </div>
      )}
      <div className="srvnow">
        <i className={`lamp ${info ? 'up' : 'down'}`} aria-hidden="true" />
        <div>
          <b>{info?.name ?? 'Not answering'}</b>
          <code>{b.baseUrl || (info ? `http://127.0.0.1:${info.listening.port}` : '')}</code>
        </div>
        {info && (
          <dl>
            <div><dt>Up</dt><dd>{since(info.uptime)}</dd></div>
            <div><dt>Version</dt><dd>{info.version}</dd></div>
            <div><dt>Remote</dt><dd>{info.listening.host !== '127.0.0.1' ? 'On' : 'Off'}</dd></div>
          </dl>
        )}
        <button className="btn ib" onClick={() => (b.openServerPage ? b.openServerPage() : window.open(`${b.baseUrl}/`, '_blank'))} title="Port, token, name and remote access">
          <Ico name="external" size={14} /> Server settings
        </button>
      </div>

      {b.host ? <p className="mut">The editor uses the server on the computer that holds this folder, and starts it when needed. It stops by itself when no window needs it.</p> : <>
      <h2>Connect to</h2>
      <div className="srvpick" role="radiogroup" aria-label="Which server">
        <button role="radio" aria-checked={mode === 'local'} onClick={() => setMode('local')}>
          <Ico name="home" size={26} />
          <b>This computer</b>
          <span>Codeville starts the server for you.</span>
        </button>
        <button role="radio" aria-checked={mode === 'remote'} onClick={() => setMode('remote')}>
          <Ico name="server" size={26} />
          <b>Another server</b>
          <span>A Codeville Server on your network.</span>
        </button>
      </div>
      <form
        className="srvform"
        onSubmit={(e) => {
          e.preventDefault();
          if (!b.setServer) return;
          setBusy(true);
          setMsg(null);
          void b
            .setServer(mode === 'local' ? { mode } : { mode, url, token, fingerprint })
            .then((r) => setMsg(r.ok ? { ok: true, text: 'Connected. Codeville restarts now.' } : { ok: false, text: r.error ?? 'That server did not answer.' }))
            .catch(() => setMsg({ ok: false, text: 'That server did not answer.' }))
            .finally(() => setBusy(false));
        }}
      >
        {mode === 'remote' && (
          <>
            <label>
              <span>Address</span>
              <input type="text" spellCheck={false} placeholder="https://192.168.1.20:4317" value={url} onChange={(e) => setUrl(e.target.value)} required />
            </label>
            <label>
              <span>Token</span>
              <input type="password" autoComplete="off" spellCheck={false} placeholder={hasToken ? 'Leave empty to keep the saved token' : "From the server's settings page"} value={token} onChange={(e) => setToken(e.target.value)} required={!hasToken} />
            </label>
            {url.trim().startsWith('https://') && (
              <label>
                <span>Fingerprint</span>
                <input type="text" spellCheck={false} placeholder="sha256/… from the server's settings page" value={fingerprint} onChange={(e) => setFingerprint(e.target.value)} required />
              </label>
            )}
          </>
        )}
        <div className="aiprovacts">
          <button type="submit" className="big ib" disabled={!canSwitch || busy || !changed}>
            <Ico name="plug" size={14} /> {busy ? 'Connecting…' : 'Connect'}
          </button>
          {!canSwitch && <span className="mut small">Switching servers works in the desktop app.</span>}
        </div>
        {msg && <p className={`small ${msg.ok ? 'okmsg' : 'badmsg'}`} role="status">{msg.text}</p>}
      </form>
      </>}
    </>
  );
}
