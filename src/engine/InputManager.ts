export interface MoveVector {
  x: number;
  z: number;
}

export interface JoystickVisualState {
  active: boolean;
  originX: number;
  originY: number;
  knobX: number;
  knobY: number;
}

/**
 * 데스크톱(WASD/방향키/Space/ESC) + 모바일(자유 플로팅 드래그 조이스틱 + 멀티터치 DASH 버튼) 통합 입력 매니저.
 * - 화면 어디서든 드래그 시작 → 그 지점에 플로팅 조이스틱 생성
 * - 최대 반경 초과 드래그 시 중심이 부드럽게 따라오는 Floating Follow 적용(방향 전환 즉각 반응)
 * - pointerId 단위 추적로 이동(왼손)과 DASH 버튼(오른손) 동시 멀티터치 완벽 지원
 */
export class InputManager {
  private readonly keys = new Set<string>();
  private dashQueued = false;
  private pauseQueued = false;
  private choiceQueued: number | null = null;
  public modalOpen = false;

  // 플로팅 드래그 조이스틱 상태
  private activePointerId: number | null = null;
  private originX = 0;
  private originY = 0;
  private knobX = 0;
  private knobY = 0;
  private dragVecX = 0;
  private dragVecZ = 0;
  private readonly maxDragRadius = 54;
  private readonly deadZone = 7;

  private readonly touchZone: HTMLElement | null;
  private readonly joyBaseEl: HTMLElement | null;
  private readonly joyKnobEl: HTMLElement | null;

  constructor(options?: {
    touchZone?: HTMLElement | null;
    joyBaseEl?: HTMLElement | null;
    joyKnobEl?: HTMLElement | null;
    dashBtnEl?: HTMLElement | null;
  }) {
    this.touchZone = options?.touchZone ?? null;
    this.joyBaseEl = options?.joyBaseEl ?? null;
    this.joyKnobEl = options?.joyKnobEl ?? null;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    if (this.touchZone) {
      this.touchZone.addEventListener('pointerdown', this.onPointerDown);
      window.addEventListener('pointermove', this.onPointerMove, { passive: false });
      window.addEventListener('pointerup', this.onPointerUp);
      window.addEventListener('pointercancel', this.onPointerUp);
    }

    if (options?.dashBtnEl) {
      options.dashBtnEl.addEventListener('pointerdown', this.onDashButtonDown);
    }
  }

  private readonly onDashButtonDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    if (!this.modalOpen) {
      this.dashQueued = true;
    }
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.modalOpen) return;
    // 이미 드래그 포인터가 잡혀있으면 무시 (멀티터치 시 첫 이동 손가락 유지)
    if (this.activePointerId !== null) return;
    // 데스크톱 마우스의 경우 좌클릭만 허용
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.preventDefault();
    this.activePointerId = e.pointerId;
    this.originX = e.clientX;
    this.originY = e.clientY;
    this.knobX = e.clientX;
    this.knobY = e.clientY;
    this.dragVecX = 0;
    this.dragVecZ = 0;
    this.syncJoystickDom();
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.activePointerId === null || e.pointerId !== this.activePointerId) return;
    if (this.modalOpen) {
      this.resetDrag();
      return;
    }

    e.preventDefault();
    const rawDx = e.clientX - this.originX;
    const rawDy = e.clientY - this.originY;
    const dist = Math.hypot(rawDx, rawDy);

    if (dist <= this.deadZone) {
      this.knobX = e.clientX;
      this.knobY = e.clientY;
      this.dragVecX = 0;
      this.dragVecZ = 0;
    } else {
      const nx = rawDx / dist;
      const ny = rawDy / dist;

      // Floating Follow: 최대 반경을 벗어나면 조이스틱 중심이 손가락을 따라와 180도 급선회 즉시 반응
      if (dist > this.maxDragRadius) {
        const overflow = dist - this.maxDragRadius;
        this.originX += nx * overflow * 0.85;
        this.originY += ny * overflow * 0.85;
      }

      const clampedDist = Math.min(dist, this.maxDragRadius);
      this.knobX = this.originX + nx * clampedDist;
      this.knobY = this.originY + ny * clampedDist;

      // 아날로그 감도 (살짝 밀면 천천히, 끝까지 밀면 100% 속도)
      const strength = Math.min(1, (clampedDist - this.deadZone) / (this.maxDragRadius - this.deadZone));
      this.dragVecX = nx * strength;
      this.dragVecZ = ny * strength;
    }

    this.syncJoystickDom();
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (this.activePointerId === null || e.pointerId !== this.activePointerId) return;
    this.resetDrag();
  };

  private resetDrag(): void {
    this.activePointerId = null;
    this.dragVecX = 0;
    this.dragVecZ = 0;
    this.syncJoystickDom();
  }

  private syncJoystickDom(): void {
    if (!this.joyBaseEl || !this.joyKnobEl) return;
    if (this.activePointerId === null) {
      this.joyBaseEl.classList.remove('active');
      return;
    }
    this.joyBaseEl.classList.add('active');
    this.joyBaseEl.style.transform = `translate3d(${this.originX}px, ${this.originY}px, 0)`;
    const relX = this.knobX - this.originX;
    const relY = this.knobY - this.originY;
    this.joyKnobEl.style.transform = `translate3d(${relX}px, ${relY}px, 0)`;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;

    if (code === 'Escape' || code === 'KeyP') {
      e.preventDefault();
      if (!this.keys.has(code)) {
        this.pauseQueued = true;
      }
      this.keys.add(code);
      return;
    }

    if (this.modalOpen) {
      if (code === 'Digit1') this.choiceQueued = 0;
      else if (code === 'Digit2') this.choiceQueued = 1;
      else if (code === 'Digit3') this.choiceQueued = 2;
      return;
    }

    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (!this.keys.has(code)) {
      if (code === 'Space' || code === 'ShiftLeft' || code === 'ShiftRight') {
        this.dashQueued = true;
      }
    }
    this.keys.add(code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.clear();
  };

  public clear(): void {
    this.keys.clear();
    this.dashQueued = false;
    this.choiceQueued = null;
    this.resetDrag();
  }

  public getMoveVector(): MoveVector {
    // 터치/드래그 입력이 활성 상태면 우선 적용
    if (this.activePointerId !== null) {
      return { x: this.dragVecX, z: this.dragVecZ };
    }

    let x = 0;
    let z = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) z -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) z += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;

    const len = Math.hypot(x, z);
    if (len > 0) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  public getJoystickState(): JoystickVisualState {
    return {
      active: this.activePointerId !== null,
      originX: this.originX,
      originY: this.originY,
      knobX: this.knobX,
      knobY: this.knobY,
    };
  }

  public triggerExternalDash(): void {
    if (!this.modalOpen) this.dashQueued = true;
  }

  public triggerExternalPause(): void {
    this.pauseQueued = true;
  }

  public consumeDash(): boolean {
    const triggered = this.dashQueued;
    this.dashQueued = false;
    return triggered;
  }

  public consumePause(): boolean {
    const triggered = this.pauseQueued;
    this.pauseQueued = false;
    return triggered;
  }

  public consumeChoice(): number | null {
    const c = this.choiceQueued;
    this.choiceQueued = null;
    return c;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    if (this.touchZone) {
      this.touchZone.removeEventListener('pointerdown', this.onPointerDown);
      window.removeEventListener('pointermove', this.onPointerMove);
      window.removeEventListener('pointerup', this.onPointerUp);
      window.removeEventListener('pointercancel', this.onPointerUp);
    }
  }
}
