import { SegmentBar } from './SegmentBar.tsx';
import { splitSentence, type Split } from './split.ts';

export function SplitBar({ split, label, className }: { split: Split; label?: string; className?: string }) {
  const text = splitSentence(split);
  return (
    <SegmentBar className={className} label={label ? `${label}: ${text}` : text}
      parts={[{ key: 'approved', value: split.approved, tone: 'ok' }, { key: 'waiting', value: split.waiting, tone: 'warn' }, { key: 'working', value: split.working, tone: 'context' }]} />
  );
}
