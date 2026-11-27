import {
  BUILDINGS,
  CELL,
  DIFFICULTY,
  GRID_H,
  GRID_W,
  MID_X,
  UNITS,
  WORLD_H,
  WORLD_W
} from './config';
import type { Game } from './game';
import { findPath } from './pathfinding';
import type { Building, DifficultyDef, DifficultyKey, Unit, UnitKind, Vec } from './types';
import { clamp, dist, randRange } from './utils';

interface RescueJob {
  unitId: number;
  until: number;
  points: Vec[];
  radius: number;
  rate: number;
  cost: number;
  dust: number;
}

export class Bot {
  private game: Game;
  private cfg: DifficultyDef;
  private timer = 1.4;
  private waveTimer = 0;
  private harassTimer = 18;
  private waveSize: number;
  private targetFlatten: number;
  private reserve: number;
  private nextDigger = true;
  private rescueCooldown = new Map<number, number>();
  private rescueAssignUntil = new Map<number, number>();
  private rescueJobs: RescueJob[] = [];
  private rescueFire: Array<{
    rocketId: number;
    targetId: number;
    until: number;
    x: number;
    y: number;
  }> = [];

  constructor(game: Game, difficulty: DifficultyKey) {
    this.game = game;
    this.cfg = DIFFICULTY[difficulty];
    this.waveSize = this.cfg.wave;
    this.targetFlatten = difficulty === 'easy' ? 2 : 3;
    this.reserve = difficulty === 'hard' ? 10 : 25;
    this.timer = 1.2;
  }

  update(dt: number): void {
    this.timer -= dt;
    this.waveTimer += dt;
    this.harassTimer += dt;
    this.updateRescue(dt);
    this.updateRescueFire();
    if (this.timer <= 0) {
      this.timer = this.cfg.interval * randRange(0.85, 1.15);
      this.think();
    }
  }

  private ownUnits(kind?: UnitKind): Unit[] {
    return this.game.units.filter(
      (u) => !u.dead && u.owner === 1 && (kind == null || u.kind === kind)
    );
  }

  private ownBuildings(kind?: 'base' | 'factory'): Building[] {
    return this.game.buildings.filter(
      (b) => !b.dead && b.owner === 1 && (kind == null || b.kind === kind)
    );
  }

  private aliveBuildings(): Building[] {
    return this.ownBuildings();
  }

  private base(): Building | null {
    return this.ownBuildings('base').find((b) => b.progress >= 1) ?? null;
  }

  private think(): void {
    if (this.game.state !== 'playing') return;
    const base = this.base();
    const buildings = this.aliveBuildings();
    if (!base && buildings.length === 0) return;

    this.rescueStuck();
    this.defend();

    if (base) this.manageBuildings(base);

    this.manageProduction();

    const flatteners = this.ownUnits('flatten');
    for (const u of flatteners) {
      if (!u.order) this.assignFlatten(u);
    }

    this.manageHarass();
    this.manageWave(base);
  }

  /* -------------------------------- defense ------------------------------ */

  private defend(): void {
    const enemyUnits = this.game.units.filter((u) => !u.dead && u.owner === 0);
    if (enemyUnits.length === 0) return;
    const places = this.aliveBuildings();
    let threat: Unit | null = null;
    let threatD = Infinity;
    for (const e of enemyUnits) {
      for (const b of places) {
        const d = dist(e.x, e.y, b.x, b.y);
        if (d < 360 && d < threatD) {
          threat = e;
          threatD = d;
        }
      }
    }
    if (!threat) return;
    const rockets = this.ownUnits('rocket');
    if (rockets.length === 0) return;
    const target = threat;
    this.game.issueOrders(rockets, target.x, target.y, target);
  }

  /* ------------------------------- building ------------------------------ */

