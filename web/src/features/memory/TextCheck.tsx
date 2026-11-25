import { Eraser } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isHiddenFinding, type TextCheckResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { ScanChecks } from '../../shared/ScanChecks.tsx';
import { settings } from '../../shared/settings.ts';
import { Button } from '../../shared/ui.tsx';

// A warning while the person types; saving their own words is never blocked.
export function TextCheck({ text, onClean }: { text: string; onClean: (clean: string) => void }) {
  const [checked, setChecked] = useState<{ text: string; result: TextCheckResponse } | null>(null);
  useEffect(() => {
    if (!text.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<TextCheckResponse>('/api/memory/check', { method: 'POST', body: { text }, signal: controller.signal }).then((result) => setChecked({ text, result }), () => {});
    }, settings.searchDebounceMs);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [text]);
  const result = checked?.text === text ? checked.result : null;
  const findings = result?.findings.filter((f) => f.kind !== 'unchecked') ?? [];
  if (!result || !findings.length) return null;
  return (
    <div role="status" className="space-y-1.5">
      <ScanChecks checks={findings} />
      <div className="flex flex-wrap items-center gap-2">
        {findings.some(isHiddenFinding) && <Button icon={Eraser} onClick={() => onClean(result.clean)}>Remove hidden characters</Button>}
        <span className="text-meta text-faint">You can still save it as it is.</span>
      </div>
    </div>
  );
}
