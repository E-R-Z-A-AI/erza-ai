const POLL_MS = 50;

export function rms(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / (samples.length || 1));
}

// Calls back with the loudness of the stream about every 50 ms; the returned function stops it.
export function watchLevel(stream: MediaStream, onLevel: (rms: number, now: number) => void): () => void {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => { analyser.getFloatTimeDomainData(samples); onLevel(rms(samples), performance.now()); }, POLL_MS);
  return () => { clearInterval(timer); void context.close(); };
}
