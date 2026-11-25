// Speaks the sentences with local Piper voices, transcribes them with each whisper.cpp setup, and prints WER and CER.
// Run: node scripts/voice-bench.ts   (BENCH_* variables below override paths; BENCH_ONLY=a,b filters candidates; BENCH_SHOW=1 prints each transcript)
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cer, latinKept, runs, wer } from './voice-bench-metrics.ts';

const env = process.env;
const TOOLS = env.BENCH_TOOLS ?? 'E:\\tools';
const PIPER = env.BENCH_PIPER ?? path.join(TOOLS, 'piper', 'piper', 'piper.exe');
const VOICE = { ar: env.BENCH_VOICE_AR ?? path.join(TOOLS, 'piper', 'ar_JO-kareem-medium.onnx'), en: env.BENCH_VOICE_EN ?? path.join(TOOLS, 'piper', 'en_US-lessac-medium.onnx') };
const WHISPER = env.BENCH_WHISPER ?? path.join(TOOLS, 'whisper.cpp', 'bin', 'Release', 'whisper-server.exe');
const MODELS = env.BENCH_MODELS ?? path.join(TOOLS, 'whisper.cpp', 'models');
const VAD_MODEL = env.BENCH_VAD_MODEL ?? path.join(MODELS, 'ggml-silero-v5.1.2.bin');
const PORT = Number(env.BENCH_PORT ?? 8191);
const WORK = env.BENCH_DIR ?? path.join(os.tmpdir(), 'erza-voice-bench');
const PAD_MS = Number(env.BENCH_PAD_MS ?? 1000);
const PROMPT = env.BENCH_PROMPT ?? 'تمام، اعمل commit وبعدين push على الـ branch. شغّل الـ worktree من ERZA، وخلّي Claude أو Codex يراجع الـ git diff.';
const SENTENCES: string[] = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'voice-bench-sentences.json'), 'utf8'));
const RATE = 16_000;

interface Candidate { name: string; model: string; vad: boolean; language: string; prompt: boolean }
const TURBO = 'ggml-large-v3-turbo-q5_0.bin';
const LARGE = 'ggml-large-v3-q5_0.bin';
const CANDIDATES: Candidate[] = [
  { name: 'turbo-q5 ar no-prompt', model: TURBO, vad: false, language: 'ar', prompt: false },
  { name: 'turbo-q5 ar prompt', model: TURBO, vad: false, language: 'ar', prompt: true },
  { name: 'turbo-q5 auto prompt', model: TURBO, vad: false, language: 'auto', prompt: true },
  { name: 'turbo-q5 ar prompt+vad', model: TURBO, vad: true, language: 'ar', prompt: true },
  { name: 'large-q5 ar no-prompt', model: LARGE, vad: false, language: 'ar', prompt: false },
  { name: 'large-q5 ar prompt', model: LARGE, vad: false, language: 'ar', prompt: true },
  { name: 'large-q5 ar prompt+vad', model: LARGE, vad: true, language: 'ar', prompt: true },
];

