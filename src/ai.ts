import {
  BUILDINGS,
  CELL,
  DIFFICULTY,
  MID_X,
  UNITS,
  WORLD_H,
  WORLD_W
} from './config';
import type { Game } from './game';
import type { Building, DifficultyDef, DifficultyKey, Unit, UnitKind } from './types';
import { clamp, dist, randRange } from './utils';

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
    const unit = this.nextDigger ? diggers[0] : hills[0];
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
