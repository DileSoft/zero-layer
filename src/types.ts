export type TeamId = 0 | 1;

export type UnitKind = 'rocket' | 'digger' | 'hill' | 'flatten';
export type BuildingKind = 'base' | 'factory';
export type DifficultyKey = 'easy' | 'normal' | 'hard';
export type WorkKind = 'dig' | 'hill' | 'flatten';
export type TerrainTool = 'flatten' | 'dig' | 'hill' | 'erase';

export interface ToolDef {
  key: TerrainTool;
  name: string;
  desc: string;
  costPerSecond: number;
  rate: number;
  radius: number;
  color: string;
  glyph: string;
  hotkey: string;
}

export interface Vec {
  x: number;
  y: number;
}

export interface WorkDef {
  kind: WorkKind;
  radius: number;
  target: number;
  rate: number;
  energyPerSecond: number;
}

export interface UnitDef {
  key: UnitKind;
  name: string;
  short: string;
  cost: number;
  time: number;
  hp: number;
  speed: number;
  radius: number;
  range: number;
  fireCd: number;
  damage: number;
  splash: number;
  work: WorkDef | null;
  color: string;
  glyph: string;
  desc: string;
}

export interface BuildingDef {
  key: BuildingKind;
  name: string;
  cost: number;
  time: number;
  hp: number;
  size: number;
  desc: string;
}

export type Order =
  | { type: 'move'; x: number; y: number }
  | { type: 'attack'; targetId: number }
  | { type: 'attackGround'; x: number; y: number }
  | { type: 'work'; x: number; y: number; reach?: number };

export interface Unit {
  id: number;
  owner: TeamId;
  kind: UnitKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  radius: number;
  speed: number;
  order: Order | null;
  path: Vec[] | null;
  pathIdx: number;
  pathGoalX: number;
  pathGoalY: number;
  repath: number;
  cooldown: number;
  facing: number;
  working: boolean;
  workPulse: number;
  dead: boolean;
  hitFlash: number;
  bob: number;
  scanTimer: number;
  dustTimer: number;
  /** Сколько секунд юнит не может сдвинуться с места из-за рельефа. */
  stuckTimer: number;
  anchorX: number;
  anchorY: number;
  autoTargetId: number | null;
}

export interface QueueItem {
  kind: UnitKind;
  progress: number;
  time: number;
}

export interface Building {
  id: number;
  owner: TeamId;
  kind: BuildingKind;
  x: number;
  y: number;
  size: number;
  hp: number;
  maxHp: number;
  progress: number;
  queue: QueueItem[];
  rally: Vec | null;
  dead: boolean;
  hitFlash: number;
  /** Потеря прочности из-за неровного фундамента, HP/с. */
  stress: number;
}

/** Состояние активного мазка кистью. */
export interface BrushStroke {
  tool: TerrainTool;
  x: number;
  y: number;
  lastX: number;
  lastY: number;
  originX: number;
  originY: number;
  /** 0..1 — насколько долго кисть держат на одном месте. */
  charge: number;
  paused: boolean;
  warned: boolean;
  eraseTimer: number;
  markId: number;
}

/** Полупрозрачный след от кисти, тает после мазка. */
export interface PaintMark {
  id: number;
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  color: string;
}

/** Метеорит, падающий с неба и насыпающий гору. */
export interface Meteor {
  id: number;
  x: number;
  y: number;
  startAt: number;
  impactAt: number;
  radius: number;
  power: number;
}

export interface Projectile {
  id: number;
  owner: TeamId;
  x: number;
  y: number;
  px: number;
  py: number;
  tx: number;
  ty: number;
  targetId: number | null;
  speed: number;
  damage: number;
  splash: number;
  craterRadius: number;
  craterDepth: number;
  dead: boolean;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  gravity: number;
}

export interface Marker {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  kind: 'move' | 'work' | 'attack';
  color: string;
}

export interface Player {
  id: TeamId;
  name: string;
  color: string;
  energy: number;
  income: number;
  incomeMult: number;
  isBot: boolean;
}

export interface MouseState {
  sx: number;
  sy: number;
  wx: number;
  wy: number;
  over: boolean;
}

export interface Placement {
  kind: BuildingKind;
  x: number;
  y: number;
  valid: boolean;
  reason: string;
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
  yaw: number;
  pitch: number;
}

export interface GameStats {
  kills: number;
  losses: number;
  built: number;
  craters: number;
  flattened: number;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DifficultyDef {
  key: DifficultyKey;
  label: string;
  desc: string;
  interval: number;
  wave: number;
  income: number;
  start: number;
}
