import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react';
import { Plus, X } from 'lucide-react';
import { memo, useState } from 'react';
import { settings } from '../../shared/settings.ts';
import { cx } from '../../shared/ui.tsx';

export interface FlowEdgeData extends Record<string, unknown> { label: string | null; tip: string; bad: boolean; pick: () => void; insert: (() => void) | null; drop: (() => void) | null }
export type FlowEdgeType = Edge<FlowEdgeData, 'flow'>;

function FlowEdgeView({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, data }: EdgeProps<FlowEdgeType>) {
  const [path, x, y] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const [near, setNear] = useState(false);
  const tone = data?.bad ? 'text-bad' : selected ? 'text-live' : 'text-faint';
  return (
    <g className={tone} onMouseEnter={() => setNear(true)} onMouseLeave={() => setNear(false)}>
      <BaseEdge path={path} interactionWidth={20} style={{ stroke: 'currentColor', strokeWidth: selected ? 3 : 2 }} />
      <circle cx={targetX} cy={targetY} r={4} fill="currentColor" />
      {(data?.insert || data?.drop) && (
        <EdgeLabelRenderer>
          <div data-edge-tools role="group" aria-label="Connection actions" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${data.label ? `calc(${y}px - var(--wf-size, 20px) - 4px)` : `${y}px`})` }}
            className={cx('nodrag nopan pointer-events-auto absolute flex gap-0.5 rounded-full border border-rule-strong bg-paper p-0.5 shadow-card transition-opacity focus-within:opacity-100 hover:opacity-100', near || selected ? 'opacity-100' : 'opacity-0')}>
            {data.insert && <button type="button" aria-label="Add a step here" title="Add a step here" onClick={data.insert} className="wf-tap grid size-5 place-items-center rounded-full text-muted hover:bg-sunk hover:text-live"><Plus aria-hidden className="size-3.5" /></button>}
            {data.drop && <button type="button" aria-label="Delete this connection" title="Delete connection" onClick={data.drop} className="wf-tap grid size-5 place-items-center rounded-full text-muted hover:bg-sunk hover:text-bad"><X aria-hidden className="size-3.5" /></button>}
          </div>
        </EdgeLabelRenderer>
      )}
      {data?.label && (
        <EdgeLabelRenderer>
          <button type="button" title={data.tip} onClick={data.pick} style={{ maxWidth: settings.builderLabelMaxPx, transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
            className={cx('nodrag nopan pointer-events-auto absolute truncate rounded-full border bg-paper px-2 py-0.5 text-meta text-muted', selected ? 'border-live text-live' : data.bad ? 'border-bad' : 'border-rule-strong')}>
            {data.label}
          </button>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}

export const FlowEdgeLine = memo(FlowEdgeView);
