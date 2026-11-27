import {
  BASE_POS,
  CELL,
  CRACK_DEPTH,
  CRACK_GROW_TIME,
  CRACK_MAX_DELAY,
  CRACK_MIN_DELAY,
  GRID_H,
  GRID_W,
  HEIGHT_MAX,
  HEIGHT_MIN,
  SLOPE_TOL,
  ZERO_TOL
} from './config';
import type { Rect, TeamId } from './types';
import { clamp, lerp, smoothstep, ValueNoise } from './utils';

export class Terrain {
  readonly w = GRID_W;
  readonly h = GRID_H;
  readonly heights: Float32Array;
  readonly zero: Uint8Array;
  readonly zeroCount: [number, number] = [0, 0];
  /** 0..1 — текущая интенсивность трещины для затемнения рельефа. */
  readonly crack: Float32Array;
  /** Статический рисунок волнистых линий трещин (0..1). */
  readonly crackMask: Float32Array;
  /** Секунды до начала трещин после последнего выравнивания. */
  readonly crackTimer: Float32Array;
  /** 0..1 — насколько линия трещины уже просела. */
  readonly crackGrow: Float32Array;
  /** Уже применённое смещение высоты от трещин. */
  readonly crackApplied: Float32Array;
  readonly seed: number;
  /** Растёт при каждом изменении рельефа — для пересборки навигации. */
  revision = 0;
  /** Растёт только от трещин — чтобы не перестраивать меш каждый кадр. */
  crackRevision = 0;

  private dirty: Rect | null = null;
  private crackDelayNoise: ValueNoise;
  private inCrackUpdate = false;

  constructor(seed: number) {
    this.seed = Math.floor(seed);
    this.heights = new Float32Array(this.w * this.h);
    this.zero = new Uint8Array(this.w * this.h);
    this.crack = new Float32Array(this.w * this.h);
    this.crackMask = new Float32Array(this.w * this.h);
    this.crackTimer = new Float32Array(this.w * this.h);
    this.crackGrow = new Float32Array(this.w * this.h);
    this.crackApplied = new Float32Array(this.w * this.h);
    this.crackDelayNoise = new ValueNoise(this.seed + 515151);
    this.buildCrackMask();
    this.generate();
    this.recomputeAllZero();
    for (let i = 0; i < this.zero.length; i++) {
      if (this.zero[i]) {
        this.crackTimer[i] = this.crackDelayAt(i % this.w, (i / this.w) | 0);
      }
    }
    this.markDirty(0, 0, this.w, this.h);
  }