  private manageBuildings(base: Building): void {
    const factories = this.ownBuildings('factory');
    const p = this.game.enemy;
    const factoryCost = BUILDINGS.factory.cost;

    const wantFactory = factories.length < (this.game.time > 210 ? 2 : 1);
    if (wantFactory && p.energy >= factoryCost + 65) {
      const spot = this.findBuildSpot(base, 'factory');
      if (spot) this.game.tryBuild(1, 'factory', spot.x, spot.y);
    }

    const bases = this.ownBuildings('base');
    if (
      this.game.time > 260 &&
      bases.length < 2 &&
      p.energy > 620 &&
      factories.length >= 2
    ) {
      const spot = this.findBuildSpot(base, 'base');
      if (spot) this.game.tryBuild(1, 'base', spot.x, spot.y);
    }
  }

  private findBuildSpot(base: Building, kind: 'base' | 'factory'): { x: number; y: number } | null {
    const half = BUILDINGS[kind].size / 2;
    const radii = [74, 100, 128, 158, 188, 218, 250];
    const baseAngles = [Math.PI, Math.PI * 0.72, Math.PI * 1.28, Math.PI * 0.5, Math.PI * 1.5];
    let fallback: { x: number; y: number } | null = null;
    for (const r of radii) {
      for (let k = 0; k < 10; k++) {
        const a =
          baseAngles[k % baseAngles.length] +
          (Math.floor(k / baseAngles.length) * Math.PI) / 5 +
          randRange(-0.12, 0.12);
        const x = clamp(base.x + Math.cos(a) * r, half + 20, WORLD_W - half - 20);
        const y = clamp(base.y + Math.sin(a) * r, half + 20, WORLD_H - half - 20);
        if (x < MID_X + half + 10) continue;
        if (!this.game.canPlace(kind, x, y, 1).ok) continue;
        if (this.game.foundationQuality(kind, x, y).stable) return { x, y };
        if (!fallback) fallback = { x, y };
      }
    }
    return fallback;
  }

  /* ------------------------------- production ---------------------------- */

  private manageProduction(): void {
    const factories = this.ownBuildings('factory').filter((b) => b.progress >= 1);
    if (factories.length === 0) return;

    const counts: Record<UnitKind, number> = { rocket: 0, digger: 0, hill: 0, flatten: 0 };
    for (const u of this.ownUnits()) counts[u.kind]++;
    let queued = 0;
    for (const f of factories) {
      for (const q of f.queue) {
        counts[q.kind]++;
        queued++;
      }
    }

    const p = this.game.enemy;
    const armyTarget = Math.min(20, this.waveSize + 3 + Math.floor(this.game.time / 40));

    for (const f of factories) {
      if (f.queue.length >= 2) break;
      let kind: UnitKind = 'rocket';
      if (counts.flatten < this.targetFlatten && this.game.time < 420) {
        kind = 'flatten';
      } else if (counts.rocket < armyTarget) {
        kind = 'rocket';
      } else {
        const r = Math.random();
        if (r < 0.5) kind = 'rocket';
        else if (r < 0.72) kind = 'digger';
        else if (r < 0.9) kind = 'hill';
        else kind = 'flatten';
      }
      const def = UNITS[kind];
      if (p.energy < def.cost + this.reserve) continue;
      if (!this.game.queueUnit(f, kind)) continue;
      counts[kind]++;
      queued++;
      if (queued >= 2) break;
    }
  }

  /* ------------------------------ terramorph ----------------------------- */

  private assignFlatten(u: Unit): void {
    const best = this.findFlattenSpot(u);
    if (best) {
      this.game.issueOrders([u], best.x, best.y);
    }
  }

