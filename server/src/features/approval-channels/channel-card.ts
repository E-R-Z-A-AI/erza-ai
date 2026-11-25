import type { ApprovalCard } from '../../../../contracts/inbox.ts';
import { redactSecrets } from '../../shared/redact.ts';

export interface OutsideOptions { chars: number; sendData: boolean }

const BAD = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F‎‏؜‪-‮⁦-⁩]/g;
const URL_IN_TEXT = /\bhttps?:\/\/([^\s/?#]+)[^\s]*/gi;

export function clean(text: string, chars: number, keepUrls = false): string {
  const plain = text.replace(BAD, '');
  const t = (keepUrls ? plain : plain.replace(URL_IN_TEXT, '$1')).replace(/\n{3,}/g, '\n\n').trim();
  return t.length > chars ? `${t.slice(0, chars)}…` : t;
}

export const labelOf = (c: Pick<ApprovalCard, 'workflowName' | 'step'>): string => clean(`${c.workflowName}: ${c.step}`, 200);

// What may leave this computer for a chat: plain, cut, and without the run's data unless the person allowed it.
// A command keeps its addresses: the Confirm must show what it would fetch.
export async function outsideCard<T extends ApprovalCard & { runsCode?: true }>(card: T, o: OutsideOptions): Promise<T> {
  const safe = (t: string) => clean(redactSecrets(t).text, o.chars, card.runsCode === true);
  const fields = card.preview ? card.preview.split('; ').length : 0;
  return {
    ...card,
    workflowName: clean(redactSecrets(card.workflowName).text, 100), step: clean(redactSecrets(card.step).text, 100),
    question: safe(card.risk && !o.sendData ? card.risk : card.question),
    onApprove: safe(card.onApprove), onReject: safe(card.onReject),
    risk: card.risk ? safe(card.risk) : null,
    preview: o.sendData ? safe(card.preview) : fields ? `${fields} field${fields === 1 ? '' : 's'}. Open ERZA to see them.` : '',
  };
}
