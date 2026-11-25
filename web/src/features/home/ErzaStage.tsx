import { useRef } from 'react';
import { settings } from '../../shared/settings.ts';
import { cx } from '../../shared/ui.tsx';
import { useErzaState } from '../voice/index.ts';
import { ErzaFigure } from './erza3d/ErzaFigure.tsx';
import { STATE_WORD } from './stageState.ts';
import './erzaStage.css';

// The scene is decoration (aria-hidden): her words reach a screen reader through Home's live region and the chat.
export function ErzaStage({ line, attending }: { line: string | null; attending: boolean }) {
  const state = useErzaState();
  const last = useRef('');
  if (line) last.current = line;
  return (
    <div aria-hidden className="erza-wrap" data-state={state} data-attend={attending ? '' : undefined}>
      <div className="erza-art">
        <div className="erza-glow" />
        <div className="erza-figure"><ErzaFigure className="size-full" /></div>
      </div>
      <p className={cx('erza-say', line && 'on')}>{last.current}</p>
      <div className="erza-who"><b>ERZA</b><i className="erza-led" /><span className="erza-wave"><s /><s /><s /><s /></span><span>{STATE_WORD[state]}</span></div>
    </div>
  );
}

export function ErzaStrip({ caption }: { caption: string | null }) {
  const state = useErzaState();
  return (
    <div className="erza-strip" data-state={state}>
      <div aria-hidden className="erza-av"><img src={settings.erzaStillUrl} alt="" /></div>
      <div className="min-w-0 flex-1">
        <b className="block text-meta font-semibold">ERZA · {STATE_WORD[state]}</b>
        {caption && <p className="erza-cap">{caption}</p>}
      </div>
    </div>
  );
}
