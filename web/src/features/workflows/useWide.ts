import { useEffect, useState } from 'react';

// The side panels sit beside the canvas from this width; below it they are sheets over it.
const QUERY = '(min-width: 1024px)';

export function useWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(QUERY).matches);
  useEffect(() => {
    const m = window.matchMedia(QUERY);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}
