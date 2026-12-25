/** Source control: what changed, a commit, and the branch. */
import { useState } from 'react';
import { api } from './api.js';
import { FileIcon, keys } from './editor.js';
import { Ico, type IconName } from './icons.js';
import { openPalette } from './palette.js';
import { useCv, type ChangedFile } from './state.js';
import { question, say, sayError, useWork, work } from './work.js';
import { NoteCard } from './widgets.js';

export function Scm(): JSX.Element {
  const cv = useCv();
  const w = useWork();
  const { git, gitError, note, setNote, gitAct, refreshGit, root } = cv;
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const staged = git?.files.filter((f) => f.staged) ?? [];
  const open = git?.files.filter((f) => f.unstaged) ?? [];
  const head = (kids?: React.ReactNode): JSX.Element => <header className="ph"><h2>Source control</h2><span className="sp" />{kids}</header>;
  if (gitError && !git) return <>{head()}<div className="gp"><NoteCard note={{ kind: 'err', title: gitError.what, broke: gitError.why.join('. '), next: gitError.next }} /></div></>;

  const during = async (what: string, f: () => Promise<unknown>): Promise<void> => {
    setBusy(what);
    try { await f(); } catch (err) { sayError(err); } finally { setBusy(''); }
  };
  const stage = (files: string[], on: boolean): void => void gitAct('/api/git/stage', { files, stage: on });
  const commit = (push: boolean): Promise<void> => during('commit', async () => {
    // One button for the usual case: with nothing chosen, everything goes in.
    if (!staged.length && open.length && !(await gitAct('/api/git/stage', { files: open.map((f) => f.path), stage: true }))) return;
    if (await gitAct('/api/git/commit', { message: msg })) {
      setMsg('');
      if (push) await gitAct('/api/git/push', {});
    }
  });
  const write = (): Promise<void> => during('write', async () => setMsg((await api<{ message: string }>('/api/git/message', { path: root })).message));
  const pull = (): Promise<void> => during('pull', async () => {
    const r = await api<{ commits: number }>('/api/git/pull', { path: root });
    say(r.commits ? `Got ${r.commits} new ${r.commits === 1 ? 'commit' : 'commits'}` : 'Already up to date');
    work.syncAll();
    window.dispatchEvent(new Event('cv:files'));
    await refreshGit();
  });
  const discard = (files: ChangedFile[]): Promise<void> => during('discard', async () => {
    const names = files.map((f) => f.path);
    if (files.length > 1 && (await question({ title: `Discard the changes in ${files.length} files?`, body: 'The files go back to how they were in git. You can undo this afterwards.', yes: 'Discard' })) !== 'yes') return;
    const r = await api<{ undo: string }>('/api/git/discard', { path: root, files: names });
    const after = (): void => { work.syncAll(); window.dispatchEvent(new Event('cv:files')); void refreshGit(); };
    for (const f of files) if (f.status === 'A') work.removed(f.path);
    after();
    say(`Discarded the changes in ${names.length === 1 ? names[0] : `${names.length} files`}`, { action: { label: 'Undo', run: () => void api('/api/checkpoints/back', { path: root, id: r.undo }).then(() => { after(); say('Your changes are back'); }).catch(sayError) } });
  });

  const act = (name: string, icon: IconName, f: () => void): JSX.Element => <button className="ico" title={name} aria-label={name} onClick={(e) => { e.stopPropagation(); f(); }}><Ico name={icon} size={14} /></button>;
  const row = (f: ChangedFile, on: boolean): JSX.Element => {
    // A file that git does not know yet has nothing to compare with, so it just opens.
    const plain = f.status === 'A' && !on;
    const id = plain ? `file:${f.path}` : `diff:${on ? 'index' : 'disk'}:${f.path}`;
    return (
      <div key={f.path} className={`tr gfile${w.active === id ? ' cur' : ''} s-${f.status}`}>
        <button className="srow" title={f.path} onClick={() => (plain ? work.open(f.path, { preview: true }) : work.openDiff(f.path, on))} onDoubleClick={() => work.pin(id)}>
          <FileIcon path={f.path} />
          <span className="tn1">{f.path.split('/').pop()}</span>
          <span className="dir">{f.path.split('/').slice(0, -1).join('/')}</span>
        </button>
        <span className="acts">
          {f.status !== 'D' && act(`Open ${f.path}`, 'file', () => work.open(f.path))}
          {!on && act(`Discard the changes in ${f.path}`, 'undo', () => void discard([f]))}
          {act(`${on ? 'Unstage' : 'Stage'} ${f.path}`, on ? 'minus' : 'plus', () => stage([f.path], !on))}
        </span>
        {f.add + f.del > 0 && <span className="cnt"><b className="a">+{f.add}</b> <b className="d">−{f.del}</b></span>}
        <span className={`bd ${f.status}`} title={f.status === 'A' ? 'New' : f.status === 'D' ? 'Deleted' : 'Changed'}>{f.status}</span>
      </div>
    );
  };
  const n = staged.length || open.length;
  return (
    <>
      {head(
        <>
          <button className="ico" title="Pull: get new commits from the server" aria-label="Pull" disabled={!!busy || !git} onClick={() => void pull()}><Ico name="pull" size={15} /></button>
          <button className="ico ib" title={git?.ahead ? `Push ${git.ahead} ${git.ahead === 1 ? 'commit' : 'commits'}` : 'Push'} aria-label="Push" disabled={!!busy || !git || (git.ahead === 0 && git.hasUpstream)} onClick={() => void during('push', () => gitAct('/api/git/push', {}))}><Ico name="push" size={15} />{git?.ahead ? <em>{git.ahead}</em> : null}</button>
          <button className="ico" title="Refresh" aria-label="Refresh" onClick={() => void refreshGit()}><Ico name="refresh" size={14} /></button>
        </>,
      )}
      <div className="gp">
        <button className="btn branchbtn" title="Switch or make a branch" onClick={() => openPalette('branch')}><Ico name="branch" size={14} /><span>{git?.branch ?? '…'}</span><Ico name="down" size={13} /></button>
        {note?.from === 'git' && <NoteCard note={note} onClose={() => setNote(null)} />}
        <div className="gmsgbox">
          <textarea className="gmsg" rows={3} value={msg} aria-label="Commit message" placeholder="What changed" onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void commit(false); } }} />
          <button className="ico" title="Let the AI write the message" aria-label="Let the AI write the message" disabled={!!busy || !n} onClick={() => void write()}>{busy === 'write' ? <span className="aispin" /> : <Ico name="sparkle" size={15} />}</button>
        </div>
        <div className="gcm">
          <button className="big ib" disabled={!!busy || !n || !msg.trim()} title={`Commit (${keys('Ctrl+Enter')})`} onClick={() => void commit(false)}><Ico name="check" /> {staged.length || !open.length ? 'Commit' : 'Commit all'}</button>
          <button className="btn ib" disabled={!!busy || !n || !msg.trim()} title="Commit and push" aria-label="Commit and push" onClick={() => void commit(true)}><Ico name="commitPush" /></button>
        </div>
      </div>
      <div className="tree glist">
        {staged.length > 0 && <div className="gsec"><b>Staged</b> {staged.length}<span className="sp" />{act('Unstage all', 'minus', () => stage(staged.map((f) => f.path), false))}</div>}
        {staged.map((f) => row(f, true))}
        <div className="gsec"><b>Changes</b> {open.length}<span className="sp" />{open.length > 0 && <>{act('Discard all changes', 'undo', () => void discard(open))}{act('Stage all', 'plus', () => stage(open.map((f) => f.path), true))}</>}</div>
        {open.length === 0 && <p className="mut small pad">{staged.length ? 'Everything is staged.' : 'No changes since the last commit.'}</p>}
        {open.map((f) => row(f, false))}
      </div>
    </>
  );
}
