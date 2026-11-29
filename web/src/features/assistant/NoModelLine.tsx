import { Cpu } from 'lucide-react';
import type { ModelsResponse } from '../../../../contracts/api.ts';
import { focusNext } from '../../shared/draft.ts';
import { Button } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

export function NoModelLine({ onGo }: { onGo: (view: string) => void }) {
  const models = useResource<ModelsResponse>('/api/models');
  const chat = models.data?.categories.find((c) => c.category === 'chat');
  if (!chat || chat.ready) return null;
  return (
    <p role="status" className="m-0 flex flex-wrap items-center gap-2 text-note text-muted">Ask ERZA needs a chat model first.
      <Button tone="quiet" icon={Cpu} onClick={() => { focusNext('models', 'services'); onGo('models'); }}>Set up a model</Button></p>
  );
}
