import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../shared/ui.tsx';

export function RemoveButton({ what, busy, onRemove }: { what: string; busy: boolean; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button tone="quiet" icon={Trash2} aria-label={`Remove ${what}`} onClick={() => setAsking(true)} className="min-h-[44px]">Remove</Button>;
  return (
    <span role="group" aria-label={`Remove ${what}?`} className="flex flex-wrap gap-2">
      <Button tone="danger" busy={busy} onClick={onRemove} className="min-h-[44px]">Yes, remove</Button>
      <Button onClick={() => setAsking(false)} className="min-h-[44px]">Keep it</Button>
    </span>
  );
}
