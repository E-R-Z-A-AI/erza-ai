import { keep } from '../../shared/useKept.ts';

// Activity opened from another screen with its filters already set; anything left out is cleared.
export function filterActivity(f: { area?: string; projectId?: string | null; search?: string }): void {
  keep('activity:area', f.area ?? '');
  keep('activity:project', f.projectId ?? '');
  keep('activity:search', f.search ?? '');
  keep('activity:range', '');
}
