export class GameLoop {
  private readonly fixedDt: number;
  private accumulator = 0;
  private lastTime = 0;
  private rafId: number | null = null;
  private running = false;
  private paused = false;

  private fpsCounter = 0;
  private fpsTimer = 0;
  public fps = 60;

  constructor(
    private readonly onFixedUpdate: (dt: number) => void,
    private readonly onRender: (alpha: number, renderDt: number) => void,
    tickRate = 60,
  ) {
    this.fixedDt = 1 / tickRate;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  public stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.lastTime = performance.now();
      this.accumulator = 0;
    }
  }

  public isPaused(): boolean {
    return this.paused;
  }

  private readonly frame = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.frame);

    const rawDt = Math.min((now - this.lastTime) / 1000, 0.1);
    this.lastTime = now;

    this.fpsCounter++;
    this.fpsTimer += rawDt;
    if (this.fpsTimer >= 0.5) {
      this.fps = Math.round(this.fpsCounter / this.fpsTimer);
      this.fpsCounter = 0;
      this.fpsTimer = 0;
    }

    if (!this.paused) {
      this.accumulator += rawDt;
      while (this.accumulator >= this.fixedDt) {
        this.onFixedUpdate(this.fixedDt);
        this.accumulator -= this.fixedDt;
      }
    }

    this.onRender(this.accumulator / this.fixedDt, Math.min(rawDt, 0.05));
  };
}
