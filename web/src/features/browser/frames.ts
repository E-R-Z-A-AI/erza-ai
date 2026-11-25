export interface Frame { tabId: string; seq: number; width: number; height: number; jpeg: string }

// One frame is drawn at a time; a frame that arrives meanwhile replaces any still waiting, and an older one is dropped.
export class FrameGate {
  private waiting: Frame | null = null;
  private busy = false;
  private last = 0;
  private readonly draw: (f: Frame) => Promise<void>;
  constructor(draw: (f: Frame) => Promise<void>) { this.draw = draw; }

  offer(f: Frame): void {
    if (f.seq <= this.last || (this.waiting && f.seq <= this.waiting.seq)) return;
    this.waiting = f;
    if (!this.busy) void this.pump();
  }

  private async pump(): Promise<void> {
    this.busy = true;
    try {
      while (this.waiting) {
        const f = this.waiting;
        this.waiting = null;
        if (f.seq <= this.last) continue;
        this.last = f.seq;
        await this.draw(f).catch(() => undefined);
      }
    } finally { this.busy = false; }
  }
}

// The CSP allows data: but not blob: images, so the JPEG is decoded to a bitmap and painted on a canvas.
export async function paint(canvas: HTMLCanvasElement, f: Frame): Promise<void> {
  const bytes = Uint8Array.from(atob(f.jpeg), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  try {
    if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) { canvas.width = bitmap.width; canvas.height = bitmap.height; }
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  } finally { bitmap.close(); }
}
