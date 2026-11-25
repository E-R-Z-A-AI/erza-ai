import { useEffect } from 'react';
import { settings } from '../../shared/settings.ts';
import { toastError } from '../../shared/toast.tsx';
import { emitVoiceOpen, emitVoiceText } from './events.ts';
import { anyRecording, startRecording, transcribe, type Recording } from './recorder.ts';
import { parseShortcut, pressed, released } from './shortcut.ts';
import { stopSpeaking } from './speech.ts';

// Push-to-talk for the whole app: hold the shortcut anywhere, speak, let go. Mounted once by the shell.
export function VoiceHost() {
  useEffect(() => {
    let rec: Recording | null = null;
    let starting = false;
    let letGo = false;
    let heldFrom = 0;

    const finish = async (r: Recording) => {
      const held = Date.now() - heldFrom;
      r.stop();
      const audio = await r.done;
      if (!audio || held < settings.voiceMinHoldMs) return;
      try { emitVoiceText(await transcribe(audio)); } catch (e) { toastError('Voice input', e); }
    };

    const begin = async () => {
      starting = true; letGo = false;
      stopSpeaking();
      emitVoiceOpen();
      try { rec = await startRecording(); } catch (e) { toastError('Voice input', e); return; } finally { starting = false; }
      heldFrom = Date.now();
      if (letGo) { const r = rec; rec = null; void finish(r); }
    };

    const cancel = () => { rec?.cancel(); rec = null; letGo = true; };

    const onDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (rec || starting)) { cancel(); return; }
      const spec = parseShortcut(settings.voiceShortcut);
      if (!spec || !pressed(e, spec)) return;
      e.preventDefault();
      if (e.repeat || rec || starting || anyRecording()) return;
      void begin();
    };
    const onUp = (e: KeyboardEvent) => {
      const spec = parseShortcut(settings.voiceShortcut);
      if (!spec || !released(e, spec)) return;
      if (starting) letGo = true;
      else if (rec) { const r = rec; rec = null; void finish(r); }
    };

    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, []);
  return null;
}
