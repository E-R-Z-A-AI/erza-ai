import { useEffect, useRef, useState } from 'react';
import { hasWebGl2 } from '../../../shared/gl.ts';
import { settings } from '../../../shared/settings.ts';
import { cx } from '../../../shared/ui.tsx';
import { ErzaPortrait } from '../ErzaPortrait.tsx';

// A dev server answers a missing file with the app's own page, so an HTML answer means no model.
async function modelExists(url: string): Promise<boolean> {
  const response = await fetch(url, { method: 'HEAD' });
  return response.ok && !(response.headers.get('content-type') ?? '').includes('text/html');
}

// ERZA in 3D when her VRM model is there, turned by dragging; otherwise, or when WebGL2 or the scene fails, the 2D portrait.
// three.js loads only once the model is known to exist.
export function ErzaFigure({ className }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'checking' | '3d' | 'flat'>(() => (hasWebGl2() ? 'checking' : 'flat'));

  useEffect(() => {
    if (mode !== 'checking') return;
    let gone = false;
    modelExists(settings.erzaModelUrl).then((yes) => { if (!gone) setMode(yes ? '3d' : 'flat'); }, () => { if (!gone) setMode('flat'); });
    return () => { gone = true; };
  }, [mode]);

  useEffect(() => {
    const el = host.current;
    if (mode !== '3d' || !el) return;
    let gone = false;
    let stage: { dispose(): void } | null = null;
    import('./scene.ts')
      .then(({ createStage }) => createStage(el))
      .then((s) => { if (gone) s.dispose(); else stage = s; }, () => { if (!gone) setMode('flat'); });
    return () => { gone = true; stage?.dispose(); };
  }, [mode]);

  if (mode === 'flat') return <ErzaPortrait className={className} />;
  return (
    <div ref={host} className={cx('relative select-none [&:has(canvas)>img]:hidden', className)}>
      <img src={settings.erzaStillUrl} alt="" aria-hidden className="pointer-events-none absolute inset-0 size-full object-contain" />
    </div>
  );
}