  private findFlattenSpot(self: Unit): { x: number; y: number } | null {
    const t = this.game.terrain;
    let bestScore = 0.32;
    let best: { x: number; y: number } | null = null;
    const others = this.ownUnits('flatten').filter((u) => u !== self && u.order?.type === 'work');

    for (let i = 0; i < 42; i++) {
      const x = randRange(MID_X + 35, WORLD_W - 35);
      const y = randRange(35, WORLD_H - 35);
      if (this.game.isBlockedAt(x, y)) continue;
      let tooClose = false;
      for (const o of others) {
        if (o.order?.type === 'work' && dist(x, y, o.order.x, o.order.y) < 55) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      const cx = Math.floor(x / CELL);
      const cy = Math.floor(y / CELL);
      let score = 0;
      let n = 0;
      for (let dy = -4; dy <= 4; dy += 2) {
        for (let dx = -4; dx <= 4; dx += 2) {
          score += Math.abs(t.get(cx + dx, cy + dy));
          n++;
        }
      }
      score /= n;
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }

    return best;
  }

  private manageHarass(): void {
    if (this.harassTimer < 34) return;
    const diggers = this.ownUnits('digger').filter((u) => !u.order);
    const hills = this.ownUnits('hill').filter((u) => !u.order);
    const pool = this.nextDigger ? diggers : hills;
    const fallback = this.nextDigger ? hills : diggers;
    const unit = pool[0] ?? fallback[0];
    if (!unit) return;

    const target = this.findEnemyFlatSpot();
    if (!target) return;
    this.game.issueOrders([unit], target.x, target.y);
    this.nextDigger = !this.nextDigger;
    this.harassTimer = 26 + Math.random() * 20;
  }

  private findEnemyFlatSpot(): { x: number; y: number } | null {
    const t = this.game.terrain;
    let bestScore = 1;
    let best: { x: number; y: number } | null = null;
    for (let i = 0; i < 55; i++) {
      const x = randRange(30, MID_X - 30);
      const y = randRange(30, WORLD_H - 30);
      const cx = Math.floor(x / CELL);
      const cy = Math.floor(y / CELL);
      let zero = 0;
      for (let dy = -3; dy <= 3; dy += 2) {
        for (let dx = -3; dx <= 3; dx += 2) {
          if (t.zeroAt(cx + dx, cy + dy)) zero++;
          if (Math.abs(t.get(cx + dx, cy + dy)) > 0.6) zero -= 0.4;
        }
      }
      const score = zero + Math.random() * 2;
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
    return best;
  }

  /* ----------------------------- rescue stuck ---------------------------- */

  private rescueStuck(): void {
    const t = this.game.time;
    for (const u of this.ownUnits()) {
      const ready = (this.rescueCooldown.get(u.id) ?? 0) <= t;
      if (u.stuckTimer < 2.2) {
        // Юнит просто стоит на крутом склоне после работы — уводим его
        // на ближайшую проходимую землю, иначе следующая поездка сорвётся.
        if (ready && !u.order && this.game.isSteepAt(u.x, u.y)) {
          const open = this.findOpenSpot(u, u.x >= MID_X) ?? this.findOpenSpot(u, false);
          if (open) {
            this.rescueCooldown.set(u.id, t + 8);
            this.game.issueOrders([u], open.x, open.y, null, 'move');
            this.game.addMarker(open.x, open.y, 'move', '#ff7a4d');
          }
        }
        continue;
      }
      if (!this.nearSteep(u) || !ready) continue;
      this.rescueCooldown.set(u.id, t + 12);
      if (u.x >= MID_X + 46) {
        if (this.rescueJobs.length < 2) this.rescueWithTerraform(u);
      } else {
        this.rescueWithUnits(u);
      }
    }
  }

  /** Есть ли рядом с юнитом крутой склон, из-за которого он мог застрять. */
  private nearSteep(u: Unit): boolean {
    if (this.game.isSteepAt(u.x, u.y)) return true;
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5;
      for (const r of [18, 30]) {
        if (this.game.isSteepAt(u.x + Math.cos(a) * r, u.y + Math.sin(a) * r)) return true;
      }
    }
    return false;
  }

  /** Ближайшая проходимая точка, куда можно проложить путь от юнита. */
  private findOpenSpot(u: Unit, ownHalfOnly: boolean): Vec | null {
    for (let r = 22; r <= 170; r += 14) {
      let best: Vec | null = null;
      for (let i = 0; i < 24; i++) {
        const a = (i * Math.PI) / 12 + r * 0.11;
        const x = u.x + Math.cos(a) * r;
        const y = u.y + Math.sin(a) * r;
        if (x < 24 || y < 24 || x > WORLD_W - 24 || y > WORLD_H - 24) continue;
        if (ownHalfOnly && x < MID_X + 44) continue;
        if (this.game.isBlockedAt(x, y) || this.game.isSteepAt(x, y)) continue;
        if (!best) best = { x, y };
      }
      if (best) return best;
    }
    return null;
  }

  /** Терраформирование своей половины: бот «рисует» ровный коридор к юниту. */
  private rescueWithTerraform(u: Unit): void {
    if (this.rescueJobs.some((j) => j.unitId === u.id)) return;
    const open = this.findOpenSpot(u, true);
    const base = this.base();
    const goal: Vec =
      open ?? (base ? { x: base.x, y: base.y } : { x: (MID_X + WORLD_W) / 2, y: u.y });
    const d = Math.max(1, dist(u.x, u.y, goal.x, goal.y));
    const ux = (goal.x - u.x) / d;
    const uy = (goal.y - u.y) / d;
    const points: Vec[] = [{ x: u.x, y: u.y }];
    for (let i = 1; i <= 2; i++) {
      const step = Math.min(55 * i, d);
      points.push({
        x: clamp(u.x + ux * step, MID_X + 44, WORLD_W - 24),
        y: clamp(u.y + uy * step, 24, WORLD_H - 24)
      });
    }
    this.rescueJobs.push({
      unitId: u.id,
      until: this.game.time + 9,
      points,
      radius: 38,
      rate: 0.9,
      cost: 6,
      dust: 0
    });
    this.game.addMarker(u.x, u.y, 'work', '#ff7a4d');
    this.game.addParticles(u.x, u.y, 10, {
      color: '#ff7a4d',
      speed: 35,
      life: 0.7,
      size: 1.6,
      gravity: 0
    });
  }

  private updateRescue(dt: number): void {
    if (this.rescueJobs.length === 0) return;
    const p = this.game.enemy;
    for (let i = this.rescueJobs.length - 1; i >= 0; i--) {
      const job = this.rescueJobs[i];
      const u = this.game.units.find((x) => x.id === job.unitId && !x.dead && x.owner === 1);
      const free = u && !this.game.isSteepAt(u.x, u.y) && u.stuckTimer < 0.3;
      if (!u || free || this.game.time > job.until) {
        this.rescueJobs.splice(i, 1);
        continue;
      }
      const cost = job.cost * dt;
      if (p.energy < cost) continue;
      p.energy -= cost;
      const n = job.points.length;
      for (const pt of job.points) {
        this.game.terrain.levelCircle(pt.x, pt.y, job.radius, 0, job.rate / n, dt);
      }
      job.dust -= dt;
      if (job.dust <= 0) {
        job.dust = 0.16;
        const pt = job.points[Math.floor(Math.random() * n)];
        this.game.addPaintMark(pt.x, pt.y, job.radius, '#ff7a4d');
        this.game.addParticles(pt.x + randRange(-12, 12), pt.y + randRange(-12, 12), 1, {
          color: '#c9a57a',
          speed: 18,
          life: 0.6,
          size: 1.5,
          gravity: -4
        });
      }
    }
  }

  /** Освобождение юнита на чужой половине: терраформеры или ракеты. */
  private rescueWithUnits(u: Unit): void {
    const open = this.findOpenSpot(u, false);
    const gap = open ? dist(u.x, u.y, open.x, open.y) : 0;
    // Терраформер может встать на ближайшей открытой точке и обработать
    // юнит, только если тот попадает в радиус его работы.
    const terraAim: Vec = open ?? { x: u.x, y: u.y };
    // Ракеты бьют по барьеру между юнитом и открытой землёй.
    let rocketAim: Vec = { x: u.x, y: u.y };
    if (open) {
      const ux = (open.x - u.x) / Math.max(1, gap);
      const uy = (open.y - u.y) / Math.max(1, gap);
      const step = clamp(gap - 8, 20, 42);
      rocketAim = { x: u.x + ux * step, y: u.y + uy * step };
    }

    const t = this.game.time;
    const terra = this.ownUnits()
      .filter(
        (x) =>
          x.kind !== 'rocket' &&
          x.stuckTimer < 1.2 &&
          (this.rescueAssignUntil.get(x.id) ?? 0) <= t
      )
      .sort((a, b) => {
        const pa = a.kind === 'flatten' ? 0 : a.kind === 'hill' ? 1 : 2;
        const pb = b.kind === 'flatten' ? 0 : b.kind === 'hill' ? 1 : 2;
        return pa - pb || dist(a.x, a.y, u.x, u.y) - dist(b.x, b.y, u.x, u.y);
      });

    for (const c of terra) {
      const work = UNITS[c.kind].work;
      if (!work) continue;
      if (gap > work.radius + 8) continue;
      if (!this.canReach(c, terraAim.x, terraAim.y)) continue;
      this.game.issueRescueWork(c, u.x, u.y, work.radius);
      this.rescueAssignUntil.set(c.id, t + 14);
      this.game.addMarker(u.x, u.y, 'work', '#ff7a4d');
      return;
    }

    const rockets = this.ownUnits('rocket')
      .filter((x) => x.stuckTimer < 1.2 && dist(x.x, x.y, u.x, u.y) < 700)
      .sort(
        (a, b) => dist(a.x, a.y, rocketAim.x, rocketAim.y) - dist(b.x, b.y, rocketAim.x, rocketAim.y)
      )
      .slice(0, 2);
    if (rockets.length > 0) {
      this.game.issueOrders(rockets, rocketAim.x, rocketAim.y, null, 'act');
      this.game.addMarker(rocketAim.x, rocketAim.y, 'attack', '#ff7a4d');
      for (const r of rockets) {
        this.rescueFire.push({
          rocketId: r.id,
          targetId: u.id,
          until: t + 14,
          x: rocketAim.x,
          y: rocketAim.y
        });
      }
    }
  }

  /** Прекращает обстрел, как только застрявший юнит выбрался. */
  private updateRescueFire(): void {
    if (this.rescueFire.length === 0) return;
    for (let i = this.rescueFire.length - 1; i >= 0; i--) {
      const f = this.rescueFire[i];
      const target = this.game.units.find((u) => u.id === f.targetId && !u.dead);
      const rocket = this.game.units.find(
        (u) => u.id === f.rocketId && !u.dead && u.owner === 1
      );
      const done =
        !target ||
        !rocket ||
        this.game.time > f.until ||
        !this.game.isSteepAt(target.x, target.y);
      if (!done) continue;
      if (
        rocket &&
        rocket.order?.type === 'attackGround' &&
        dist(rocket.order.x, rocket.order.y, f.x, f.y) < 12
      ) {
        rocket.order = null;
        rocket.path = null;
        rocket.working = false;
      }
      this.rescueFire.splice(i, 1);
    }
  }

  private canReach(u: Unit, x: number, y: number): boolean {
    const path = findPath(
      this.game.nav,
      GRID_W,
      GRID_H,
      Math.floor(u.x / CELL),
      Math.floor(u.y / CELL),
      Math.floor(x / CELL),
      Math.floor(y / CELL),
      30000
    );
    return path != null;
  }

  /* --------------------------------- waves ------------------------------- */

  private manageWave(base: Building | null): void {
    const rockets = this.ownUnits('rocket');
    if (rockets.length < this.waveSize || this.waveTimer < 12) return;

    const target = this.pickAttackTarget(base);
    if (!target) return;
    this.game.issueOrders(rockets, target.x, target.y, target);
    this.waveTimer = 0;
    this.waveSize = Math.min(16, this.waveSize + 1);
  }

  private pickAttackTarget(base: Building | null): Building | Unit | null {
    const playerBuildings = this.game.buildings.filter((b) => !b.dead && b.owner === 0);
    const playerUnits = this.game.units.filter((u) => !u.dead && u.owner === 0);
    const pBase = playerBuildings.find((b) => b.kind === 'base');
    if (pBase) return pBase;
    if (playerBuildings.length > 0) {
      const from = base ?? { x: WORLD_W, y: WORLD_H / 2 };
      playerBuildings.sort((a, b) => dist(from.x, from.y, a.x, a.y) - dist(from.x, from.y, b.x, b.y));
      return playerBuildings[0];
    }
    if (playerUnits.length > 0) {
      const from = base ?? { x: WORLD_W, y: WORLD_H / 2 };
      playerUnits.sort((a, b) => dist(from.x, from.y, a.x, a.y) - dist(from.x, from.y, b.x, b.y));
      return playerUnits[0];
    }
    return null;
  }
}
