import {
  BASE_POS,
  CELL,
  GRID_H,
  GRID_W,
  MID_X,
  TEAMS,
  UNITS,
  WORLD_H,
  WORLD_W
} from './config';
import type { Game } from './game';
import type { Building, Rect, Unit } from './types';
import { clamp, lerp } from './utils';

const LIGHT_X = -0.52;
const LIGHT_Y = -0.58;
const LIGHT_Z = 0.63;

interface DragBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  game: Game;

  w = 800;
  h = 600;
  dpr = 1;

  dragBox: DragBox | null = null;

  private terrainCanvas: HTMLCanvasElement;
  private tctx: CanvasRenderingContext2D;
  private terrainRef: unknown = null;

  constructor(canvas: HTMLCanvasElement, game: Game) {
    this.canvas = canvas;
    this.game = game;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.terrainCanvas = document.createElement('canvas');
    this.terrainCanvas.width = WORLD_W;
    this.terrainCanvas.height = WORLD_H;
    const tctx = this.terrainCanvas.getContext('2d');
    if (!tctx) throw new Error('Canvas 2D context unavailable');
    this.tctx = tctx;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  onGameReset(): void {
    this.terrainRef = null;
    this.ensureTerrain();
    this.fitCamera();
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    this.clampCamera();
  }

  fitCamera(): void {
    const fit = Math.min(this.w / WORLD_W, this.h / WORLD_H) * 0.92;
    this.game.camera.zoom = clamp(fit * 1.45, 0.85, 1.2);
    this.game.camera.x = BASE_POS[0].x + 210;
    this.game.camera.y = WORLD_H / 2;
    this.clampCamera();
  }

  clampCamera(): void {
    const cam = this.game.camera;
    const halfW = this.w / (2 * cam.zoom);
    const halfH = this.h / (2 * cam.zoom);
    const margin = 90;
    if (WORLD_W <= halfW * 2) {
      cam.x = WORLD_W / 2;
    } else {
      cam.x = clamp(cam.x, halfW - margin, WORLD_W - halfW + margin);
    }
    if (WORLD_H <= halfH * 2) {
      cam.y = WORLD_H / 2;
    } else {
      cam.y = clamp(cam.y, halfH - margin, WORLD_H - halfH + margin);
    }
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const cam = this.game.camera;
    return {
      x: (sx - this.w / 2) / cam.zoom + cam.x,
      y: (sy - this.h / 2) / cam.zoom + cam.y
    };
  }

  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    const cam = this.game.camera;
    return {
      x: (wx - cam.x) * cam.zoom + this.w / 2,
      y: (wy - cam.y) * cam.zoom + this.h / 2
    };
  }

  private ensureTerrain(): void {
    if (this.terrainRef === this.game.terrain) return;
    this.terrainRef = this.game.terrain;
    this.tctx.clearRect(0, 0, WORLD_W, WORLD_H);
    this.game.terrain.markDirty(0, 0, GRID_W, GRID_H);
  }

  /* --------------------------------- draw -------------------------------- */

  draw(): void {
    const { ctx, game } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#050a0b';
    ctx.fillRect(0, 0, this.w, this.h);

    this.clampCamera();
    this.ensureTerrain();
    this.redrawTerrain();

    const cam = game.camera;
    const shakeX = game.shake > 0 ? (Math.random() - 0.5) * game.shake : 0;
    const shakeY = game.shake > 0 ? (Math.random() - 0.5) * game.shake : 0;

    ctx.save();
    ctx.translate(this.w / 2 - (cam.x + shakeX) * cam.zoom, this.h / 2 - (cam.y + shakeY) * cam.zoom);
    ctx.scale(cam.zoom, cam.zoom);

    ctx.imageSmoothingEnabled = cam.zoom < 1.3;
    ctx.drawImage(this.terrainCanvas, 0, 0);

    this.drawBoundary();
    this.drawMarkers();
    this.drawBuildings();
    this.drawWorkTargets();
    this.drawUnits();
    this.drawProjectiles();
    this.drawParticles();
    this.drawPlacement();

    ctx.restore();

    this.drawScreenOverlays();
  }

  private redrawTerrain(): void {
    const dirty = this.game.terrain.takeDirty();
    if (!dirty) return;
    this.paintTerrain(dirty);
  }

  private paintTerrain(rect: Rect): void {
    const t = this.game.terrain;
    const c = this.tctx;
    const x0 = Math.max(0, rect.x0);
    const y0 = Math.max(0, rect.y0);
    const x1 = Math.min(GRID_W, rect.x1);
    const y1 = Math.min(GRID_H, rect.y1);

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const h = t.get(x, y);
        const g = t.gradientAt(x, y);
        const nx = -g.gx * 2.1;
        const ny = -g.gy * 2.1;
        const inv = 1 / Math.hypot(nx, ny, 1);
        const dot = (nx * LIGHT_X + ny * LIGHT_Y + LIGHT_Z) * inv;
        const shade = clamp(0.64 + 0.7 * dot, 0.34, 1.6);

        let r: number;
        let gg: number;
        let b: number;
        if (h <= 0) {
          const u = clamp((h + 2.2) / 2.2, 0, 1);
          r = lerp(8, 38, u);
          gg = lerp(14, 53, u);
          b = lerp(19, 48, u);
        } else {
          const u = clamp(h / 2.2, 0, 1);
          r = lerp(38, 134, u);
          gg = lerp(53, 134, u);
          b = lerp(48, 110, u);
        }

        const tint = x < GRID_W / 2 ? [0.94, 1.045, 1.01] : [1.08, 0.95, 0.91];
        r = clamp(r * shade * tint[0], 0, 255);
        gg = clamp(gg * shade * tint[1], 0, 255);
        b = clamp(b * shade * tint[2], 0, 255);

        if (t.zero[y * GRID_W + x]) {
          const team = x < GRID_W / 2 ? 0 : 1;
          // поле зерослоя подсвечивается цветом фракции
          if (team === 0) {
            r = lerp(r, 50, 0.26);
            gg = lerp(gg, 188, 0.24);
            b = lerp(b, 158, 0.23);
          } else {
            r = lerp(r, 235, 0.24);
            gg = lerp(gg, 112, 0.22);
            b = lerp(b, 76, 0.2);
          }
        }

        c.fillStyle = `rgb(${r | 0},${gg | 0},${b | 0})`;
        c.fillRect(x * CELL, y * CELL, CELL, CELL);

        if (t.zero[y * GRID_W + x]) {
          const team = x < GRID_W / 2 ? 0 : 1;
          c.fillStyle = `rgba(${TEAMS[team].rgb},0.18)`;
          c.fillRect(x * CELL + 2, y * CELL + 2, CELL - 4, CELL - 4);
          c.fillStyle = `rgba(${TEAMS[team].rgb},0.85)`;
          c.fillRect(x * CELL + CELL / 2 - 1, y * CELL + CELL / 2 - 1, 2, 2);
        }
      }
    }

    // контурные линии рельефа
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(0,0,0,0.26)';
    c.beginPath();
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const h = t.get(x, y);
        const lvl = Math.round(h / 0.55);
        if (x + 1 < GRID_W) {
          const hr = t.get(x + 1, y);
          if (Math.round(hr / 0.55) !== lvl) {
            c.moveTo((x + 1) * CELL + 0.5, y * CELL);
            c.lineTo((x + 1) * CELL + 0.5, (y + 1) * CELL);
          }
        }
        if (y + 1 < GRID_H) {
          const hd = t.get(x, y + 1);
          if (Math.round(hd / 0.55) !== lvl) {
            c.moveTo(x * CELL, (y + 1) * CELL + 0.5);
            c.lineTo((x + 1) * CELL, (y + 1) * CELL + 0.5);
          }
        }
      }
    }
    c.stroke();

    // лёгкая сетка на сильном приближении не нужна — держим вид чистым
  }

  private drawBoundary(): void {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = 'rgba(160,235,218,0.16)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([12, 14]);
    ctx.beginPath();
    ctx.moveTo(MID_X, 0);
    ctx.lineTo(MID_X, WORLD_H);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(62,240,197,0.35)';
    for (let y = 40; y < WORLD_H; y += 120) {
      ctx.beginPath();
      ctx.moveTo(MID_X - 3, y);
      ctx.lineTo(MID_X + 3, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ------------------------------- buildings ----------------------------- */

  private drawBuildings(): void {
    for (const b of this.game.buildings) {
      if (b.dead) continue;
      this.drawBuilding(b);
    }
  }

  private drawBuilding(b: Building): void {
    const { ctx, game } = this;
    const team = TEAMS[b.owner];
    const isSelected = game.selectedBuildingId === b.id;
    const hs = b.size / 2;

    ctx.save();
    ctx.translate(b.x, b.y);

    // тень
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(3, 9, hs * 0.95, hs * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();

    // фундамент / подготовленная площадка
    ctx.globalAlpha = b.progress < 1 ? 0.45 : 0.8;
    this.roundRect(-hs - 3, -hs - 3, b.size + 6, b.size + 6, 5);
    ctx.fillStyle = 'rgba(4,10,11,0.62)';
    ctx.fill();
    ctx.strokeStyle = `rgba(${team.rgb},0.22)`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;

    if (isSelected) {
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -game.time * 12;
      ctx.strokeRect(-hs - 7, -hs - 7, b.size + 14, b.size + 14);
      ctx.setLineDash([]);
    }

    if (b.progress < 1) {
      ctx.strokeStyle = `rgba(${team.rgb},0.55)`;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([5, 5]);
      ctx.strokeRect(-hs, -hs, b.size, b.size);
      ctx.setLineDash([]);
      ctx.fillStyle = `rgba(${team.rgb},0.05)`;
      ctx.fillRect(-hs, -hs, b.size, b.size);
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.moveTo(-hs, -hs);
      ctx.lineTo(hs, hs);
      ctx.moveTo(hs, -hs);
      ctx.lineTo(-hs, hs);
      ctx.stroke();

      const frac = b.progress;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(-hs, hs * 0.55, b.size, 4);
      ctx.fillStyle = team.color;
      ctx.fillRect(-hs, hs * 0.55, b.size * frac, 4);
    } else if (b.kind === 'base') {
      this.drawBaseBody(b, team);
    } else {
      this.drawFactoryBody(b, team);
    }

    if (b.hitFlash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${Math.min(0.5, b.hitFlash * 3)})`;
      ctx.fillRect(-hs, -hs, b.size, b.size);
    }

    // HP
    const damaged = b.hp < b.maxHp - 0.5;
    if (damaged || isSelected) {
      const frac = clamp(b.hp / b.maxHp, 0, 1);
      const bw = b.size * 0.9;
      const by = -hs - (b.progress < 1 ? 18 : 13);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(-bw / 2, by, bw, 4);
      ctx.fillStyle = frac > 0.5 ? team.color : '#ff8a58';
      ctx.fillRect(-bw / 2, by, bw * frac, 4);
    }

    // очередь производства
    if (b.kind === 'factory' && b.queue.length > 0 && b.progress >= 1) {
      const q = b.queue[0];
      const frac = clamp(q.progress / q.time, 0, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(-hs, hs + 7, b.size, 3);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillRect(-hs, hs + 7, b.size * frac, 3);
    }

    // линия сбора
    if (isSelected && b.kind === 'factory' && b.rally) {
      ctx.strokeStyle = `rgba(${team.rgb},0.45)`;
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 7]);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(b.rally.x - b.x, b.rally.y - b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(b.rally.x - b.x, b.rally.y - b.y, 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawBaseBody(b: Building, team: (typeof TEAMS)[number]): void {
    const { ctx, game } = this;
    const R = b.size * 0.46;

    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i + Math.PI / 6;
      const x = Math.cos(a) * R;
      const y = Math.sin(a) * R;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = '#0b1718';
    ctx.fill();
    ctx.strokeStyle = `rgba(${team.rgb},0.85)`;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      const x = Math.cos(a) * R * 0.66;
      const y = Math.sin(a) * R * 0.66;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(${team.rgb},0.08)`;
    ctx.fill();
    ctx.strokeStyle = `rgba(${team.rgb},0.35)`;
    ctx.lineWidth = 1;
    ctx.stroke();

    for (let i = 0; i < 3; i++) {
      const a = (Math.PI * 2 * i) / 3 - Math.PI / 2;
      const x = Math.cos(a) * R * 0.74;
      const y = Math.sin(a) * R * 0.74;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = team.color;
      ctx.shadowColor = team.color;
      ctx.shadowBlur = 8;
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    const pulse = 0.5 + 0.5 * Math.sin(game.time * 2.4);
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.26, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${team.rgb},${0.25 + pulse * 0.25})`;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.14, 0, Math.PI * 2);
    ctx.fillStyle = team.color;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, -R * 0.26);
    ctx.lineTo(0, -R * 0.95);
    ctx.strokeStyle = `rgba(${team.rgb},0.5)`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -R * 0.95, 2, 0, Math.PI * 2);
    ctx.fillStyle = team.color;
    ctx.fill();
  }

  private drawFactoryBody(b: Building, team: (typeof TEAMS)[number]): void {
    const { ctx, game } = this;
    const s = b.size;
    const pad = 4;
    const w = s - pad * 2;
    const h = s - pad * 2;

    this.roundRect(-w / 2, -h / 2, w, h, 6);
    ctx.fillStyle = '#0d191a';
    ctx.fill();
    ctx.strokeStyle = `rgba(${team.rgb},0.8)`;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    this.roundRect(-w / 2 + 5, -h / 2 + 5, w - 10, h - 10, 3);
    ctx.strokeStyle = `rgba(${team.rgb},0.18)`;
    ctx.lineWidth = 1;
    ctx.stroke();

    // вентиляционные щели
    ctx.fillStyle = `rgba(${team.rgb},0.5)`;
    for (let i = 0; i < 3; i++) {
      ctx.fillRect(-w / 2 + 10, -h / 2 + 12 + i * 7, w * 0.36, 2.5);
    }

    // труба
    ctx.beginPath();
    ctx.arc(w / 2 - 14, -h / 2 + 14, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#0a1415';
    ctx.fill();
    ctx.strokeStyle = `rgba(${team.rgb},0.7)`;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w / 2 - 14, -h / 2 + 14, 3, 0, Math.PI * 2);
    ctx.fillStyle = team.color;
    ctx.fill();

    // производственный портал
    ctx.fillStyle = `rgba(${team.rgb},0.16)`;
    ctx.fillRect(-w / 2 + 9, h / 2 - 17, w * 0.34, 10);
    ctx.strokeStyle = `rgba(${team.rgb},0.75)`;
    ctx.lineWidth = 1;
    ctx.strokeRect(-w / 2 + 9, h / 2 - 17, w * 0.34, 10);

    const pulse = 0.5 + 0.5 * Math.sin(game.time * 3.1 + b.id);
    ctx.beginPath();
    ctx.arc(w / 2 - 14, h / 2 - 14, 3 + pulse * 1.5, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${team.rgb},${0.35 + pulse * 0.5})`;
    ctx.fill();
  }

  /* --------------------------------- units ------------------------------- */

  private drawUnits(): void {
    for (const u of this.game.units) {
      if (u.dead) continue;
      this.drawUnit(u);
    }
  }

  private drawUnit(u: Unit): void {
    const { ctx, game } = this;
    const team = TEAMS[u.owner];
    const def = UNITS[u.kind];
    const selected = game.selectedUnits.includes(u.id);
    const bob = Math.sin(game.time * 3 + u.bob) * 0.6;

    ctx.save();
    ctx.translate(u.x, u.y + bob);

    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.ellipse(1.5, 4.5, u.radius * 0.85, u.radius * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();

    if (selected) {
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.lineDashOffset = -game.time * 10;
      ctx.beginPath();
      ctx.arc(0, 0, u.radius + 4.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (u.working) {
      const p = 0.5 + 0.5 * Math.sin(u.workPulse);
      ctx.strokeStyle = `rgba(${team.rgb},${0.5 - p * 0.3})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, u.radius + 3 + p * 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, u.radius + 1, 0, Math.PI * 2);
    ctx.fillStyle = team.dark;
    ctx.fill();
    ctx.strokeStyle = team.color;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, u.radius - 1.5, 0, Math.PI * 2);
    ctx.fillStyle = '#0c1718';
    ctx.fill();

    this.drawUnitGlyph(u, def);

    if (u.cooldown > (def.fireCd || 1) - 0.12 && def.fireCd > 0) {
      ctx.strokeStyle = 'rgba(255,220,160,0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, u.radius + 2.5, -0.5, 0.5);
      ctx.stroke();
    }

    if (u.hitFlash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${Math.min(0.7, u.hitFlash * 4)})`;
      ctx.beginPath();
      ctx.arc(0, 0, u.radius + 1, 0, Math.PI * 2);
      ctx.fill();
    }

    if (u.hp < u.maxHp - 0.5 || selected) {
      const frac = clamp(u.hp / u.maxHp, 0, 1);
      const bw = 17;
      const by = -u.radius - 8;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(-bw / 2, by, bw, 2.6);
      ctx.fillStyle = frac > 0.45 ? team.color : '#ff7752';
      ctx.fillRect(-bw / 2, by, bw * frac, 2.6);
    }

    ctx.restore();
  }

  private drawUnitGlyph(u: Unit, def: (typeof UNITS)[Unit['kind']]): void {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = def.color;
    ctx.fillStyle = def.color;
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';

    if (u.kind === 'rocket') {
      ctx.rotate(u.facing + Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(0, -4.5);
      ctx.lineTo(3, 2.5);
      ctx.lineTo(0, 1);
      ctx.lineTo(-3, 2.5);
      ctx.closePath();
      ctx.fill();
    } else if (u.kind === 'digger') {
      ctx.beginPath();
      ctx.moveTo(-3.5, -2);
      ctx.lineTo(0, 2.5);
      ctx.lineTo(3.5, -2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -3.5);
      ctx.lineTo(0, 2);
      ctx.stroke();
    } else if (u.kind === 'hill') {
      ctx.beginPath();
      ctx.moveTo(-3.5, 2.5);
      ctx.lineTo(0, -2.5);
      ctx.lineTo(3.5, 2.5);
      ctx.closePath();
      ctx.stroke();
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
    } else {
      ctx.beginPath();
      ctx.moveTo(-4, -1.5);
      ctx.lineTo(4, -1.5);
      ctx.moveTo(-2.5, 1.8);
      ctx.lineTo(2.5, 1.8);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ----------------------------- orders / fx ----------------------------- */

  private drawWorkTargets(): void {
    const { ctx, game } = this;
    const selected = game.getSelectedUnits();
    if (selected.length === 0 || selected.length > 16) return;

    ctx.save();
    for (const u of selected) {
      if (!u.order) continue;
      const team = TEAMS[u.owner];
      if (u.order.type === 'work') {
        const work = UNITS[u.kind].work;
        if (!work) continue;
        ctx.strokeStyle = `rgba(${team.rgb},0.22)`;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.arc(u.order.x, u.order.y, work.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = `rgba(${team.rgb},0.3)`;
        ctx.beginPath();
        ctx.moveTo(u.x, u.y);
        ctx.lineTo(u.order.x, u.order.y);
        ctx.stroke();
      } else if (u.order.type === 'move') {
        ctx.strokeStyle = `rgba(${team.rgb},0.2)`;
        ctx.setLineDash([3, 7]);
        ctx.beginPath();
        ctx.moveTo(u.x, u.y);
        ctx.lineTo(u.order.x, u.order.y);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (u.order.type === 'attack') {
        const t = game.entityById(u.order.targetId);
        if (!t) continue;
        ctx.strokeStyle = `rgba(255,120,80,0.25)`;
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.moveTo(u.x, u.y);
        ctx.lineTo(t.x, t.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  private drawMarkers(): void {
    const { ctx } = this;
    for (const m of this.game.markers) {
      const t = 1 - m.life / m.maxLife;
      const r = 6 + t * 16;
      ctx.strokeStyle = m.color;
      ctx.globalAlpha = 1 - t;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
      ctx.stroke();
      if (m.kind === 'attack') {
        ctx.beginPath();
        ctx.moveTo(m.x - 5, m.y - 5);
        ctx.lineTo(m.x + 5, m.y + 5);
        ctx.moveTo(m.x + 5, m.y - 5);
        ctx.lineTo(m.x - 5, m.y + 5);
        ctx.stroke();
      } else if (m.kind === 'work') {
        ctx.beginPath();
        ctx.arc(m.x, m.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = m.color;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  private drawProjectiles(): void {
    const { ctx } = this;
    for (const p of this.game.projectiles) {
      if (p.dead) continue;
      ctx.strokeStyle = 'rgba(255,200,130,0.55)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(p.px, p.py);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = '#ffe3ad';
      ctx.shadowColor = '#ffae5a';
      ctx.shadowBlur = 9;
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  private drawParticles(): void {
    const { ctx } = this;
    for (const p of this.game.particles) {
      const a = clamp(p.life / p.maxLife, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.5 + a * 0.7), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawPlacement(): void {
    const { ctx, game } = this;
    const pl = game.placement;
    if (!pl) return;
    const size = pl.kind === 'base' ? 72 : 60;
    const hs = size / 2;
    const ok = pl.valid;
    ctx.save();
    ctx.fillStyle = ok ? 'rgba(70,255,190,0.12)' : 'rgba(255,90,60,0.14)';
    ctx.fillRect(pl.x - hs, pl.y - hs, size, size);
    ctx.strokeStyle = ok ? 'rgba(90,255,205,0.85)' : 'rgba(255,110,80,0.9)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 5]);
    ctx.strokeRect(pl.x - hs, pl.y - hs, size, size);
    ctx.setLineDash([]);

    // сетка клеток
    ctx.strokeStyle = ok ? 'rgba(90,255,205,0.14)' : 'rgba(255,110,80,0.16)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    for (let x = pl.x - hs; x <= pl.x + hs; x += CELL) {
      ctx.moveTo(x, pl.y - hs);
      ctx.lineTo(x, pl.y + hs);
    }
    for (let y = pl.y - hs; y <= pl.y + hs; y += CELL) {
      ctx.moveTo(pl.x - hs, y);
      ctx.lineTo(pl.x + hs, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  /* ------------------------------- overlays ------------------------------ */

  private drawScreenOverlays(): void {
    const { ctx, game } = this;

    // наведение на рельеф для юнитов-терраформеров
    if (!game.placement && game.mouse.over) {
      const selected = game.getSelectedUnits();
      const worker = selected.find((u) => u.kind !== 'rocket');
      if (worker) {
        const def = UNITS[worker.kind];
        const z = game.camera.zoom;
        const p = this.worldToScreen(game.mouse.wx, game.mouse.wy);
        if (def.work) {
          ctx.strokeStyle = `rgba(255,255,255,0.28)`;
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 5]);
          ctx.beginPath();
          ctx.arc(p.x, p.y, def.work.radius * z, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        const h = game.terrain.heightAt(game.mouse.wx, game.mouse.wy);
        const zero = game.terrain.zeroWorldCell(game.mouse.wx, game.mouse.wy);
        const label = zero ? 'ЗЕРОСЛОЙ' : `H ${h >= 0 ? '+' : ''}${h.toFixed(2)}`;
        ctx.font = '10px Consolas, monospace';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(4,10,11,0.8)';
        ctx.fillRect(p.x + 12, p.y - 22, tw + 10, 16);
        ctx.fillStyle = zero ? '#3ef0c5' : '#9db7b1';
        ctx.fillText(label, p.x + 17, p.y - 11);
        ctx.strokeStyle = zero ? 'rgba(62,240,197,0.6)' : 'rgba(255,255,255,0.3)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    if (this.dragBox) {
      const b = this.dragBox;
      const x = Math.min(b.x0, b.x1);
      const y = Math.min(b.y0, b.y1);
      const w = Math.abs(b.x1 - b.x0);
      const h = Math.abs(b.y1 - b.y0);
      ctx.fillStyle = 'rgba(62,240,197,0.07)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(120,255,220,0.7)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    }

    const g = ctx.createRadialGradient(
      this.w / 2,
      this.h / 2,
      Math.min(this.w, this.h) * 0.38,
      this.w / 2,
      this.h / 2,
      Math.max(this.w, this.h) * 0.78
    );
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.42)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  /* -------------------------------- minimap ------------------------------ */

  drawMinimap(canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const mw = canvas.width;
    const mh = canvas.height;
    const sx = mw / WORLD_W;
    const sy = mh / WORLD_H;

    ctx.clearRect(0, 0, mw, mh);
    ctx.drawImage(this.terrainCanvas, 0, 0, mw, mh);

    ctx.fillStyle = 'rgba(4,10,11,0.18)';
    ctx.fillRect(0, 0, mw, mh);

    ctx.strokeStyle = 'rgba(190,255,235,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(MID_X * sx, 0);
    ctx.lineTo(MID_X * sx, mh);
    ctx.stroke();

    for (const b of this.game.buildings) {
      if (b.dead) continue;
      const size = b.kind === 'base' ? 7 : 5;
      ctx.fillStyle = TEAMS[b.owner].color;
      ctx.fillRect(b.x * sx - size / 2, b.y * sy - size / 2, size, size);
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.strokeRect(b.x * sx - size / 2, b.y * sy - size / 2, size, size);
    }
    for (const u of this.game.units) {
      if (u.dead) continue;
      ctx.fillStyle = TEAMS[u.owner].color;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(u.x * sx - 1.2, u.y * sy - 1.2, 2.4, 2.4);
    }
    ctx.globalAlpha = 1;

    const cam = this.game.camera;
    const halfW = this.w / (2 * cam.zoom);
    const halfH = this.h / (2 * cam.zoom);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      (cam.x - halfW) * sx,
      (cam.y - halfH) * sy,
      halfW * 2 * sx,
      halfH * 2 * sy
    );
  }

  /* -------------------------------- helpers ------------------------------ */

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    const c = this.ctx;
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.lineTo(x + w - rr, y);
    c.quadraticCurveTo(x + w, y, x + w, y + rr);
    c.lineTo(x + w, y + h - rr);
    c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    c.lineTo(x + rr, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - rr);
    c.lineTo(x, y + rr);
    c.quadraticCurveTo(x, y, x + rr, y);
    c.closePath();
  }
}
