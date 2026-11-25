import { useCallback, useEffect, useRef, useState } from 'react';
import { settings } from '../../shared/settings.ts';
import { erzaState } from '../voice/index.ts';

const IDLE_REMARK = 'Take your time. I am here.';

// Her passing remark (a card she attends, the idle line) and the last thing she answered.
export function useStageLine() {
  const [aside, setAside] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const timer = useRef<number>(0);
  const say = useCallback((text: string | null) => {
    window.clearTimeout(timer.current);
    setAside(text);
    if (text) timer.current = window.setTimeout(() => setAside(null), settings.erzaSayMs);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    let idle = 0;
    const arm = () => {
      window.clearTimeout(idle);
      idle = window.setTimeout(() => { if (erzaState() === 'idle') say(IDLE_REMARK); }, settings.erzaIdleMs);
    };
    arm();
    document.addEventListener('pointerdown', arm);
    document.addEventListener('keydown', arm);
    return () => { window.clearTimeout(idle); document.removeEventListener('pointerdown', arm); document.removeEventListener('keydown', arm); };
  }, [say]);

  return { aside, said, say, setSaid };
}
