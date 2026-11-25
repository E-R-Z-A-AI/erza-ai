import { BookOpen } from 'lucide-react';
import { Button, Notice } from '../../shared/ui.tsx';

export function StudyNotice({ onGo, limit }: { onGo?: (view: string) => void; limit?: string }) {
  return (
    <Notice tone="neutral" title="Study mode: agents here only read, and nothing changes"
      action={onGo && <Button icon={BookOpen} className="self-start" onClick={() => onGo('overview')}>Open the setting</Button>}>
      {limit}
    </Notice>
  );
}
