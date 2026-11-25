import { settings } from '../../shared/settings.ts';
import { useMedia } from '../../shared/useMedia.ts';
import { ErzaFigure } from '../home/index.ts';
import { useErzaState } from '../voice/index.ts';
import type { SetupWords } from './words.ts';

// Matches the stage column's breakpoint in setup.css.
const WIDE = '(min-width: 900px)';

// ERZA guides setup: her line for each screen beside her, and she thinks while this computer is checked.
export function SetupStage({ line, w }: { line: string; w: SetupWords }) {
  const state = useErzaState();
  const wide = useMedia(WIDE);
  return (
    <div className="setup-stage" data-state={state}>
      {wide ? (
        <>
          <div aria-hidden className="setup-glow" />
          <div aria-hidden className="setup-figure"><ErzaFigure className="size-full" /></div>
        </>
      ) : <div aria-hidden className="setup-av"><img src={settings.erzaMarkUrl} alt="" /></div>}
      <div className="setup-voice">
        <p key={line} className="setup-say">{line}</p>
        <p className="setup-who"><b>ERZA</b><i aria-hidden className="setup-led" />{state === 'thinking' && <span>{w.thinking}…</span>}</p>
      </div>
    </div>
  );
}
