// A timed check that runs only after something happened (poke) or after idleMs without one; idleMs 0 lets every tick through.
export class IdleGate {
  private dirty = true;
  private at = 0;
  private readonly idleMs: number;

  constructor(idleMs: number) { this.idleMs = idleMs; }

  poke(): void { this.dirty = true; }

  due(): boolean {
    if (this.idleMs > 0 && !this.dirty && Date.now() - this.at < this.idleMs) return false;
    this.dirty = false;
    this.at = Date.now();
    return true;
  }
}
