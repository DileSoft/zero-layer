import {
  BASE_INCOME,
  BASE_POS,
  BRUSH_CHARGE_TIME,
  BRUSH_MAX_MULT,
  BRUSH_MIN_MULT,
  BRUSH_STAMP_SPACING,
  BUILDINGS,
  CELL,
  COLLAPSE_FIRST,
  COLLAPSE_INTERVAL,
  DIFFICULTY,
  ENERGY_PER_CELL,
  GRID_H,
  GRID_W,
  HSCALE,
  MAX_CELL_SLOPE,
  MAX_ENERGY,
  METEOR_FIRST,
  METEOR_INTERVAL,
  MID_X,
  PAINT_MARK_LIFE,
  PLAYER_ID,
  ROCKET_MAX_ANGLE,
  START_ENERGY,
  TEAMS,
  TOOLS,
  UNITS,
  WORK_STANDOFF,
  WORLD_H,
  WORLD_W,
  ZERO_TOL
} from './config';
import { findPath, lineClear } from './pathfinding';
import { Terrain } from './terrain';
import type {
  BrushStroke,
  Building,
  BuildingKind,
  Camera,
  DifficultyDef,
  DifficultyKey,
  GameStats,
  Marker,
  Meteor,
  MouseState,
  PaintMark,
  Placement,
  Player,
  Projectile,
  TeamId,
  TerrainTool,
  Unit,
  UnitKind,
  Vec,
  WorkDef
} from './types';
import { clamp, dist, randRange } from './utils';
import { Bot } from './ai';

let nextId = 1;

interface PlaceCheck {
  ok: boolean;
  reason: string;
}

export class Game {
  terrain!: Terrain;
  players: Player[] = [];
  units: Unit[] = [];
  buildings: Building[] = [];
  projectiles: Projectile[] = [];
  particles: Array<{
    x: number;
    y: number;
    vx: number;
    vy: number;
    life: number;
    maxLife: number;
    size: number;
    color: string;
    gravity: number;
  }> = [];
  markers: Marker[] = [];
  meteors: Meteor[] = [];
  blocked = new Uint8Array(GRID_W * GRID_H);
  /** Клетки, куда юниты не могут заехать из-за слишком крутого склона. */
  steep = new Uint8Array(GRID_W * GRID_H);
  /** Здания + крутые склоны — для поиска пути. */
  nav = new Uint8Array(GRID_W * GRID_H);

  camera: Camera = {
    x: WORLD_W / 2,
    y: WORLD_H / 2,
    zoom: 1,
    yaw: 0,
    pitch: 0.8
  };
  mouse: MouseState = { sx: 0, sy: 0, wx: WORLD_W / 2, wy: WORLD_H / 2, over: false };

  selectedUnits: number[] = [];
  selectedBuildingId: number | null = null;
  placement: Placement | null = null;
  activeTool: TerrainTool | null = null;
  brush: BrushStroke | null = null;
  paintMarks: PaintMark[] = [];

  difficultyKey: DifficultyKey = 'normal';
  difficulty: DifficultyDef = DIFFICULTY.normal;
  seed = 1;
  time = 0;
  state: 'playing' | 'over' = 'playing';
  winner: TeamId | null = null;
  paused = false;
  speed = 1;
  shake = 0;
  stats: GameStats = { kills: 0, losses: 0, built: 0, craters: 0, flattened: 0 };
  bot: Bot | null = null;

  onSfx: ((name: string, x: number, y: number) => void) | null = null;
  onNotify: ((text: string, bad?: boolean) => void) | null = null;
  onGameOver: (() => void) | null = null;

  private checkTimer = 0;
  private navRevision = -1;
  private navTimer = 0;
  private nextCollapse = 0;
  private nextMeteor = 0;

  constructor(difficulty: DifficultyKey = 'normal') {
    this.reset(difficulty);
  }

  /* -------------------------------- setup -------------------------------- */

  reset(difficulty: DifficultyKey): void {
    this.difficultyKey = difficulty;
    this.difficulty = DIFFICULTY[difficulty];
    this.seed = Math.floor(Math.random() * 1_000_000_000);
    this.terrain = new Terrain(this.seed);

    this.players = [
      {
        id: PLAYER_ID,
        name: TEAMS[0].name,
        color: TEAMS[0].color,
        energy: START_ENERGY,
        income: 0,
        incomeMult: 1,
        isBot: false
      },
      {
        id: 1,
        name: TEAMS[1].name,
        color: TEAMS[1].color,
        energy: this.difficulty.start,
        income: 0,
        incomeMult: this.difficulty.income,
        isBot: true
      }
    ];

    this.units = [];
    this.buildings = [];
    this.projectiles = [];
    this.particles = [];
    this.markers = [];
    this.meteors = [];
    this.blocked = new Uint8Array(GRID_W * GRID_H);
    this.steep = new Uint8Array(GRID_W * GRID_H);
    this.nav = new Uint8Array(GRID_W * GRID_H);
    this.time = 0;
    this.state = 'playing';
    this.winner = null;
    this.paused = false;
    this.speed = 1;
    this.shake = 0;
    this.stats = { kills: 0, losses: 0, built: 0, craters: 0, flattened: 0 };
    this.selectedUnits = [];
    this.selectedBuildingId = null;
    this.placement = null;
    this.activeTool = null;
    this.brush = null;
    this.paintMarks = [];
    this.checkTimer = 0;
    this.navRevision = -1;
    this.nextCollapse = COLLAPSE_FIRST + randRange(0, 8);
    this.nextMeteor = METEOR_FIRST + randRange(0, 12);

    this.spawnInitial();
    this.rebuildBlocked();

    this.camera = { x: WORLD_W / 2, y: WORLD_H / 2, zoom: 1, yaw: 0, pitch: 0.8 };
    this.mouse = { sx: 0, sy: 0, wx: WORLD_W / 2, wy: WORLD_H / 2, over: false };

    this.bot = new Bot(this, difficulty);
  }

  private spawnInitial(): void {
    for (const side of [0, 1] as TeamId[]) {
      const base = BASE_POS[side];
      this.addBuilding(side, 'base', base.x, base.y, true);
    }
  }

  /* -------------------------------- getters ------------------------------ */

  get player(): Player {
    return this.players[0];
  }

  get enemy(): Player {
    return this.players[1];
  }

  getSelectedUnits(): Unit[] {
    const out: Unit[] = [];
    for (const id of this.selectedUnits) {
      const u = this.units.find((x) => x.id === id && !x.dead);
      if (u) out.push(u);
    }
    return out;
  }

  getSelectedBuilding(): Building | null {
    if (this.selectedBuildingId == null) return null;
    const b = this.buildings.find((x) => x.id === this.selectedBuildingId && !x.dead);
    return b ?? null;
  }

  selectUnits(ids: number[]): void {
    this.selectedUnits = [...new Set(ids)];
    this.selectedBuildingId = null;
  }

  selectBuilding(id: number | null): void {
    this.selectedBuildingId = id;
    this.selectedUnits = [];
  }

  clearSelection(): void {
    this.selectedUnits = [];
    this.selectedBuildingId = null;
  }

  entityById(id: number): Unit | Building | null {
    for (const u of this.units) if (u.id === id && !u.dead) return u;
    for (const b of this.buildings) if (b.id === id && !b.dead) return b;
    return null;
  }

  unitAt(wx: number, wy: number, owner: TeamId | null = 0): Unit | null {
    let best: Unit | null = null;
    let bestD = Infinity;
    for (const u of this.units) {
      if (u.dead) continue;
      if (owner != null && u.owner !== owner) continue;
      const d = dist(wx, wy, u.x, u.y);
      if (d <= u.radius + 6 && d < bestD) {
        best = u;
        bestD = d;
      }
    }
    return best;
  }

