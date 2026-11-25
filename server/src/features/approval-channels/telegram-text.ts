import type { ApprovalCard } from '../../../../contracts/inbox.ts';
import { english, type Lines } from './texts.ts';

const until = (at: number) => `${new Date(at).toISOString().replace('T', ' ').slice(0, 16)} UTC`;

// The answer's consequence comes first, so a long question can never push it out of sight. blocked: why the chat may only reject it.
export function approvalText(c: ApprovalCard, t: Lines = english, blocked: string | null = null): string {
  return [
    c.risk ? t('approvalNeededRisk') : t('approvalNeeded'),
    `${c.workflowName}: ${c.step}`, '',
    t('ifApprove', { text: c.onApprove }), t('ifReject', { text: c.onReject }),
    ...(c.dueAt ? [t('answerBefore', { at: until(c.dueAt) })] : []),
    '', t('question', { text: c.question }),
    ...(c.preview ? [t('data', { text: c.preview })] : []),
    ...(blocked ? ['', blocked] : []),
  ].join('\n');
}

export const confirmText = (c: ApprovalCard, t: Lines = english): string => [
  t('confirmTitle'), `${c.workflowName}: ${c.step}`, '',
  t('approvingWill', { text: c.risk ?? c.onApprove }),
  ...(c.dueAt ? [t('answerBefore', { at: until(c.dueAt) })] : []),
  '', t('question', { text: c.question }),
].join('\n');

export const outcomeText = (label: string | null, outcome: string): string => `${label ? `${label}\n\n` : ''}${outcome}`;
