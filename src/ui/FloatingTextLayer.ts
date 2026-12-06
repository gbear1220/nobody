import * as THREE from 'three';

interface FloatingLabel {
  active: boolean;
  wx: number;
  wy: number;
  wz: number;
  text: string;
  color: string;
  size: number;
  life: number;
  maxLife: number;
  riseSpeed: number;
  driftX: number;
}

/**
 * DOM 리플로우가 전혀 없는 2D <canvas> 플로팅 전투 피드백 레이어 (32슬롯 무할당 풀).
 * - 'CRIT!', '당구!', '막음!', '반사!!', '갑옷 파쇄!', '결속 파괴!' 등 촉감 있는 전투 콜아웃 표시
 */
export class FloatingTextLayer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly pool: FloatingLabel[] = [];
  private cursor = 0;
  private readonly projVec = new THREE.Vector3();
  private width = 1;
  private height = 1;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D context unavailable for fx-canvas');
    }
    this.ctx = ctx;

    for (let i = 0; i < 56; i++) {
      this.pool.push({
        active: false,
        wx: 0,
        wy: 0,
        wz: 0,
        text: '',
        color: '#ffffff',
        size: 16,
        life: 0,
        maxLife: 0.65,
        riseSpeed: 1.8,
        driftX: 0,
      });
    }

    this.resize();
    window.addEventListener('resize', this.resize);
    window.addEventListener('orientationchange', this.resize);
    window.visualViewport?.addEventListener('resize', this.resize);
  }

  private readonly resize = (): void => {
    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  };

  public spawn(
    wx: number,
    wy: number,
    wz: number,
    text: string,
    color = '#ffffff',
    size = 16,
    duration = 0.68,
  ): void {
    const slot = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.pool.length;
    slot.active = true;
    slot.wx = wx + (Math.random() - 0.5) * 0.35;
    slot.wy = wy;
    slot.wz = wz + (Math.random() - 0.5) * 0.25;
    slot.text = text;
    slot.color = color;
    slot.size = size;
    slot.life = duration;
    slot.maxLife = duration;
    slot.riseSpeed = 1.65 + Math.random() * 0.45;
    slot.driftX = (Math.random() - 0.5) * 24;
  }

  public updateAndRender(dt: number, camera: THREE.Camera): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    let hasAny = false;
    for (let i = 0; i < this.pool.length; i++) {
      if (this.pool[i].active) {
        hasAny = true;
        break;
      }
    }
    if (!hasAny) return;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    for (let i = 0; i < this.pool.length; i++) {
      const item = this.pool[i];
      if (!item.active) continue;

      item.life -= dt;
      if (item.life <= 0) {
        item.active = false;
        continue;
      }

      const progress = 1 - item.life / item.maxLife;
      item.wy += item.riseSpeed * dt;

      this.projVec.set(item.wx, item.wy, item.wz).project(camera);
      if (this.projVec.z > 1) continue;

      const sx = (this.projVec.x * 0.5 + 0.5) * this.width + item.driftX * progress;
      const sy = (-this.projVec.y * 0.5 + 0.5) * this.height;

      // 젤리 팝인 스케일 + 후반 부드러운 페이드 아웃
      const pop =
        progress < 0.18
          ? 0.6 + (progress / 0.18) * 0.62
          : progress < 0.32
            ? 1.22 - ((progress - 0.18) / 0.14) * 0.22
            : 1.0;
      const alpha = progress > 0.65 ? Math.max(0, (1 - progress) / 0.35) : 1.0;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(sx, sy);
      ctx.scale(pop, pop);
      ctx.font = `900 ${item.size}px 'Pretendard', system-ui, sans-serif`;
      ctx.lineWidth = Math.max(4.2, item.size * 0.28);
      ctx.strokeStyle = '#1b1429';
      ctx.strokeText(item.text, 0, 0);
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, 0, 0);
      ctx.restore();
    }
  }

  public reset(): void {
    this.cursor = 0;
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].active = false;
    }
    this.ctx.clearRect(0, 0, this.width, this.height);
  }
}