  buildingAt(wx: number, wy: number, owner: TeamId | null = 0): Building | null {
    for (let i = this.buildings.length - 1; i >= 0; i--) {
      const b = this.buildings[i];
      if (b.dead) continue;
      if (owner != null && b.owner !== owner) continue;
      const hs = b.size / 2;
      if (Math.abs(wx - b.x) <= hs && Math.abs(wy - b.y) <= hs) return b;
    }
    return null;
  }

  isBlockedAt(wx: number, wy: number): boolean {
    const cx = Math.floor(wx / CELL);
    const cy = Math.floor(wy / CELL);
    if (cx < 0 || cy < 0 || cx >= GRID_W || cy >= GRID_H) return true;
    return this.blocked[cy * GRID_W + cx] === 1;
  }

  /* -------------------------------- economy ------------------------------ */

  private updateEconomy(dt: number): void {
    for (const p of this.players) {
      let baseCount = 0;
      for (const b of this.buildings) {
        if (!b.dead && b.owner === p.id && b.kind === 'base' && b.progress >= 1) baseCount++;
      }
      const income =
        (this.terrain.zeroCount[p.id] * ENERGY_PER_CELL + baseCount * BASE_INCOME) *
        p.incomeMult;
      p.income = income;
      p.energy = Math.min(MAX_ENERGY, p.energy + income * dt);
    }
  }

  /* -------------------------------- buildings ---------------------------- */