function pcmOf(wav: Buffer): Int16Array {
  let at = 12;
  while (at + 8 <= wav.length) {
    const id = wav.toString('ascii', at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    if (id === 'data') {
      const start = wav.byteOffset + at + 8;
      return new Int16Array(wav.buffer.slice(start, start + (Math.min(size, wav.length - at - 8) & ~1)));
    }
    at += 8 + size;
  }
  throw new Error('no data chunk');
}

function resample(pcm: Int16Array, from: number): Int16Array {
  const out = new Int16Array(Math.floor((pcm.length * RATE) / from));
  for (let i = 0; i < out.length; i++) {
    const pos = (i * from) / RATE, a = Math.floor(pos), f = pos - a;
    out[i] = Math.round((pcm[a] ?? 0) * (1 - f) + (pcm[a + 1] ?? pcm[a] ?? 0) * f);
  }
  return out;
}

function wavOf(pcm: Int16Array): Buffer {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length * 2, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(pcm.length * 2, 40);
  return Buffer.concat([head, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]);
}

function say(text: string, lang: 'ar' | 'en'): Int16Array {
  const out = path.join(WORK, `piece-${Math.random().toString(36).slice(2)}.wav`);
  execFileSync(PIPER, ['--model', VOICE[lang], '--output_file', out], { input: `${text}\n`, cwd: path.dirname(PIPER), stdio: ['pipe', 'ignore', 'ignore'] });
  const wav = fs.readFileSync(out);
  fs.rmSync(out);
  return resample(pcmOf(wav), wav.readUInt32LE(24));
}

function synth(): string[] {
  fs.mkdirSync(WORK, { recursive: true });
  const silence = new Int16Array((RATE * PAD_MS) / 1000);
  const gap = new Int16Array(RATE * 0.12);
  return SENTENCES.map((s, i) => {
    const file = path.join(WORK, `s${String(i).padStart(2, '0')}.wav`);
    if (!fs.existsSync(file)) {
      const all = [silence, ...runs(s).flatMap((r) => [say(r.text, r.lang), gap]), silence];
      const pcm = new Int16Array(all.reduce((n, p) => n + p.length, 0));
      all.reduce((at, p) => { pcm.set(p, at); return at + p.length; }, 0);
      fs.writeFileSync(file, wavOf(pcm));
    }
    return file;
  });
}

async function launch(model: string, vad: boolean): Promise<ChildProcess> {
  const args = ['-m', path.join(MODELS, model), '--host', '127.0.0.1', '--port', String(PORT), ...(vad ? ['--vad', '-vm', VAD_MODEL] : [])];
  const child = spawn(WHISPER, args, { cwd: path.dirname(WHISPER), stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 240; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) return child; } catch { /* still loading */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error(`whisper-server did not start for ${model}`);
}

async function transcribe(file: string, c: Candidate): Promise<{ text: string; ms: number }> {
  const form = new FormData();
  form.set('file', new Blob([fs.readFileSync(file)], { type: 'audio/wav' }), path.basename(file));
  form.set('response_format', 'json');
  form.set('temperature', '0');
  form.set('language', c.language);
  if (c.prompt) form.set('prompt', PROMPT);
  const started = performance.now();
  const body = await (await fetch(`http://127.0.0.1:${PORT}/inference`, { method: 'POST', body: form })).json() as { text?: string };
  return { text: (body.text ?? '').replace(/\s+/g, ' ').trim(), ms: performance.now() - started };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

const files = synth().slice(0, Number(env.BENCH_LIMIT ?? SENTENCES.length));
const only = env.BENCH_ONLY?.split(',');
const rows: string[] = [];
let live: ChildProcess | null = null;
let liveKey = '';
try {
  for (const c of CANDIDATES.filter((x) => !only || only.some((o) => x.name.includes(o)))) {
    if (!fs.existsSync(path.join(MODELS, c.model))) { rows.push(`${c.name.padEnd(26)} skipped: ${c.model} is not downloaded`); continue; }
    const key = `${c.model}|${c.vad}`;
    if (key !== liveKey) { live?.kill(); live = await launch(c.model, c.vad); liveKey = key; await transcribe(files[0], c); }
    const w: number[] = [], ch: number[] = [], ms: number[] = [];
    let kept = 0, total = 0;
    for (const [i, f] of files.entries()) {
      const r = await transcribe(f, c);
      w.push(wer(SENTENCES[i], r.text)); ch.push(cer(SENTENCES[i], r.text)); ms.push(r.ms);
      const l = latinKept(SENTENCES[i], r.text); kept += l.kept; total += l.total;
      if (env.BENCH_SHOW) console.log(`${c.name} | ${SENTENCES[i]}\n  -> ${r.text}`);
    }
    rows.push(`${c.name.padEnd(26)} WER ${(mean(w) * 100).toFixed(1).padStart(5)}%  CER ${(mean(ch) * 100).toFixed(1).padStart(5)}%  Latin kept ${kept}/${total}  ${Math.round(mean(ms))} ms/sentence`);
  }
} finally { live?.kill(); }
console.log(`\n${SENTENCES.length} synthetic sentences (Piper ar_JO + en_US voices, ${PAD_MS} ms of silence each side)\n${rows.join('\n')}`);
