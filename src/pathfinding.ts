import { CELL } from './config';
import type { Vec } from './types';

interface HeapNode {
  i: number;
  f: number;
}

class MinHeap {
  private a: HeapNode[] = [];

  get size(): number {
    return this.a.length;
  }

  push(node: HeapNode): void {
    const a = this.a;
    a.push(node);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      const t = a[p];
      a[p] = a[i];
      a[i] = t;
      i = p;
    }
  }

  pop(): HeapNode {
    const a = this.a;
    const top = a[0];
    const last = a.pop() as HeapNode;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        const t = a[m];
        a[m] = a[i];
        a[i] = t;
        i = m;
      }
    }
    return top;
  }
}

const DIRS: Array<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2]
];

function nearestFree(
  blocked: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number
): number {
  if (cx < 0) cx = 0;
  if (cy < 0) cy = 0;
  if (cx >= w) cx = w - 1;
  if (cy >= h) cy = h - 1;
  if (!blocked[cy * w + cx]) return cy * w + cx;
  for (let r = 1; r <= 10; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        if (!blocked[y * w + x]) return y * w + x;
      }
    }
  }
  return -1;
}

/**
 * A* по сетке зданий. Препятствия — только постройки;
 * рельеф проходим, но влияет на скорость.
 */
export function findPath(
  blocked: Uint8Array,
  w: number,
  h: number,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  maxExpand = 40000
): Vec[] | null {
  let s = nearestFree(blocked, w, h, sx, sy);
  let t = nearestFree(blocked, w, h, tx, ty);
  if (s < 0 || t < 0) return null;
  if (s === t) {
    return [{ x: (tx + 0.5) * CELL, y: (ty + 0.5) * CELL }];
  }

  const n = w * h;
  const g = new Float32Array(n);
  g.fill(Infinity);
  const came = new Int32Array(n);
  came.fill(-1);
  const closed = new Uint8Array(n);
  const open = new MinHeap();

  const hx = t % w;
  const hy = (t / w) | 0;

  g[s] = 0;
  open.push({ i: s, f: 0 });

  let expanded = 0;
  let found = false;

  while (open.size > 0 && expanded < maxExpand) {
    const cur = open.pop();
    if (closed[cur.i]) continue;
    if (cur.i === t) {
      found = true;
      break;
    }
    closed[cur.i] = 1;
    expanded++;

    const cx = cur.i % w;
    const cy = (cur.i / w) | 0;

    for (const [dx, dy, cost] of DIRS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const ni = ny * w + nx;
      if (blocked[ni] || closed[ni]) continue;
      if (dx !== 0 && dy !== 0) {
        if (blocked[cy * w + nx] || blocked[ny * w + cx]) continue;
      }
      const ng = g[cur.i] + cost;
      if (ng < g[ni]) {
        g[ni] = ng;
        came[ni] = cur.i;
        const dx2 = Math.abs(nx - hx);
        const dy2 = Math.abs(ny - hy);
        const hEst = dx2 + dy2 + (Math.SQRT2 - 2) * Math.min(dx2, dy2);
        open.push({ i: ni, f: ng + hEst });
      }
    }
  }

  if (!found) return null;

  const cells: number[] = [];
  let cur = t;
  while (cur !== s && cur >= 0) {
    cells.push(cur);
    cur = came[cur];
  }
  cells.reverse();

  const out: Vec[] = [];
  for (const c of cells) {
    out.push({ x: ((c % w) + 0.5) * CELL, y: (((c / w) | 0) + 0.5) * CELL });
  }
  return out;
}

/** Свободна ли прямая между точками (с запасом под радиус юнита). */
export function lineClear(
  blocked: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  const ax = x0 / CELL - 0.5;
  const ay = y0 / CELL - 0.5;
  const bx = x1 / CELL - 0.5;
  const by = y1 / CELL - 0.5;
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(len / 0.35));
  const offsets: Array<[number, number]> = [
    [0, 0],
    [0.65, 0],
    [-0.65, 0],
    [0, 0.65],
    [0, -0.65]
  ];
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const px = ax + dx * t;
    const py = ay + dy * t;
    for (const [ox, oy] of offsets) {
      const cx = Math.floor(px + ox);
      const cy = Math.floor(py + oy);
      if (cx < 0 || cy < 0 || cx >= w || cy >= h) return false;
      if (blocked[cy * w + cx]) return false;
    }
  }
  return true;
}
