/** The small page before Codeville itself: asks for the one-time set-up, shows its progress, and says what went wrong. */
declare function acquireVsCodeApi(): { postMessage: (m: unknown) => void };
const vscode = acquireVsCodeApi();
for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-do]')) {
  b.addEventListener('click', () => {
    b.disabled = true;
    vscode.postMessage({ t: b.dataset.do });
  });
}
window.addEventListener('message', (e: MessageEvent) => {
  const m = e.data as { t: string; text: string };
  const at = document.getElementById('now');
  if (m.t === 'progress' && at) at.textContent = m.text;
});
