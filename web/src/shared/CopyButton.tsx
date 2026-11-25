import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { settings } from './settings.ts';
import { cx } from './ui.tsx';

const ENGLISH = { copy: 'Copy', copied: 'Copied', failed: 'Not copied' };

export function CopyButton({ text, label, className, say = ENGLISH }: { text: string; label?: string; className?: string; say?: typeof ENGLISH }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), settings.copiedMs);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState('copied'); } catch { setState('failed'); }
  };
  const Icon = state === 'copied' ? Check : Copy;
  return (
    <button type="button" onClick={() => void copy()} aria-label={label ?? say.copy}
      className={cx('inline-flex h-7 items-center gap-1 rounded-box px-2 text-meta text-muted transition-colors hover:bg-sunk hover:text-ink', className)}>
      <Icon aria-hidden className={cx('size-3.5', state === 'copied' && 'text-ok')} />
      <span aria-live="polite">{state === 'copied' ? say.copied : state === 'failed' ? say.failed : say.copy}</span>
    </button>
  );
}