  canPlace(kind: BuildingKind, wx: number, wy: number, owner: TeamId): PlaceCheck {
    const def = BUILDINGS[kind];
    const hs = def.size / 2;
    if (wx - hs < 2 || wy - hs < 2 || wx + hs > WORLD_W - 2 || wy + hs > WORLD_H - 2) {
      return { ok: false, reason: 'За границей карты' };
    }
    if (owner === 0 && wx + hs > MID_X - 5) {
      return { ok: false, reason: 'Только на своей половине' };
    }
    if (owner === 1 && wx - hs < MID_X + 5) {
      return { ok: false, reason: 'Только на своей половине' };
    }

    for (const b of this.buildings) {
      if (b.dead) continue;
      const margin = 5;
      if (
        Math.abs(b.x - wx) < (b.size + def.size) / 2 + margin &&
        Math.abs(b.y - wy) < (b.size + def.size) / 2 + margin
      ) {
        return { ok: false, reason: 'Здесь уже есть здание' };
      }
    }

    const x0 = Math.max(0, Math.floor((wx - hs) / CELL));
    const y0 = Math.max(0, Math.floor((wy - hs) / CELL));
    const x1 = Math.min(GRID_W - 1, Math.floor((wx + hs - 0.01) / CELL));
    const y1 = Math.min(GRID_H - 1, Math.floor((wy + hs - 0.01) / CELL));
    let min = Infinity;
    let max = -Infinity;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const h = this.terrain.get(x, y);
        if (h < min) min = h;
        if (h > max) max = h;
      }
    }
    if (max - min > 0.8) {
      return { ok: false, reason: 'Нужна ровная площадка' };
    }
    return { ok: true, reason: 'Можно строить' };
  }

  private addBuilding(
    owner: TeamId,
    kind: BuildingKind,
    x: number,
    y: number,
    instant = false
  ): Building {
    const def = BUILDINGS[kind];
    const b: Building = {
      id: nextId++,
      owner,
      kind,
      x,
      y,
      size: def.size,
      hp: instant ? def.hp : def.hp * 0.15,
      maxHp: def.hp,
      progress: instant ? 1 : 0,
      queue: [],
      rally:
        kind === 'factory'
          ? { x: x + (owner === 0 ? 88 : -88), y }
          : null,
      dead: false,
      hitFlash: 0,
      stress: 0
    };
    this.buildings.push(b);
    this.rebuildBlocked();
    return b;
  }

  rebuildBlocked(): void {
    this.blocked.fill(0);
    for (const b of this.buildings) {
      if (b.dead) continue;
      const hs = b.size / 2;
      const x0 = Math.max(0, Math.floor((b.x - hs) / CELL));
      const y0 = Math.max(0, Math.floor((b.y - hs) / CELL));
      const x1 = Math.min(GRID_W - 1, Math.floor((b.x + hs - 0.01) / CELL));
      const y1 = Math.min(GRID_H - 1, Math.floor((b.y + hs - 0.01) / CELL));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          this.blocked[y * GRID_W + x] = 1;
        }
      }
    }
    this.navRevision = -1;
  }

  /** Пересобирает карту проходимости: здания + слишком крутые склоны. */
  rebuildNav(): void {
    const t = this.terrain;
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const i = y * GRID_W + x;
        if (this.blocked[i]) {
          this.steep[i] = 0;
          this.nav[i] = 1;
          continue;
        }
        const h = t.get(x, y);
        let slope = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const run = dx !== 0 && dy !== 0 ? Math.SQRT2 : 1;
            slope = Math.max(slope, Math.abs(t.get(x + dx, y + dy) - h) / run);
          }
        }
        const steep = slope > MAX_CELL_SLOPE ? 1 : 0;
        this.steep[i] = steep;
        this.nav[i] = steep;
      }
    }
    this.navRevision = t.revision;
  }

  /** Слишком крутой склон в точке? */
  isSteepAt(wx: number, wy: number): boolean {
    const cx = Math.floor(wx / CELL);
    const cy = Math.floor(wy / CELL);
    if (cx < 0 || cy < 0 || cx >= GRID_W || cy >= GRID_H) return true;
    return this.steep[cy * GRID_W + cx] === 1;
  }

  /** Перепад высот на клетку по направлению движения. */

  tryBuild(owner: TeamId, kind: BuildingKind, wx: number, wy: number): Building | null {
    const check = this.canPlace(kind, wx, wy, owner);
    if (!check.ok) {
      if (owner === 0) this.notify(check.reason, true);
      return null;
    }
    const def = BUILDINGS[kind];
    const p = this.players[owner];
    if (p.energy < def.cost) {
      if (owner === 0) this.notify('Не хватает энергии', true);
      return null;
    }
    p.energy -= def.cost;
    const b = this.addBuilding(owner, kind, wx, wy, false);
    if (owner === 0) {
      this.stats.built++;
      this.notify(`Строится: ${def.name}`);
    }
    this.sfx('place', wx, wy);
    this.addParticles(wx, wy, 12, {
      color: TEAMS[owner].color,
      speed: 40,
      life: 0.7,
      size: 1.6,
      gravity: 10
    });
    return b;
  }

  startPlacement(kind: BuildingKind): void {
    const p = this.player;
    const def = BUILDINGS[kind];
    this.activeTool = null;
    if (p.energy < def.cost) {
      this.notify('Не хватает энергии', true);
      this.sfx('error', 0, 0);
      return;
    }
    let hasBase = false;
    for (const b of this.buildings) {
      if (!b.dead && b.owner === 0 && b.kind === 'base' && b.progress >= 1) hasBase = true;
    }
    if (!hasBase) {
      this.notify('Нужна база', true);
      return;
    }
    this.placement = { kind, x: this.mouse.wx, y: this.mouse.wy, valid: false, reason: '' };
    this.updatePlacementValidity();
  }

  cancelPlacement(): void {
    this.placement = null;
  }

  updatePlacementValidity(): void {
    if (!this.placement) return;
    const x = Math.round(this.mouse.wx / 5) * 5;
    const y = Math.round(this.mouse.wy / 5) * 5;
    this.placement.x = x;
    this.placement.y = y;
    const check = this.canPlace(this.placement.kind, x, y, 0);
    this.placement.valid = check.ok;
    this.placement.reason = check.reason;
  }

  /* ----------------------------- terrain tools --------------------------- */

  startTool(kind: TerrainTool): void {
    if (this.state !== 'playing') return;
    this.placement = null;
    this.endBrush();
    if (this.activeTool === kind) {
      this.activeTool = null;
      return;
    }
    this.activeTool = kind;
    this.sfx('toolpick', this.mouse.wx, this.mouse.wy);
  }

  cancelTool(): void {
    this.endBrush();
    this.activeTool = null;
  }

  canUseToolAt(kind: TerrainTool, wx: number, wy: number): PlaceCheck {
    const def = TOOLS[kind];
    const r = def.radius;
    if (wx - r < 2 || wy - r < 2 || wx + r > WORLD_W - 2 || wy + r > WORLD_H - 2) {
      return { ok: false, reason: 'За границей карты' };
    }
    // инструменты работают только на своей половине — кисть не должна
    // пересекать центральную линию
    if (wx + r > MID_X - 3) {
      return { ok: false, reason: 'Только на своей половине' };
    }
    if (kind !== 'erase' && this.player.energy < def.costPerSecond) {
      return { ok: false, reason: 'Не хватает энергии' };
    }
    return { ok: true, reason: def.name };
  }

  private brushFitsOwnHalf(x: number, y: number, radius: number): boolean {
    return (
      x - radius >= 2 &&
      y - radius >= 2 &&
      x + radius <= MID_X - 3 &&
      y + radius <= WORLD_H - 2
    );
  }

  /** Начать мазок кистью (ЛКМ). */
  beginBrush(wx = this.mouse.wx, wy = this.mouse.wy): boolean {
    if (!this.activeTool) return false;
    if (this.state !== 'playing' || this.paused) return false;
    const tool = this.activeTool;
    if (tool === 'erase') {
      this.eraseTerrainOrders(wx, wy);
      this.brush = {
        tool,
        x: wx,
        y: wy,
        lastX: wx,
        lastY: wy,
        originX: wx,
        originY: wy,
        charge: 0,
        paused: false,
        warned: false,
        eraseTimer: 0.14,
        markId: 0
      };
      return true;
    }
    const check = this.canUseToolAt(tool, wx, wy);
    if (!check.ok) {
      this.notify(check.reason, true);
      this.sfx('error', wx, wy);
      return false;
    }
    this.brush = {
      tool,
      x: wx,
      y: wy,
      lastX: wx,
      lastY: wy,
      originX: wx,
      originY: wy,
      charge: 0,
      paused: false,
      warned: false,
      eraseTimer: 0,
      markId: 0
    };
    this.sfx('toolpick', wx, wy);
    return true;
  }

  endBrush(): void {
    this.brush = null;
  }

  /** Сколько энергии в секунду ест активная кисть. */
  brushDrain(): number {
    const b = this.brush;
    if (!b || b.tool === 'erase' || b.paused) return 0;
    return TOOLS[b.tool].costPerSecond;
  }

  unitWorkDrain(owner: TeamId = 0): number {
    let sum = 0;
    for (const u of this.units) {
      if (u.dead || u.owner !== owner || u.order?.type !== 'work') continue;
      sum += UNITS[u.kind].work?.energyPerSecond ?? 0;
    }
    return sum;
  }

  private applyBrushStamp(
    tool: Exclude<TerrainTool, 'erase'>,
    x: number,
    y: number,
    mult: number,
    dt: number
  ): void {
    const def = TOOLS[tool];
    if (tool === 'flatten') {
      const changed = this.terrain.levelCircle(x, y, def.radius, 0, def.rate * mult, dt);
      this.stats.flattened += changed;
    } else {
      const delta = (tool === 'dig' ? -1 : 1) * def.rate * mult * dt;
      this.terrain.addCircle(x, y, def.radius, delta);
    }
    if (Math.random() < dt * 10) {
      const color = tool === 'dig' ? '#c99a68' : tool === 'hill' ? '#9fce7a' : '#7fe8f2';
      this.addParticles(x + randRange(-8, 8), y + randRange(-8, 8), 1, {
        color,
        speed: 20,
        life: 0.5,
        size: 1.4,
        gravity: -5
      });
    }
  }

  private updateBrush(dt: number): void {
    const b = this.brush;
    if (!b) return;
    if (this.state !== 'playing' || this.paused || !this.mouse.over) return;
    const def = TOOLS[b.tool];
    const mx = this.mouse.wx;
    const my = this.mouse.wy;

    if (b.tool === 'erase') {
      b.eraseTimer -= dt;
      const moved = dist(mx, my, b.lastX, b.lastY);
      if (b.eraseTimer <= 0 && moved > 10) {
        b.eraseTimer = 0.14;
        b.lastX = mx;
        b.lastY = my;
        this.eraseTerrainOrders(mx, my, true);
      }
      return;
    }

    const radius = def.radius;
    if (!this.brushFitsOwnHalf(mx, my, radius)) {
      b.paused = true;
      if (!b.warned) {
        b.warned = true;
        this.notify('Только на своей половине', true);
      }
      return;
    }
    b.warned = false;

    // чем дольше кисть на одном месте, тем сильнее изменение
    const still = dist(mx, my, b.originX, b.originY) < Math.max(10, radius * 0.35);
    if (still) {
      b.charge = Math.min(1, b.charge + dt / BRUSH_CHARGE_TIME);
    } else {
      b.originX = mx;
      b.originY = my;
      b.charge = Math.max(0, b.charge - dt / (BRUSH_CHARGE_TIME * 0.5));
    }
    const mult = BRUSH_MIN_MULT + (BRUSH_MAX_MULT - BRUSH_MIN_MULT) * b.charge;

    const cost = def.costPerSecond * dt;
    const p = this.player;
    if (p.energy < cost) {
      b.paused = true;
      return;
    }
    p.energy -= cost;
    b.paused = false;

    // штампы вдоль траектории, чтобы быстрый мазок не оставлял дыр
    const d = dist(b.lastX, b.lastY, mx, my);
    const spacing = Math.max(5, radius * BRUSH_STAMP_SPACING);
    const stamps = Math.max(1, Math.ceil(d / spacing));
    const stampDt = dt / stamps;
    for (let i = 1; i <= stamps; i++) {
      const t = i / stamps;
      const sx = b.lastX + (mx - b.lastX) * t;
      const sy = b.lastY + (my - b.lastY) * t;
      if (!this.brushFitsOwnHalf(sx, sy, radius)) continue;
      this.applyBrushStamp(b.tool, sx, sy, mult, stampDt);
    }
    b.lastX = mx;
    b.lastY = my;
    b.x = mx;
    b.y = my;

    const lastMark = this.paintMarks.find((m) => m.id === b.markId);
    const markMoved = lastMark ? dist(mx, my, lastMark.x, lastMark.y) : Infinity;
    if (!lastMark || markMoved > radius * 0.32) {
      b.markId = this.addPaintMark(mx, my, radius, def.color).id;
    } else {
      lastMark.x = mx;
      lastMark.y = my;
      lastMark.life = PAINT_MARK_LIFE;
      lastMark.color = def.color;
    }
  }

  /** Добавляет тающий след кисти (используется игроком и ботом). */
  addPaintMark(x: number, y: number, radius: number, color: string): PaintMark {
    const mark: PaintMark = {
      id: nextId++,
      x,
      y,
      radius,
      life: PAINT_MARK_LIFE,
      maxLife: PAINT_MARK_LIFE,
      color
    };
    this.paintMarks.push(mark);
    if (this.paintMarks.length > 120) {
      this.paintMarks.splice(0, this.paintMarks.length - 120);
    }
    return mark;
  }

  private updatePaintMarks(dt: number): void {
    for (const m of this.paintMarks) m.life -= dt;
    this.paintMarks = this.paintMarks.filter((m) => m.life > 0);
  }

  eraseTerrainOrders(wx: number, wy: number, silent = false): number {
    if (this.state !== 'playing' || this.paused) return 0;
    const def = TOOLS.erase;
    if (!this.brushFitsOwnHalf(wx, wy, def.radius)) {
      if (!silent) {
        this.notify('Только на своей половине', true);
        this.sfx('error', wx, wy);
      }
      return 0;
    }

    let removed = 0;
    for (const u of this.units) {
      if (u.dead || u.owner !== 0) continue;
      if (u.order?.type !== 'work') continue;
      if (dist(wx, wy, u.order.x, u.order.y) > def.radius + u.radius) continue;
      u.order = null;
      u.working = false;
      removed++;
    }

    this.addParticles(wx, wy, silent ? 4 : 14, {
      color: def.color,
      speed: 55,
      life: 0.5,
      size: 1.8,
      gravity: 8
    });
    if (!silent) {
      this.addMarker(wx, wy, 'work', def.color);
      this.sfx('eraser', wx, wy);
      if (removed > 0) {
        this.notify(`Отменено работ: ${removed}`);
      } else {
        this.notify('Здесь нет работы юнитов');
      }
    }
    return removed;
  }

  placeSelected(): boolean {
    if (!this.placement) return false;
    if (!this.placement.valid) {
      this.notify(this.placement.reason || 'Нельзя строить здесь', true);
      this.sfx('error', 0, 0);
      return false;
    }
    const b = this.tryBuild(0, this.placement.kind, this.placement.x, this.placement.y);
    if (b) {
      this.placement = null;
      return true;
    }
    return false;
  }

  queueUnit(b: Building, kind: UnitKind): boolean {
    if (b.dead || b.kind !== 'factory' || b.progress < 1) return false;
    if (b.queue.length >= 5) {
      if (b.owner === 0) this.notify('Очередь полна', true);
      return false;
    }
    const def = UNITS[kind];
    const p = this.players[b.owner];
    if (p.energy < def.cost) {
      if (b.owner === 0) {
        this.notify('Не хватает энергии', true);
        this.sfx('error', 0, 0);
      }
      return false;
    }
    p.energy -= def.cost;
    b.queue.push({ kind, progress: 0, time: def.time });
    this.sfx('queue', b.x, b.y);
    return true;
  }

  setRally(b: Building, x: number, y: number): void {
    if (b.dead || b.kind !== 'factory') return;
    b.rally = {
      x: clamp(x, 20, WORLD_W - 20),
      y: clamp(y, 20, WORLD_H - 20)
    };
    this.addMarker(b.rally.x, b.rally.y, 'move', TEAMS[b.owner].color);
    this.sfx('order', b.rally.x, b.rally.y);
  }

  private spawnFromFactory(b: Building): void {
    const item = b.queue.shift();
    if (!item) return;
    const angle = b.owner === 0 ? 0 : Math.PI;
    let sx = b.x;
    let sy = b.y;
    let found = false;
    const dists = [b.size / 2 + 18, b.size / 2 + 34];
    for (const d of dists) {
      for (const a of [angle, angle + 0.7, angle - 0.7, angle + 1.4, angle - 1.4]) {
        const x = b.x + Math.cos(a) * d;
        const y = b.y + Math.sin(a) * d;
        if (x < 12 || y < 12 || x > WORLD_W - 12 || y > WORLD_H - 12) continue;
        if (this.isBlockedAt(x, y)) continue;
        sx = x;
        sy = y;
        found = true;
        break;
      }
      if (found) break;
    }
    const u = this.spawnUnit(b.owner, item.kind, sx, sy);
    if (b.rally) {
      u.order = { type: 'move', x: b.rally.x + randRange(-14, 14), y: b.rally.y + randRange(-14, 14) };
    }
    this.sfx('spawn', sx, sy);
  }

  /* --------------------------------- units ------------------------------- */

  spawnUnit(owner: TeamId, kind: UnitKind, x: number, y: number): Unit {
    const def = UNITS[kind];
    const u: Unit = {
      id: nextId++,
      owner,
      kind,
      x: clamp(x, 10, WORLD_W - 10),
      y: clamp(y, 10, WORLD_H - 10),
      hp: def.hp,
      maxHp: def.hp,
      radius: def.radius,
      speed: def.speed,
      order: null,
      path: null,
      pathIdx: 0,
      pathGoalX: 0,
      pathGoalY: 0,
      repath: 0,
      cooldown: randRange(0.2, 0.8),
      facing: owner === 0 ? 0 : Math.PI,
      working: false,
      workPulse: randRange(0, 6.28),
      dead: false,
      hitFlash: 0,
      bob: randRange(0, 6.28),
      scanTimer: randRange(0, 0.4),
      dustTimer: 0,
      stuckTimer: 0,
      anchorX: x,
      anchorY: y,
      autoTargetId: null
    };
    this.units.push(u);
    return u;
  }

  issueOrders(
    units: Unit[],
    wx: number,
    wy: number,
    target: Unit | Building | null = null,
    mode: 'auto' | 'move' | 'act' = 'auto'
  ): void {
    if (units.length === 0) return;
    const enemyTarget = target && !target.dead && target.owner !== units[0].owner ? target : null;
    const owner = units[0].owner;
    const n = units.length;

    units.forEach((u, i) => {
      const angle = i * 2.39996;
      const ring = n > 1 ? 18 + Math.sqrt(i) * 7 : 0;
      const ox = Math.cos(angle) * ring;
      const oy = Math.sin(angle) * ring;
      const px = clamp(wx + ox, 12, WORLD_W - 12);
      const py = clamp(wy + oy, 12, WORLD_H - 12);
      u.path = null;
      u.pathIdx = 0;
      u.repath = 0;
      u.working = false;
      u.anchorX = px;
      u.anchorY = py;
      u.autoTargetId = null;
      u.stuckTimer = 0;

      if (enemyTarget && u.kind === 'rocket') {
        u.order = { type: 'attack', targetId: enemyTarget.id };
        u.anchorX = enemyTarget.x;
        u.anchorY = enemyTarget.y;
      } else if (mode === 'move') {
        u.order = { type: 'move', x: px, y: py };
      } else if (u.kind === 'rocket') {
        if (mode === 'act' && !enemyTarget) {
          u.order = { type: 'attackGround', x: px, y: py };
        } else {
          u.order = { type: 'move', x: px, y: py };
        }
      } else if (enemyTarget) {
        u.order = { type: 'move', x: px, y: py };
      } else {
        const work = UNITS[u.kind].work;
        // Бот работает с безопасной дистанции, чтобы не насыпать холм под собой.
        const ratio = mode === 'auto' ? WORK_STANDOFF : 1;
        const reach = work ? Math.max(6, work.radius * ratio) : 6;
        u.order = { type: 'work', x: px, y: py, reach };
      }
    });

    if (enemyTarget) {
      this.addMarker(enemyTarget.x, enemyTarget.y, 'attack', TEAMS[owner].color);
    } else if (mode === 'move') {
      this.addMarker(wx, wy, 'move', TEAMS[owner].color);
    } else if (mode === 'act') {
      const shooters = units.some((u) => u.kind === 'rocket');
      this.addMarker(wx, wy, shooters ? 'attack' : 'work', TEAMS[owner].color);
    } else {
      const builders = units.some((u) => u.kind !== 'rocket');
      this.addMarker(wx, wy, builders ? 'work' : 'move', TEAMS[owner].color);
    }
    this.sfx('order', wx, wy);
  }

  /** Спасательная работа: юнит действует на цель, находясь на краю радиуса. */
  issueRescueWork(unit: Unit, wx: number, wy: number, reach: number): void {
    unit.order = { type: 'work', x: wx, y: wy, reach };
    unit.path = null;
    unit.pathIdx = 0;
    unit.repath = 0;
    unit.working = false;
    unit.stuckTimer = 0;
    unit.autoTargetId = null;
    unit.anchorX = wx;
    unit.anchorY = wy;
  }

  stopUnits(units: Unit[]): void {    for (const u of units) {
      u.order = null;
      u.path = null;
      u.working = false;
      u.autoTargetId = null;
      u.stuckTimer = 0;
      u.anchorX = u.x;
      u.anchorY = u.y;
    }
  }

  /* -------------------------------- combat ------------------------------- */

  private nearestPointOnBuilding(pos: Vec, b: Building): Vec {
    const hs = b.size / 2;
    return {
      x: clamp(pos.x, b.x - hs, b.x + hs),
      y: clamp(pos.y, b.y - hs, b.y + hs)
    };
  }

  private distToTarget(u: Unit, target: Unit | Building): number {
    if ('kind' in target && target.kind in UNITS) {
      return dist(u.x, u.y, target.x, target.y);
    }
    const p = this.nearestPointOnBuilding(u, target as Building);
    return dist(u.x, u.y, p.x, p.y);
  }

  private targetPoint(pos: Vec, target: Unit | Building): Vec {
    if ('kind' in target && target.kind in UNITS) {
      return { x: target.x, y: target.y };
    }
    return this.nearestPointOnBuilding(pos, target as Building);
  }

  private nearestEnemyInRange(u: Unit, range: number): Unit | Building | null {
    let best: Unit | Building | null = null;
    let bestScore = Infinity;
    for (const other of this.units) {
      if (other.dead || other.owner === u.owner) continue;
      const d = dist(u.x, u.y, other.x, other.y);
      if (d > range) continue;
      if (u.kind === 'rocket' && !this.rocketCanHit(u, { x: other.x, y: other.y })) continue;
      if (d < bestScore) {
        best = other;
        bestScore = d;
      }
    }
    for (const b of this.buildings) {
      if (b.dead || b.owner === u.owner) continue;
      const d = this.distToTarget(u, b);
      if (d > range) continue;
      const point = this.targetPoint(u, b);
      if (u.kind === 'rocket' && !this.rocketCanHit(u, point)) continue;
      const score = d + 30;
      if (score < bestScore) {
        best = b;
        bestScore = score;
      }
    }
    return best;
  }

  /** Угол подъёма/спуска ракеты к точке, рад. */
  private shotAngle(u: Unit, point: Vec): number {
    const d = Math.max(1, dist(u.x, u.y, point.x, point.y));
    const dh =
      (this.terrain.heightAt(point.x, point.y) - this.terrain.heightAt(u.x, u.y)) * HSCALE;
    return Math.atan2(Math.abs(dh), d);
  }

  private rocketCanHit(u: Unit, point: Vec): boolean {
    return this.shotAngle(u, point) <= ROCKET_MAX_ANGLE;
  }

  /** Минимальная дистанция, с которой ракета достанет цель на такой высоте. */
  private rocketStandoff(u: Unit, point: Vec): number {
    const dh = Math.abs(
      (this.terrain.heightAt(point.x, point.y) - this.terrain.heightAt(u.x, u.y)) * HSCALE
    );
    return dh / Math.max(0.05, Math.tan(ROCKET_MAX_ANGLE)) + 6;
  }

  /** Точка отхода от цели, чтобы угол атаки стал допустимым. */
  private rocketStandPoint(u: Unit, point: Vec, extra: number): Vec {
    const d = Math.max(1, dist(u.x, u.y, point.x, point.y));
    const ux = (u.x - point.x) / d;
    const uy = (u.y - point.y) / d;
    const want = Math.min(320, this.rocketStandoff(u, point) + extra);
    return { x: point.x + ux * want, y: point.y + uy * want };
  }

  private launchProjectile(u: Unit, aim: Vec, targetId: number | null): void {
    const def = UNITS[u.kind];
    u.cooldown = def.fireCd;
    u.facing = Math.atan2(aim.y - u.y, aim.x - u.x);
    this.projectiles.push({
      id: nextId++,
      owner: u.owner,
      x: u.x + Math.cos(u.facing) * 5,
      y: u.y + Math.sin(u.facing) * 5 - 3,
      px: u.x,
      py: u.y,
      tx: aim.x,
      ty: aim.y,
      targetId,
      speed: 320,
      damage: def.damage,
      splash: def.splash,
      craterRadius: 20,
      craterDepth: -0.5,
      dead: false
    });
    this.sfx('shoot', u.x, u.y);
  }

  private fireProjectile(u: Unit, target: Unit | Building): boolean {
    const aim = this.targetPoint(u, target);
    if (u.kind === 'rocket' && !this.rocketCanHit(u, aim)) return false;
    this.launchProjectile(u, aim, target.id);
    return true;
  }

  /** Выстрел по точке на земле (Ctrl + ПКМ). */
  private fireAtPoint(u: Unit, point: Vec): boolean {
    if (u.kind === 'rocket' && !this.rocketCanHit(u, point)) return false;
    this.launchProjectile(u, point, null);
    return true;
  }

  private autoAcquire(u: Unit, dt: number): void {
    const def = UNITS[u.kind];
    if (u.kind !== 'rocket') return;

    u.scanTimer -= dt;
    if (u.scanTimer <= 0) {
      u.scanTimer = randRange(0.25, 0.4);
      let best: Unit | Building | null = null;
      let bestScore = Infinity;
      const acquire = 250;
      for (const other of this.units) {
        if (other.dead || other.owner === u.owner) continue;
        const d = dist(u.x, u.y, other.x, other.y);
        if (d > acquire) continue;
        if (dist(u.anchorX, u.anchorY, other.x, other.y) > 320) continue;
        const score = d;
        if (score < bestScore) {
          best = other;
          bestScore = score;
        }
      }
      for (const b of this.buildings) {
        if (b.dead || b.owner === u.owner) continue;
        const d = this.distToTarget(u, b);
        if (d > acquire) continue;
        if (dist(u.anchorX, u.anchorY, b.x, b.y) > 320) continue;
        const score = d + 35;
        if (score < bestScore) {
          best = b;
          bestScore = score;
        }
      }
      u.autoTargetId = best ? best.id : null;
    }

    if (u.autoTargetId == null) return;
    const target = this.entityById(u.autoTargetId);
    if (!target || target.owner === u.owner) {
      u.autoTargetId = null;
      return;
    }
    const d = this.distToTarget(u, target);
    const tp = this.targetPoint(u, target);
    if (d <= def.range) {
      if (this.rocketCanHit(u, tp)) {
        if (u.cooldown <= 0) this.fireProjectile(u, target);
      } else if (u.cooldown <= 0) {
        // цель слишком высоко/низко — отходим, пока угол не станет допустимым
        if (this.rocketStandoff(u, tp) < def.range) {
          const goal = this.rocketStandPoint(u, tp, 4);
          this.moveUnit(u, goal.x, goal.y, dt, 4);
        }
      }
      return;
    }
    if (d < 250 && dist(u.x, u.y, u.anchorX, u.anchorY) < 300) {
      this.moveUnit(u, tp.x, tp.y, dt, def.range * 0.86);
    }
  }

  private applyWork(u: Unit, work: WorkDef, order: { x: number; y: number }, dt: number): void {
    const p = this.players[u.owner];
    const cost = work.energyPerSecond * dt;
    if (p.energy < cost) {
      u.working = false;
      return;
    }
    p.energy -= cost;
    const changed = this.terrain.levelCircle(
      order.x,
      order.y,
      work.radius,
      work.target,
      work.rate,
      dt
    );
    u.workPulse += dt * 6;
    u.dustTimer -= dt;
    if (u.dustTimer <= 0) {
      u.dustTimer = 0.12;
      const color =
        work.kind === 'dig' ? '#c99a68' : work.kind === 'hill' ? '#9fce7a' : '#7fe8f2';
      this.addParticles(order.x + randRange(-10, 10), order.y + randRange(-10, 10), 1, {
        color,
        speed: 22,
        life: 0.55,
        size: 1.4,
        gravity: -6
      });
      this.sfx('work', order.x, order.y);
    }
    if (changed > 0) {
      u.workPulse = Math.min(u.workPulse, 6.28);
    }
    const done = this.terrain.deviation(order.x, order.y, work.radius * 0.82, work.target) < 0.13;
    if (done) {
      u.order = null;
      u.working = false;
      this.addParticles(order.x, order.y, 6, {
        color: TEAMS[u.owner].color,
        speed: 25,
        life: 0.6,
        size: 1.2,
        gravity: 0
      });
      if (u.owner === 0) this.sfx('done', order.x, order.y);
    }
  }

  private updateUnit(u: Unit, dt: number): void {
    u.hitFlash = Math.max(0, u.hitFlash - dt);
    u.cooldown = Math.max(0, u.cooldown - dt);
    u.workPulse += dt * 0.6;

    if (u.dead) return;
    const order = u.order;

    if (!order) {
      u.working = false;
      u.stuckTimer = 0;
      this.autoAcquire(u, dt);
      return;
    }

    if (order.type === 'move') {
      u.working = false;
      if (this.moveUnit(u, order.x, order.y, dt, 6)) u.order = null;
      if (u.kind === 'rocket' && u.cooldown <= 0) {
        const near = this.nearestEnemyInRange(u, UNITS[u.kind].range);
        if (near) this.fireProjectile(u, near);
      }
      return;
    }

    if (order.type === 'attackGround') {
      if (u.kind !== 'rocket') {
        u.order = null;
        return;
      }
      u.working = false;
      const def = UNITS[u.kind];
      const point = { x: order.x, y: order.y };
      const d = dist(u.x, u.y, point.x, point.y);
      if (d <= def.range) {
        u.path = null;
        u.stuckTimer = 0;
        u.facing = Math.atan2(point.y - u.y, point.x - u.x);
        if (this.rocketCanHit(u, point)) {
          if (u.cooldown <= 0) this.fireAtPoint(u, point);
        } else if (this.rocketStandoff(u, point) < def.range) {
          const goal = this.rocketStandPoint(u, point, 4);
          this.moveUnit(u, goal.x, goal.y, dt, 4);
        }
      } else {
        this.moveUnit(u, point.x, point.y, dt, 4);
      }
      return;
    }

    if (order.type === 'work') {
      const def = UNITS[u.kind];
      if (!def.work) {
        u.order = null;
        return;
      }
      const d = dist(u.x, u.y, order.x, order.y);
      const reach = order.reach ?? 6;
      if (d > reach) {
        u.working = false;
        this.moveUnit(u, order.x, order.y, dt, reach);
      } else {
        u.working = true;
        u.stuckTimer = 0;
        u.path = null;
        this.applyWork(u, def.work, order, dt);
      }
      return;
    }

    if (order.type === 'attack') {
      const target = this.entityById(order.targetId);
      if (!target || target.owner === u.owner) {
        u.order = null;
        u.working = false;
        return;
      }
      u.working = false;
      const def = UNITS[u.kind];
      const d = this.distToTarget(u, target);
      const tp = this.targetPoint(u, target);
      if (d <= def.range) {
        u.path = null;
        u.stuckTimer = 0;
        u.facing = Math.atan2(tp.y - u.y, tp.x - u.x);
        if (u.kind !== 'rocket' || this.rocketCanHit(u, tp)) {
          if (u.cooldown <= 0) this.fireProjectile(u, target);
        } else if (this.rocketStandoff(u, tp) < def.range) {
          // не стреляем в крутую стену над собой — отходим на дистанцию
          const goal = this.rocketStandPoint(u, tp, 4);
          this.moveUnit(u, goal.x, goal.y, dt, 4);
        }
      } else {
        // на марше стреляем по всему, что попало в радиус
        if (u.kind === 'rocket' && u.cooldown <= 0) {
          const near = this.nearestEnemyInRange(u, def.range);
          if (near) this.fireProjectile(u, near);
        }
        this.moveUnit(u, target.x, target.y, dt, 4);
      }
    }
  }

  /* ------------------------------- movement ------------------------------ */

  private moveUnit(u: Unit, tx: number, ty: number, dt: number, stopDist: number): boolean {
    if (dist(u.x, u.y, tx, ty) <= stopDist) {
      u.path = null;
      return true;
    }

    u.repath -= dt;
    const direct = lineClear(this.nav, GRID_W, GRID_H, u.x, u.y, tx, ty);
    const goalMoved = dist(u.pathGoalX, u.pathGoalY, tx, ty) > 10;

    if (direct) {
      u.path = null;
    } else if (
      u.repath <= 0 ||
      !u.path ||
      u.pathIdx >= u.path.length ||
      goalMoved
    ) {
      const sx = Math.floor(u.x / CELL);
      const sy = Math.floor(u.y / CELL);
      const gx = Math.floor(tx / CELL);
      const gy = Math.floor(ty / CELL);
      u.path = findPath(this.nav, GRID_W, GRID_H, sx, sy, gx, gy, 30000);
      u.pathIdx = 0;
      u.repath = randRange(1.1, 1.8);
      u.pathGoalX = tx;
      u.pathGoalY = ty;
      if (u.path && u.path.length === 0) u.path = null;
    }

    let wx = tx;
    let wy = ty;

    if (u.path) {
      while (
        u.pathIdx < u.path.length - 1 &&
        lineClear(
          this.nav,
          GRID_W,
          GRID_H,
          u.x,
          u.y,
          u.path[u.pathIdx + 1].x,
          u.path[u.pathIdx + 1].y
        )
      ) {
        u.pathIdx++;
      }
      if (u.pathIdx < u.path.length) {
        const wp = u.path[u.pathIdx];
        wx = wp.x;
        wy = wp.y;
        if (dist(u.x, u.y, wx, wy) < 12) {
          u.pathIdx++;
          if (u.pathIdx >= u.path.length) u.path = null;
        }
      } else {
        u.path = null;
      }
    }

    const dx = wx - u.x;
    const dy = wy - u.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.001) return false;
    let dirx = dx / d;
    let diry = dy / d;

    // Крутой склон непреодолим. Застрявший на склоне юнит может съехать,
    // иначе пробуем объехать препятствие вдоль склона.
    const h0 = this.terrain.heightAt(u.x, u.y);
    const step = Math.min(u.speed * dt, d);
    const probe = Math.max(12, step);
    const curSteep = this.isSteepAt(u.x, u.y);

    const steepAhead = (rx: number, ry: number): boolean => {
      for (let t = 4; t <= probe; t += 4) {
        if (this.isSteepAt(u.x + rx * t, u.y + ry * t)) return true;
      }
      return false;
    };
    const dirOk = (rx: number, ry: number): boolean => {
      const ax = u.x + rx * probe;
      const ay = u.y + ry * probe;
      if (curSteep) {
        if (!this.isSteepAt(ax, ay)) return true;
        // если выхода нет — хотя бы съезжаем вниз
        return (this.terrain.heightAt(ax, ay) - h0) * CELL / probe < -0.05;
      }
      if (steepAhead(rx, ry)) return false;
      const grade = (this.terrain.heightAt(ax, ay) - h0) * CELL / probe;
      return Math.abs(grade) <= MAX_CELL_SLOPE;
    };

    if (!dirOk(dirx, diry)) {
      let slid = false;
      let bestScore = Infinity;
      let bx = dirx;
      let by = diry;
      for (const angle of [0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.8, -1.8]) {
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        const rx = dirx * ca - diry * sa;
        const ry = dirx * sa + diry * ca;
        if (!dirOk(rx, ry)) continue;
        const score = curSteep
          ? this.terrain.heightAt(u.x + rx * probe, u.y + ry * probe)
          : Math.abs((this.terrain.heightAt(u.x + rx * probe, u.y + ry * probe) - h0) * CELL / probe);
        if (score < bestScore) {
          bestScore = score;
          bx = rx;
          by = ry;
          slid = true;
        }
      }
      if (!slid) {
        u.stuckTimer += dt;
        u.path = null;
        u.repath = 0.35;
        return false;
      }
      dirx = bx;
      diry = by;
    }

    const h1 = this.terrain.heightAt(u.x + dirx * 14, u.y + diry * 14);
    const grade = clamp(h1 - h0, -1.2, 1.2);
    const slopeFactor = clamp(1 - grade * 0.85, 0.5, 1.55);
    const speed = u.speed * slopeFactor;
    const moveStep = Math.min(speed * dt, d);

    u.x += dirx * moveStep;
    u.y += diry * moveStep;
    if (moveStep > 0.05) u.stuckTimer = 0;
    u.facing = Math.atan2(diry, dirx);
    u.bob += dt * (1.6 + speed * 0.03);
    return dist(u.x, u.y, tx, ty) <= stopDist;
  }

  private resolveCollisions(): void {
    for (const u of this.units) {
      if (u.dead) continue;
      for (const b of this.buildings) {
        if (b.dead) continue;
        const hs = b.size / 2 + u.radius;
        const dx = u.x - b.x;
        const dy = u.y - b.y;
        if (Math.abs(dx) < hs && Math.abs(dy) < hs) {
          const px = hs - Math.abs(dx);
          const py = hs - Math.abs(dy);
          if (px < py) {
            u.x += (dx >= 0 ? 1 : -1) * (px + 0.05);
          } else {
            u.y += (dy >= 0 ? 1 : -1) * (py + 0.05);
          }
        }
      }
    }

    const n = this.units.length;
    for (let i = 0; i < n; i++) {
      const a = this.units[i];
      if (a.dead) continue;
      for (let j = i + 1; j < n; j++) {
        const b = this.units[j];
        if (b.dead) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const rr = a.radius + b.radius;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 < 0.0001) continue;
        const d = Math.sqrt(d2);
        const push = (rr - d) * 0.5;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }

    for (const u of this.units) {
      if (u.dead) continue;
      u.x = clamp(u.x, u.radius + 1, WORLD_W - u.radius - 1);
      u.y = clamp(u.y, u.radius + 1, WORLD_H - u.radius - 1);
    }
  }

  /* ------------------------------ projectiles ---------------------------- */

  private updateProjectiles(dt: number): void {
    for (const p of this.projectiles) {
      if (p.dead) continue;
      if (p.targetId != null) {
        const target = this.entityById(p.targetId);
        if (target) {
          const tp = this.targetPoint({ x: p.x, y: p.y }, target);
          p.tx = tp.x;
          p.ty = tp.y;
        }
      }
      p.px = p.x;
      p.py = p.y;
      const dx = p.tx - p.x;
      const dy = p.ty - p.y;
      const d = Math.hypot(dx, dy);
      const step = p.speed * dt;
      if (d <= step + 3) {
        p.x = p.tx;
        p.y = p.ty;
        this.impact(p);
        p.dead = true;
      } else {
        p.x += (dx / d) * step;
        p.y += (dy / d) * step;
      }
    }
  }

  private impact(p: Projectile): void {
    this.terrain.addCircle(p.x, p.y, p.craterRadius, p.craterDepth);
    this.stats.craters++;
    this.addParticles(p.x, p.y, 18, {
      color: '#ffb066',
      speed: 90,
      life: 0.6,
      size: 2,
      gravity: 30
    });
    this.addParticles(p.x, p.y, 8, {
      color: '#5c5148',
      speed: 50,
      life: 1.1,
      size: 3,
      gravity: -4
    });
    this.shake = Math.min(10, this.shake + 4);
    this.sfx('boom', p.x, p.y);

    for (const u of this.units) {
      if (u.dead || u.owner === p.owner) continue;
      const d = dist(p.x, p.y, u.x, u.y);
      if (d <= p.splash + u.radius) {
        const k = 1 - (d / (p.splash + u.radius)) * 0.55;
        this.damageEntity(u, p.damage * k);
      }
    }
    for (const b of this.buildings) {
      if (b.dead || b.owner === p.owner) continue;
      const nearest = this.nearestPointOnBuilding({ x: p.x, y: p.y }, b);
      if (dist(p.x, p.y, nearest.x, nearest.y) <= p.splash) {
        this.damageEntity(b, p.damage * 0.8);
      }
    }
  }

  damageEntity(e: Unit | Building, amount: number): void {
    if (e.dead) return;
    e.hp -= amount;
    e.hitFlash = 0.14;
    if (e.hp <= 0) this.killEntity(e);
  }

  private killEntity(e: Unit | Building): void {
    if (e.dead) return;
    e.dead = true;
    const isBuilding = 'progress' in e;
    if (isBuilding) {
      const b = e as Building;
      this.rebuildBlocked();
      this.addParticles(b.x, b.y, 26, {
        color: '#ff8a52',
        speed: 110,
        life: 0.9,
        size: 2.4,
        gravity: 25
      });
      this.addParticles(b.x, b.y, 14, {
        color: '#4a4b42',
        speed: 60,
        life: 1.4,
        size: 4,
        gravity: -3
      });
      this.shake = Math.min(14, this.shake + 8);
      this.sfx('explode', b.x, b.y);
      const destroyed = b.kind === 'base' ? 'уничтожена' : 'уничтожен';
      if (b.owner === 0) {
        this.notify(`${BUILDINGS[b.kind].name} ${destroyed}`, true);
      } else {
        this.notify(`${BUILDINGS[b.kind].name} противника ${destroyed}`);
      }
    } else {
      const u = e as Unit;
      this.addParticles(u.x, u.y, 10, {
        color: TEAMS[u.owner].color,
        speed: 60,
        life: 0.7,
        size: 1.7,
        gravity: 20
      });
      this.sfx('unitdown', u.x, u.y);
      if (u.owner === 0) this.stats.losses++;
      else this.stats.kills++;
    }
  }

  /* --------------------------- particles & markers ----------------------- */

  addParticles(
    x: number,
    y: number,
    count: number,
    opts: Partial<{
      color: string;
      speed: number;
      life: number;
      size: number;
      gravity: number;
    }> = {}
  ): void {
    const color = opts.color ?? '#ffffff';
    const speed = opts.speed ?? 40;
    const life = opts.life ?? 0.6;
    const size = opts.size ?? 1.5;
    const gravity = opts.gravity ?? 0;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * randRange(0.3, 1);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: life * randRange(0.6, 1.2),
        maxLife: life,
        size: size * randRange(0.6, 1.4),
        color,
        gravity
      });
    }
    if (this.particles.length > 600) {
      this.particles.splice(0, this.particles.length - 600);
    }
  }

  addMarker(x: number, y: number, kind: Marker['kind'], color: string): void {
    this.markers.push({ x, y, life: 0.8, maxLife: 0.8, kind, color });
    if (this.markers.length > 40) this.markers.shift();
  }

  private updateParticles(dt: number): void {
    const alive: typeof this.particles = [];
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.vx *= 0.98;
      p.vy *= 0.98;
      alive.push(p);
    }
    this.particles = alive;
  }

  private updateMarkers(dt: number): void {
    for (const m of this.markers) m.life -= dt;
    this.markers = this.markers.filter((m) => m.life > 0);
  }

  /* ----------------------------- environment ----------------------------- */

  private updateEnvironment(dt: number): void {
    this.terrain.updateCracks(dt);

    if (this.time >= this.nextCollapse) {
      this.nextCollapse = this.time + randRange(COLLAPSE_INTERVAL[0], COLLAPSE_INTERVAL[1]);
      this.triggerCollapse();
    }

    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      if (this.time < m.impactAt) continue;
      this.impactMeteor(m);
      this.meteors.splice(i, 1);
    }

    if (this.time >= this.nextMeteor) {
      this.nextMeteor = this.time + randRange(METEOR_INTERVAL[0], METEOR_INTERVAL[1]);
      this.launchMeteor();
    }
  }

  private randomTerrainPoint(margin: number): Vec {
    return {
      x: randRange(margin, WORLD_W - margin),
      y: randRange(margin, WORLD_H - margin)
    };
  }

  private triggerCollapse(): void {
    const p = this.randomTerrainPoint(60);
    const radius = randRange(32, 58);
    const power = -randRange(0.45, 1.05);
    this.terrain.addCircle(p.x, p.y, radius, power);
    this.terrain.addCircle(
      p.x + randRange(-radius * 0.5, radius * 0.5),
      p.y + randRange(-radius * 0.5, radius * 0.5),
      radius * 0.65,
      power * 0.6
    );
    this.addParticles(p.x, p.y, 26, {
      color: '#8a7458',
      speed: 55,
      life: 1.2,
      size: 3.2,
      gravity: 8
    });
    this.addParticles(p.x, p.y, 12, {
      color: '#4d4438',
      speed: 32,
      life: 1.5,
      size: 4,
      gravity: -2
    });
    this.addMarker(p.x, p.y, 'move', '#c9a57a');
    this.shake = Math.min(14, this.shake + 7);
    this.sfx('collapse', p.x, p.y);
    this.notify('Обвал грунта', true);
  }

  private launchMeteor(): void {
    const p = this.randomTerrainPoint(84);
    const radius = randRange(44, 68);
    this.meteors.push({
      id: nextId++,
      x: p.x,
      y: p.y,
      startAt: this.time,
      impactAt: this.time + 2.4,
      radius,
      power: randRange(1.1, 2.0)
    });
    this.sfx('meteorwarn', p.x, p.y);
    this.notify('Метеорит на подходе', true);
  }

  private impactMeteor(m: Meteor): void {
    this.terrain.addCircle(m.x, m.y, m.radius, m.power);
    this.terrain.addCircle(
      m.x + randRange(-14, 14),
      m.y + randRange(-14, 14),
      m.radius * 0.55,
      m.power * 0.55
    );
    this.addParticles(m.x, m.y, 30, {
      color: '#ffb066',
      speed: 130,
      life: 0.8,
      size: 2.6,
      gravity: 26
    });
    this.addParticles(m.x, m.y, 20, {
      color: '#6b5a44',
      speed: 70,
      life: 1.4,
      size: 3.6,
      gravity: -3
    });
    this.addMarker(m.x, m.y, 'attack', '#ffb35a');
    this.shake = Math.min(18, this.shake + 14);
    this.sfx('meteor', m.x, m.y);
    this.notify('Метеорит насыпал гору');
  }

  /* --------------------------------- update ------------------------------ */

  update(dt: number): void {
    if (this.state !== 'playing' || this.paused) return;
    dt = Math.min(dt, 0.1);
    this.time += dt;
    this.bot?.update(dt);
    this.updateEconomy(dt);
    this.updateBrush(dt);
    this.updatePaintMarks(dt);
    this.updateEnvironment(dt);
    this.navTimer -= dt;
    if (this.navTimer <= 0 && this.terrain.revision !== this.navRevision) {
      this.rebuildNav();
      this.navTimer = 0.2;
    }
    this.updateBuildings(dt);
    for (const u of this.units) this.updateUnit(u, dt);
    this.resolveCollisions();
    this.updateProjectiles(dt);
    this.projectiles = this.projectiles.filter((p) => !p.dead);
    this.updateParticles(dt);
    this.updateMarkers(dt);
    this.shake = Math.max(0, this.shake - dt * 26);
    if (this.placement) this.updatePlacementValidity();

    this.checkTimer -= dt;
    if (this.checkTimer <= 0) {
      this.checkTimer = 0.5;
      this.cleanup();
      this.checkVictory();
    }
  }

  private updateBuildings(dt: number): void {
    for (const b of this.buildings) {
      if (b.dead) continue;
      b.hitFlash = Math.max(0, b.hitFlash - dt);
      if (b.progress < 1) {
        const def = BUILDINGS[b.kind];
        b.progress = Math.min(1, b.progress + dt / def.time);
        b.hp = Math.min(b.maxHp, b.hp + (b.maxHp * 0.85 * dt) / def.time);
        if (b.progress >= 1) {
          b.hp = b.maxHp;
          this.addParticles(b.x, b.y, 10, {
            color: TEAMS[b.owner].color,
            speed: 40,
            life: 0.8,
            size: 1.6,
            gravity: -4
          });
          this.sfx('complete', b.x, b.y);
          if (b.owner === 0) {
            this.notify(`${def.name} ${b.kind === 'base' ? 'готова' : 'построен'}`);
          }
        }
      } else if (b.kind === 'factory' && b.queue.length > 0) {
        const item = b.queue[0];
        item.progress += dt;
        if (item.progress >= item.time) this.spawnFromFactory(b);
      }

      const quality = this.foundationQuality(b.kind, b.x, b.y);
      b.stress = quality.rate;
      if (b.progress >= 1 && quality.rate > 0) {
        b.hp -= quality.rate * dt;
        if (Math.random() < dt * 1.1) {
          this.addParticles(
            b.x + randRange(-b.size * 0.4, b.size * 0.4),
            b.y + randRange(-b.size * 0.4, b.size * 0.4),
            1,
            { color: '#c9a57a', speed: 12, life: 0.8, size: 1.6, gravity: 6 }
          );
        }
        if (b.hp <= 0) {
          this.killEntity(b);
          continue;
        }
      }
    }
  }

  foundationQuality(
    kind: BuildingKind,
    wx: number,
    wy: number
  ): { stable: boolean; rate: number; roughness: number; offset: number } {
    const def = BUILDINGS[kind];
    const hs = def.size / 2 + 3;
    const x0 = Math.max(0, Math.floor((wx - hs) / CELL));
    const y0 = Math.max(0, Math.floor((wy - hs) / CELL));
    const x1 = Math.min(GRID_W - 1, Math.floor((wx + hs - 0.01) / CELL));
    const y1 = Math.min(GRID_H - 1, Math.floor((wy + hs - 0.01) / CELL));
    let min = Infinity;
    let max = -Infinity;
    let sumAbs = 0;
    let n = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const h = this.terrain.get(x, y);
        if (h < min) min = h;
        if (h > max) max = h;
        sumAbs += Math.abs(h);
        n++;
      }
    }
    if (n === 0) return { stable: true, rate: 0, roughness: 0, offset: 0 };
    const roughness = max - min;
    const offset = sumAbs / n;
    const stable = roughness <= 0.12 && offset <= ZERO_TOL;
    const severity =
      Math.max(0, roughness - 0.08) * 1.3 + Math.max(0, offset - ZERO_TOL) * 0.9;
    const rate = stable ? 0 : 4 + severity * 14;
    return { stable, rate, roughness, offset };
  }

  private cleanup(): void {
    this.units = this.units.filter((u) => !u.dead);
    this.buildings = this.buildings.filter((b) => !b.dead);
    const alive = new Set(this.units.map((u) => u.id));
    this.selectedUnits = this.selectedUnits.filter((id) => alive.has(id));
    if (this.selectedBuildingId != null) {
      if (!this.buildings.some((b) => b.id === this.selectedBuildingId && !b.dead)) {
        this.selectedBuildingId = null;
      }
    }
    if (this.placement) {
      let hasBase = false;
      for (const b of this.buildings) {
        if (!b.dead && b.owner === 0 && b.kind === 'base' && b.progress >= 1) hasBase = true;
      }
      if (!hasBase) this.placement = null;
    }
  }

  private checkVictory(): void {
    if (this.state !== 'playing') return;
    const pAlive =
      this.units.some((u) => !u.dead && u.owner === 0) ||
      this.buildings.some((b) => !b.dead && b.owner === 0);
    const eAlive =
      this.units.some((u) => !u.dead && u.owner === 1) ||
      this.buildings.some((b) => !b.dead && b.owner === 1);
    if (!pAlive || !eAlive) {
      this.state = 'over';
      this.winner = !pAlive && !eAlive ? null : pAlive ? 0 : 1;
      this.placement = null;
      this.activeTool = null;
      this.brush = null;
      this.paintMarks = [];
      this.sfx(this.winner === 0 ? 'victory' : 'defeat', 0, 0);
      this.onGameOver?.();
    }
  }

  /* --------------------------------- utils ------------------------------- */

  notify(text: string, bad = false): void {
    this.onNotify?.(text, bad);
  }

  sfx(name: string, x: number, y: number): void {
    this.onSfx?.(name, x, y);
  }

  togglePause(): void {
    if (this.state !== 'playing') return;
    this.paused = !this.paused;
  }

  cycleSpeed(): void {
    this.speed = this.speed === 1 ? 2 : this.speed === 2 ? 3 : 1;
  }
}
