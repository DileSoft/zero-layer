import type {
  BuildingDef,
  DifficultyDef,
  DifficultyKey,
  TeamId,
  TerrainTool,
  ToolDef,
  UnitDef,
  UnitKind
} from './types';

export const CELL = 10;
export const GRID_W = 112;
export const GRID_H = 84;
export const WORLD_W = GRID_W * CELL;
export const WORLD_H = GRID_H * CELL;
export const MID_X = WORLD_W / 2;

export const HEIGHT_MIN = -2.2;
export const HEIGHT_MAX = 2.2;
export const ZERO_TOL = 0.22;
export const SLOPE_TOL = 0.11;

/** Вертикальный масштаб 3D-рельефа (единицы мира на единицу высоты). */
export const HSCALE = 22;

/** Максимальный перепад высот на клетку, который юнит может преодолеть. */
export const MAX_CELL_SLOPE = 0.58;

/** Максимальный угол подъёма/спуска ракеты, рад. */
export const ROCKET_MAX_ANGLE = 0.55;

/** Кисть: время удержания до полной силы и множители. */
export const BRUSH_CHARGE_TIME = 1.5;
export const BRUSH_MIN_MULT = 0.55;
export const BRUSH_MAX_MULT = 2.2;
export const BRUSH_STAMP_SPACING = 0.42;
export const PAINT_MARK_LIFE = 1.25;

/** Насколько дальше радиуса работы стоит юнит, чтобы не попасть на свой же склон. */
export const WORK_STANDOFF = 1.45;

/** Трещины зерослоя: задержка после выравнивания и время роста. */
export const CRACK_MIN_DELAY = 5;
export const CRACK_MAX_DELAY = 15;
export const CRACK_GROW_TIME = 12;
/** Суммарное смещение обычной трещины. */
export const CRACK_DEPTH = 0.04;
/** Дополнительное смещение глубокой трещины. */
export const CRACK_DEEP_DEPTH = 0.08;

/** Случайные события рельефа: обвалы и метеориты. */
export const COLLAPSE_FIRST = 24;
export const COLLAPSE_INTERVAL = [20, 45] as const;
export const METEOR_FIRST = 35;
export const METEOR_INTERVAL = [30, 55] as const;

export const ENERGY_PER_CELL = 0.024;
export const BASE_INCOME = 4;
export const START_ENERGY = 150;
export const MAX_ENERGY = 9999;

export const BASE_POS = [
  { x: 150, y: WORLD_H / 2 },
  { x: WORLD_W - 150, y: WORLD_H / 2 }
] as const;

export const TEAMS = [
  {
    name: 'Игрок',
    color: '#3ef0c5',
    dark: '#0a332d',
    rgb: '62,240,197',
    zero: '#7dffe1'
  },
  {
    name: 'Противник',
    color: '#ff7a4d',
    dark: '#3f1a10',
    rgb: '255,122,77',
    zero: '#ffb494'
  }
] as const;

export const UNIT_ORDER: UnitKind[] = ['rocket', 'digger', 'hill', 'flatten'];

