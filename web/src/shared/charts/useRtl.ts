import { useLayoutEffect, useState, type RefObject } from 'react';

// Whether the element reads right to left; follows a change of the page direction.
export function useRtl(ref: RefObject<Element | null>): boolean {
  const [rtl, setRtl] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setRtl(getComputedStyle(el).direction === 'rtl');
    read();
    const seen = new MutationObserver(read);
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['dir'] });
    return () => seen.disconnect();
  }, [ref]);
  return rtl;
}
