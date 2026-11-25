import { useSyncExternalStore } from 'react';

export function useMedia(query: string): boolean {
  return useSyncExternalStore((change) => {
    const media = window.matchMedia(query);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, () => window.matchMedia(query).matches);
}