  /**
   * Рисунок трещин: волнистые линии — нулевые переходы двух полей шума.
   * Это не отдельные декали, а разметка будущего провала в самом рельефе.
   */
  private buildCrackMask(): void {
    const n1 = new ValueNoise(this.seed + 424242);
    const n2 = new ValueNoise(this.seed + 919191);
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const wx = (x + 0.5) * CELL;
        const wy = (y + 0.5) * CELL;
        const a = Math.abs(n1.fbm(wx / 92, wy / 92, 2));
        const b = Math.abs(n2.fbm(wx / 47 + 5.3, wy / 47 - 2.7, 2));
        const bandA = 1 - clamp(a / 0.04, 0, 1);
        const bandB = 1 - clamp(b / 0.03, 0, 1);
        const m = Math.max(bandA, bandB);
        this.crackMask[y * this.w + x] = smoothstep(m);
      }
    }
  }

  /* ------------------------------ generation ----------------------------- */

  private generate(): void {
    const n1 = new ValueNoise(this.seed);
    const n2 = new ValueNoise(this.seed + 1337);
    const n3 = new ValueNoise(this.seed + 7717);

    // Карта зеркальна: обе половины получают одинаковый стартовый рельеф,
    // чтобы экономика зерослоя была честной.
    const halfW = this.w / 2;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < halfW; x++) {
        const wx = (x + 0.5) * CELL;
        const wy = (y + 0.5) * CELL;
        let v = n1.fbm(wx / 245, wy / 245, 3) * 2.35;
        v += n2.fbm(wx / 96, wy / 96, 2) * 0.58;
        v += n3.fbm(wx / 38, wy / 38, 1) * 0.14;
        this.heights[y * this.w + x] = clamp(v, HEIGHT_MIN, HEIGHT_MAX);
      }
      for (let x = halfW; x < this.w; x++) {
        this.heights[y * this.w + x] = this.heights[y * this.w + (this.w - 1 - x)];
      }
    }

    // Стартовые плато под базы: плоско, но не в зерослое —
    // землю всё равно придётся ровнять.
    for (const p of BASE_POS) {
      const radius = 154;
      const inner = 120;
      const cx = p.x / CELL;
      const cy = p.y / CELL;
      const rc = radius / CELL;
      const ic = inner / CELL;
      const x0 = Math.max(0, Math.floor(cx - rc));
      const x1 = Math.min(this.w - 1, Math.ceil(cx + rc));
      const y0 = Math.max(0, Math.floor(cy - rc));
      const y1 = Math.min(this.h - 1, Math.ceil(cy + rc));

      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          const d = Math.hypot(dx, dy);
          if (d > rc) continue;
          const strength = 1 - smoothstep(clamp((d - ic) / (rc - ic), 0, 1));
          const i = y * this.w + x;
          this.heights[i] = lerp(this.heights[i], 0.02, strength);
        }
      }
    }
  }

  /* -------------------------------- queries ------------------------------ */

  idx(cx: number, cy: number): number {
    return cy * this.w + cx;
  }

  inside(cx: number, cy: number): boolean {
    return cx >= 0 && cy >= 0 && cx < this.w && cy < this.h;
  }

  get(cx: number, cy: number): number {
    const x = cx < 0 ? 0 : cx >= this.w ? this.w - 1 : cx;
    const y = cy < 0 ? 0 : cy >= this.h ? this.h - 1 : cy;
    return this.heights[y * this.w + x];
  }

  getWorld(wx: number, wy: number): number {
    return this.get(Math.floor(wx / CELL), Math.floor(wy / CELL));
  }

  /** Плавная высота для движения и снарядов. */
  heightAt(wx: number, wy: number): number {
    const fx = wx / CELL - 0.5;
    const fy = wy / CELL - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const a = this.get(x0, y0);
    const b = this.get(x0 + 1, y0);
    const c = this.get(x0, y0 + 1);
    const d = this.get(x0 + 1, y0 + 1);
    return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
  }

  slopeAt(cx: number, cy: number): number {
    const h = this.get(cx, cy);
    return Math.max(
      Math.abs(this.get(cx - 1, cy) - h),
      Math.abs(this.get(cx + 1, cy) - h),
      Math.abs(this.get(cx, cy - 1) - h),
      Math.abs(this.get(cx, cy + 1) - h)
    );
  }

  /** Градиент по X/Y (в метрах на клетку) — для освещения и скорости. */
  gradientAt(cx: number, cy: number): { gx: number; gy: number } {
    return {
      gx: (this.get(cx + 1, cy) - this.get(cx - 1, cy)) * 0.5,
      gy: (this.get(cx, cy + 1) - this.get(cx, cy - 1)) * 0.5
    };
  }

  zeroAt(cx: number, cy: number): boolean {
    if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) return false;
    return Math.abs(this.get(cx, cy)) <= ZERO_TOL && this.slopeAt(cx, cy) <= SLOPE_TOL;
  }

  halfOfCell(cx: number): TeamId {
    return cx < this.w / 2 ? 0 : 1;
  }

  zeroRatio(owner: TeamId): number {
    const total = (this.w / 2) * this.h;
    return this.zeroCount[owner] / total;
  }

  zeroWorldCell(wx: number, wy: number): boolean {
    return this.zeroAt(Math.floor(wx / CELL), Math.floor(wy / CELL));
  }

  /* ------------------------------- mutations ----------------------------- */

  private crackDelayAt(cx: number, cy: number): number {
    const wx = (cx + 0.5) * CELL;
    const wy = (cy + 0.5) * CELL;
    const n = this.crackDelayNoise.fbm(wx / 260, wy / 260, 2) * 0.5 + 0.5;
    return CRACK_MIN_DELAY + clamp(n, 0, 1) * (CRACK_MAX_DELAY - CRACK_MIN_DELAY);
  }

  private touchCrack(i: number): boolean {
    let restored = false;
    const applied = this.crackApplied[i];
    if (applied !== 0) {
      this.heights[i] = clamp(this.heights[i] - applied, HEIGHT_MIN, HEIGHT_MAX);
      this.crackApplied[i] = 0;
      restored = true;
    }
    this.crack[i] = 0;
    this.crackGrow[i] = 0;
    this.crackTimer[i] = this.crackDelayAt(i % this.w, (i / this.w) | 0);
    return restored;
  }

  /**
   * Постепенное создание волнистых линий провала. Трещины двигают
   * настоящие высоты рельефа, поэтому попадают в общую сетку и освещение.
   */
  updateCracks(dt: number): void {
    this.inCrackUpdate = true;
    for (let i = 0; i < this.zero.length; i++) {
      if (!this.zero[i]) continue;
      const mask = this.crackMask[i];
      if (mask < 0.12) continue;
      if (this.crackTimer[i] > 0) {
        this.crackTimer[i] -= dt;
        continue;
      }
      if (this.crackGrow[i] >= 1) continue;
      const next = Math.min(1, this.crackGrow[i] + dt / CRACK_GROW_TIME);
      this.crackGrow[i] = next;
      const amount = mask * smoothstep(next);
      this.crack[i] = amount;

      const desired = -CRACK_DEPTH * amount;
      const delta = desired - this.crackApplied[i];
      if (Math.abs(delta) < 0.012 && next < 1) continue;
      this.crackApplied[i] = desired;
      const cx = i % this.w;
      const cy = (i / this.w) | 0;
      this.heights[i] = clamp(this.heights[i] + delta, HEIGHT_MIN, HEIGHT_MAX);
      this.markDirty(cx, cy, cx + 1, cy + 1);
      this.refreshZero(cx, cy, cx, cy);
    }
    this.inCrackUpdate = false;
  }

  addCircle(wx: number, wy: number, radius: number, delta: number): number {
    if (radius <= 0 || delta === 0) return 0;
    const r2 = radius * radius;
    const cx = wx / CELL - 0.5;
    const cy = wy / CELL - 0.5;
    const rc = radius / CELL;
    const x0 = Math.max(0, Math.floor(cx - rc));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rc));
    const y0 = Math.max(0, Math.floor(cy - rc));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + rc));
    let changed = 0;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5) * CELL - wx;
        const dy = (y + 0.5) * CELL - wy;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const f = 1 - Math.sqrt(d2) / radius;
        const fall = f * f * (3 - 2 * f);
        const i = y * this.w + x;
        const restored = this.touchCrack(i);
        const h = this.heights[i];
        const nh = clamp(h + delta * fall, HEIGHT_MIN, HEIGHT_MAX);
        if (nh !== h) {
          this.heights[i] = nh;
          changed++;
        } else if (restored) {
          changed++;
        }
      }
    }

    if (changed > 0) {
      this.markDirty(x0, y0, x1 + 1, y1 + 1);
      this.refreshZero(x0, y0, x1, y1);
    }
    return changed;
  }

  /** Тянет клетки к target. Возвращает число изменённых клеток. */
  levelCircle(
    wx: number,
    wy: number,
    radius: number,
    target: number,
    rate: number,
    dt: number
  ): number {
    const stepMax = rate * dt;
    if (stepMax <= 0) return 0;
    const cx = wx / CELL - 0.5;
    const cy = wy / CELL - 0.5;
    const rc = radius / CELL;
    const x0 = Math.max(0, Math.floor(cx - rc));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rc));
    const y0 = Math.max(0, Math.floor(cy - rc));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + rc));
    const r2 = radius * radius;
    let changed = 0;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5) * CELL - wx;
        const dy = (y + 0.5) * CELL - wy;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const f = 0.18 + 0.82 * (1 - Math.sqrt(d2) / radius);
        const step = stepMax * f;
        const i = y * this.w + x;
        const restored = this.touchCrack(i);
        const h = this.heights[i];
        const diff = target - h;
        if (Math.abs(diff) < 0.0001) {
          if (restored) changed++;
          continue;
        }
        const nh =
          Math.abs(diff) <= step ? target : h + Math.sign(diff) * step;
        this.heights[i] = clamp(nh, HEIGHT_MIN, HEIGHT_MAX);
        changed++;
      }
    }

    if (changed > 0) {
      this.markDirty(x0, y0, x1 + 1, y1 + 1);
      this.refreshZero(x0, y0, x1, y1);
    }
    return changed;
  }

  average(wx: number, wy: number, radius: number): number {
    const cx = wx / CELL - 0.5;
    const cy = wy / CELL - 0.5;
    const rc = radius / CELL;
    const x0 = Math.max(0, Math.floor(cx - rc));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rc));
    const y0 = Math.max(0, Math.floor(cy - rc));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + rc));
    const r2 = radius * radius;
    let sum = 0;
    let n = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5) * CELL - wx;
        const dy = (y + 0.5) * CELL - wy;
        if (dx * dx + dy * dy > r2) continue;
        sum += this.heights[y * this.w + x];
        n++;
      }
    }
    return n > 0 ? sum / n : this.heightAt(wx, wy);
  }

  deviation(wx: number, wy: number, radius: number, target: number): number {
    const cx = wx / CELL - 0.5;
    const cy = wy / CELL - 0.5;
    const rc = radius / CELL;
    const x0 = Math.max(0, Math.floor(cx - rc));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rc));
    const y0 = Math.max(0, Math.floor(cy - rc));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + rc));
    const r2 = radius * radius;
    let max = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5) * CELL - wx;
        const dy = (y + 0.5) * CELL - wy;
        if (dx * dx + dy * dy > r2) continue;
        const d = Math.abs(this.heights[y * this.w + x] - target);
        if (d > max) max = d;
      }
    }
    return max;
  }

  /* ------------------------------ zero layer ----------------------------- */

  private recomputeAllZero(): void {
    this.zeroCount[0] = 0;
    this.zeroCount[1] = 0;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const z = this.zeroAt(x, y) ? 1 : 0;
        this.zero[y * this.w + x] = z;
        if (z) this.zeroCount[x < this.w / 2 ? 0 : 1]++;
      }
    }
  }

  private refreshZero(x0: number, y0: number, x1: number, y1: number): void {
    const ax0 = Math.max(0, x0 - 1);
    const ay0 = Math.max(0, y0 - 1);
    const ax1 = Math.min(this.w - 1, x1 + 1);
    const ay1 = Math.min(this.h - 1, y1 + 1);
    for (let y = ay0; y <= ay1; y++) {
      for (let x = ax0; x <= ax1; x++) {
        const i = y * this.w + x;
        const z = this.zeroAt(x, y) ? 1 : 0;
        if (this.zero[i] !== z) {
          this.zero[i] = z;
          const half = x < this.w / 2 ? 0 : 1;
          this.zeroCount[half] += z ? 1 : -1;
        }
      }
    }
  }

  markDirty(x0: number, y0: number, x1: number, y1: number): void {
    const ax0 = Math.max(0, Math.floor(x0));
    const ay0 = Math.max(0, Math.floor(y0));
    const ax1 = Math.min(this.w, Math.ceil(x1));
    const ay1 = Math.min(this.h, Math.ceil(y1));
    if (ax1 <= ax0 || ay1 <= ay0) return;
    this.revision++;
    if (this.inCrackUpdate) this.crackRevision++;
    if (!this.dirty) {
      this.dirty = { x0: ax0, y0: ay0, x1: ax1, y1: ay1 };
    } else {
      this.dirty.x0 = Math.min(this.dirty.x0, ax0);
      this.dirty.y0 = Math.min(this.dirty.y0, ay0);
      this.dirty.x1 = Math.max(this.dirty.x1, ax1);
      this.dirty.y1 = Math.max(this.dirty.y1, ay1);
    }
  }

  takeDirty(): Rect | null {
    const d = this.dirty;
    this.dirty = null;
    return d;
  }
}
