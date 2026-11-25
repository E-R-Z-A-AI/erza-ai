import { useEffect, useState } from 'react';
import type { RoutingDecision } from '../../../../contracts/api.ts';

// A persona named by the person's own routing rule is applied as soon as Auto reads the draft; declining it holds for this chat.
export function useRulePersona(decision: RoutingDecision | null | undefined, asPersona: string | null, setAsPersona: (id: string | null) => void) {
  const [applied, setApplied] = useState<{ id: string; rule: string } | null>(null);
  const [declined, setDeclined] = useState<string | null>(null);
  const ruled = decision?.persona ?? null;
  useEffect(() => {
    if (ruled && !asPersona && ruled.id !== declined) { setAsPersona(ruled.id); setApplied(ruled); }
    else if (decision && applied && asPersona === applied.id && ruled?.id !== applied.id) { setAsPersona(null); setApplied(null); }
  }, [decision, ruled, asPersona, declined, applied, setAsPersona]);
  return {
    rule: applied && asPersona === applied.id ? applied.rule : null,
    decline: () => { setDeclined(asPersona); setApplied(null); setAsPersona(null); },
  };
}