export const UNITS: Record<UnitKind, UnitDef> = {
  rocket: {
    key: 'rocket',
    name: 'Ракетчик',
    short: 'РКТ',
    cost: 65,
    time: 7,
    hp: 95,
    speed: 52,
    radius: 7,
    range: 118,
    fireCd: 1.45,
    damage: 26,
    splash: 20,
    work: null,
    color: '#ffb35a',
    glyph: 'R',
    desc: 'Ракеты с воронками. Универсальный боец.'
  },
  digger: {
    key: 'digger',
    name: 'Рытель канав',
    short: 'РВ',
    cost: 50,
    time: 6,
    hp: 80,
    speed: 56,
    radius: 7,
    range: 0,
    fireCd: 0,
    damage: 0,
    splash: 0,
    work: { kind: 'dig', radius: 30, target: -1.75, rate: 0.72, energyPerSecond: 2.2 },
    color: '#d1915c',
    glyph: 'V',
    desc: 'Роет рвы. Ломает зерослой врага.'
  },
  hill: {
    key: 'hill',
    name: 'Строитель холмов',
    short: 'ХЛМ',
    cost: 50,
    time: 6,
    hp: 80,
    speed: 56,
    radius: 7,
    range: 0,
    fireCd: 0,
    damage: 0,
    splash: 0,
    work: { kind: 'hill', radius: 30, target: 1.75, rate: 0.72, energyPerSecond: 2.2 },
    color: '#93d46a',
    glyph: 'A',
    desc: 'Насыпает холмы. Замедляет врага.'
  },
  flatten: {
    key: 'flatten',
    name: 'Ровнятель',
    short: 'РВН',
    cost: 55,
    time: 6.5,
    hp: 70,
    speed: 50,
    radius: 7,
    range: 0,
    fireCd: 0,
    damage: 0,
    splash: 0,
    work: { kind: 'flatten', radius: 38, target: 0, rate: 0.55, energyPerSecond: 2.8 },
    color: '#5fd8e8',
    glyph: '=',
    desc: 'Выводит грунт в зерослой. Основа экономики.'
  }
};

export const BUILDINGS: Record<'base' | 'factory', BuildingDef> = {
  base: {
    key: 'base',
    name: 'База',
    cost: 260,
    time: 18,
    hp: 1500,
    size: 72,
    desc: 'Строит здания. +4 энергии в секунду.'
  },
  factory: {
    key: 'factory',
    name: 'Завод',
    cost: 180,
    time: 12,
    hp: 680,
    size: 60,
    desc: 'Производит юнитов.'
  }
};

export const TOOL_ORDER: TerrainTool[] = ['flatten', 'dig', 'hill', 'erase'];

export const TOOLS: Record<TerrainTool, ToolDef> = {
  flatten: {
    key: 'flatten',
    name: 'Ровнять',
    desc: 'Кисть выводит грунт в зерослой. Держи дольше — сильнее.',
    costPerSecond: 6,
    rate: 0.55,
    radius: 34,
    color: '#6ff5ff',
    glyph: '=',
    hotkey: 'Q'
  },
  dig: {
    key: 'dig',
    name: 'Копать',
    desc: 'Кисть роет воронку. Держи дольше — глубже.',
    costPerSecond: 5,
    rate: 0.7,
    radius: 30,
    color: '#d1915c',
    glyph: '▼',
    hotkey: 'E'
  },
  hill: {
    key: 'hill',
    name: 'Насыпать',
    desc: 'Кисть насыпает холм. Держи дольше — выше.',
    costPerSecond: 5,
    rate: 0.7,
    radius: 30,
    color: '#93d46a',
    glyph: '▲',
    hotkey: 'R'
  },
  erase: {
    key: 'erase',
    name: 'Ластик',
    desc: 'Отменяет работу юнитов-терраформеров в области.',
    costPerSecond: 0,
    rate: 0,
    radius: 42,
    color: '#ff6a52',
    glyph: '⌫',
    hotkey: 'T'
  }
};

export const DIFFICULTY: Record<DifficultyKey, DifficultyDef> = {
  easy: {
    key: 'easy',
    label: 'ПРОСТОЙ',
    desc: 'Бот не спешит. Освой механику.',
    interval: 1.8,
    wave: 9,
    income: 0.9,
    start: 130
  },
  normal: {
    key: 'normal',
    label: 'НОРМАЛЬНЫЙ',
    desc: 'Честная война за каждый метр.',
    interval: 1.05,
    wave: 6,
    income: 1,
    start: 150
  },
  hard: {
    key: 'hard',
    label: 'СЛОЖНЫЙ',
    desc: 'Бот давит с первых минут.',
    interval: 0.62,
    wave: 4,
    income: 1.12,
    start: 175
  }
};

export const PLAYER_ID: TeamId = 0;
export const BOT_ID: TeamId = 1;
