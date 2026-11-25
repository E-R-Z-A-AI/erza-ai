import { useEffect, useState } from 'react';
import { ticking } from '../../shared/format.ts';

export function DueCountdown({ dueAt }: { dueAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = dueAt - now;
  return <> {left > 0 ? <>Time left: <span className="font-semibold tabular-nums">{ticking(left)}</span>.</> : 'The time is up.'}</>;
}
