import type { ProjectValuesResponse } from '../../../../contracts/api.ts';
import { Bidi } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const FROM_NOW_ON = /^ACC_APPROVAL_DEFAULT_/;

export function ProjectValues({ name }: { name: string }) {
  const found = useResource<ProjectValuesResponse>('/api/settings-project-values').data?.values[name] ?? [];
  if (FROM_NOW_ON.test(name)) return <span>Applies to projects you add from now on.</span>;
  if (found.length === 0) return null;
  return (
    <span>
      {found.length} {found.length === 1 ? 'project sets' : 'projects set'} its own: {found.map((p, i) => <span key={p.id}>{i > 0 && ', '}<a className="underline" href={`#/project-settings/${encodeURIComponent(p.id)}`}><Bidi>{p.name}</Bidi></a></span>)}. Changing this does not change {found.length === 1 ? 'it' : 'them'}.
    </span>
  );
}
