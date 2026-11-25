// Runs tick every ms while the page is visible, and once as soon as it is shown again; returns the stop.
export function whileVisible(tick: () => void, ms: number): () => void {
  const run = () => { if (!document.hidden) tick(); };
  const timer = setInterval(run, ms);
  document.addEventListener('visibilitychange', run);
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', run); };
}
