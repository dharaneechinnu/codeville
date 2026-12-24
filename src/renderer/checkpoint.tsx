import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Ico } from './icons.js';
import { problemOf, useCv } from './state.js';

/** Going back to how the files were before a message or a team run. It shows what would change before it changes it. */

interface Changed {
  path: string;
  /** What going back does: put the old text back, bring a deleted file back, or remove a new file. */
  op: 'change' | 'bring' | 'remove';
  /** A copy was kept. Without one the file was too big, and it stays as it is. */
  kept: boolean;
}

const DOES: Record<Changed['op'], string> = { change: 'Gets its old text', bring: 'Comes back', remove: 'Will be removed' };

export function GoBack({ id, undo }: { id: string; undo?: boolean }): JSX.Element {
  const { root, agentRunning, setNote } = useCv();
  const [files, setFiles] = useState<Changed[] | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    let live = true;
    setFiles(null);
    setOff(new Set());
    setErr('');
    api<{ files: Changed[] }>('/api/checkpoints/look', { path: root, id })
      .then((r) => live && setFiles(r.files))
      .catch((e: unknown) => {
        if (!live) return;
        const p = problemOf(e);
        setErr(p ? `${p.what}. ${p.next}` : 'Could not look at the files');
      });
    return () => {
      live = false;
    };
  }, [open, id, root]);

  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [open, files]);

  const can = (files ?? []).filter((f) => f.kept);
  const chosen = can.filter((f) => !off.has(f.path));
  const toggle = (p: string): void => setOff((s) => {
    const n = new Set(s);
    if (!n.delete(p)) n.add(p);
    return n;
  });

  const go = async (): Promise<void> => {
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ files: Changed[]; left: { path: string; why: string }[] }>('/api/checkpoints/back', { path: root, id, files: chosen.map((f) => f.path) });
      setOpen(false);
      if (r.left.length) setNote({ kind: 'err', title: `${r.left.length === 1 ? 'One file' : `${r.left.length} files`} stayed as ${r.left.length === 1 ? 'it is' : 'they are'}`, broke: r.left.slice(0, 5).map((f) => `${f.path}: ${f.why}`).join('. '), next: 'Everything else was put back.' });
    } catch (e) {
      const p = problemOf(e);
      setErr(p ? `${p.what}. ${p.next}` : 'Could not go back');
    } finally {
      setBusy(false);
    }
  };

  const label = undo ? 'Undo' : 'Go back to before this';
  return (
    <div className={`goback ${open ? 'open' : ''}`}>
      <button className="gbtn" aria-expanded={open} disabled={agentRunning && !open} title={agentRunning ? 'Wait until the agent has finished, or stop it' : undefined} onClick={() => setOpen((v) => !v)}>
        <Ico name="rotateLeft" size={13} /> {label}
      </button>
      {open && (
        <div ref={panel} className="gbpanel" role="group" aria-label={label}>
          {err && <p className="badmsg" role="alert">{err}</p>}
          {!files && !err && <p>Comparing the files…</p>}
          {files && files.length === 0 && <p>Nothing to put back: the files are as they were then.</p>}
          {files && files.length > 0 && (
            <>
              <p><b>{files.length === 1 ? 'One file is' : `${files.length} files are`} different now.</b> Take off what you want to keep, for example your own changes.</p>
              <ul>
                {files.slice(0, 200).map((f) => (
                  <li key={f.path}>
                    <label>
                      <input type="checkbox" checked={f.kept && !off.has(f.path)} disabled={!f.kept || busy} onChange={() => toggle(f.path)} />
                      <span className="gbpath">{f.path}</span>
                      <span className="gbdoes">{f.kept ? DOES[f.op] : 'Too big, stays'}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {files.length > 200 && <p>And {files.length - 200} more, which are put back too.</p>}
              <p className="small">The conversation and your commits stay. You can undo this. Files that git ignores and files with secrets are left alone.</p>
            </>
          )}
          <div className="mbtn">
            {chosen.length > 0 && <button className="big" disabled={busy || agentRunning} onClick={() => void go()}>{busy ? 'Going back…' : `Put back ${chosen.length} ${chosen.length === 1 ? 'file' : 'files'}`}</button>}
            <button disabled={busy} onClick={() => setOpen(false)}>{files?.length === 0 || err ? 'Close' : 'Cancel'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
