const WHISPER_RATE = 16_000;

function encode(samples: Float32Array): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, WHISPER_RATE, true); view.setUint32(28, WHISPER_RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([view], { type: 'audio/wav' });
}

// whisper.cpp reads wav, not the browser's webm: decoded here so no converter has to be installed. The original goes on when decoding fails.
export async function toWav(audio: Blob): Promise<Blob> {
  try {
    const ctx = new AudioContext();
    const decoded = await ctx.decodeAudioData(await audio.arrayBuffer());
    void ctx.close();
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * WHISPER_RATE)), WHISPER_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    return encode((await offline.startRendering()).getChannelData(0));
  } catch { return audio; }
}
