import type { AgentTool } from '../../../../../../contracts/workflow-agent.ts';
import { Details, INPUT } from '../../../../shared/ui.tsx';
import { SELECT } from '../issues.tsx';

type RequestTool = Extract<AgentTool, { kind: 'request' }>;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const LABEL = 'flex flex-col gap-1 text-label font-medium text-faint';

// The model fills only the address, query and body; the method, the allowed addresses and the login are fixed here.
export function RequestEditor({ tool, onPatch, readOnly }: { tool: RequestTool; onPatch: (p: Record<string, unknown>) => void; readOnly: boolean }) {
  const secret = tool.secret ?? { name: '', header: 'Authorization' };
  const putSecret = (p: Partial<NonNullable<RequestTool['secret']>>) => { const next = { ...secret, ...p }; onPatch({ secret: next.name ? next : undefined }); };
  return (
    <Details label="Edit the request">
      <div className="grid grid-cols-[8rem_1fr] gap-2">
        <label className={LABEL}>Method
          <select className={SELECT} disabled={readOnly} value={tool.method} onChange={(e) => onPatch({ method: e.target.value })}>{METHODS.map((m) => <option key={m} value={m}>{m}</option>)}</select>
        </label>
        <label className={LABEL}>Allowed addresses
          <input className={INPUT} dir="ltr" disabled={readOnly} value={tool.urlPattern} autoComplete="off" placeholder="https://api.example.com/v1/*" onChange={(e) => onPatch({ urlPattern: e.target.value })} />
        </label>
      </div>
      <label className={LABEL}>What it is for
        <input className={INPUT} disabled={readOnly} value={tool.description ?? ''} autoComplete="off" onChange={(e) => onPatch({ description: e.target.value || undefined })} />
      </label>
      <div className="grid grid-cols-3 gap-2">
        <label className={LABEL}>Login secret
          <input className={INPUT} dir="ltr" disabled={readOnly} value={secret.name} autoComplete="off" placeholder="API_KEY" onChange={(e) => putSecret({ name: e.target.value })} />
        </label>
        <label className={LABEL}>Header
          <input className={INPUT} dir="ltr" disabled={readOnly || !secret.name} value={secret.header} autoComplete="off" onChange={(e) => putSecret({ header: e.target.value })} />
        </label>
        <label className={LABEL}>Prefix
          <input className={INPUT} dir="ltr" disabled={readOnly || !secret.name} value={secret.prefix ?? ''} autoComplete="off" placeholder="Bearer " onChange={(e) => putSecret({ prefix: e.target.value || undefined })} />
        </label>
      </div>
    </Details>
  );
}
