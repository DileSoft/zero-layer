import {
  BUILDINGS,
  TEAMS,
  TOOLS,
  TOOL_ORDER,
  UNITS,
  UNIT_ORDER,
  WORLD_H,
  WORLD_W
} from './config';
import type { Audio } from './audio';
import type { Game } from './game';
import type { Renderer } from './renderer';
import type { BuildingKind, DifficultyKey, TerrainTool, UnitKind } from './types';
import { clamp, formatTime, plural } from './utils';

export interface AppApi {
  game: Game;
  renderer: Renderer;
  audio: Audio;
  startGame(diff: DifficultyKey): void;
  restart(): void;
  toMenu(): void;
}

const UNIT_GLYPH: Record<UnitKind, string> = {
  rocket: 'Р',
  digger: 'К',
  hill: 'Х',
  flatten: '='
};

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

export class UI {
  private app: AppApi;
  private hud = $('hud');
  private energyEl = $('energy');
  private incomeEl = $('income');
  private zeroEl = $('zero');
  private zeroDetail = $('zero-detail');
  private zeroBar = $('zero-bar');
  private armyEl = $('army');
  private armyLabel = $('army-label');
  private enemyZero = $('enemy-zero');
  private timeLabel = $('time-label');
  private panel = $('panel');
  private panelContent = $('panel-content');
  private banner = $('banner');
  private toasts = $('toasts');
  private menu = $('menu');
  private help = $('help');
  private gameover = $('gameover');
  private minimap = $<HTMLCanvasElement>('minimap');
  private toolbar = $('toolbar');
  private btnPause = $('btn-pause');
  private btnSpeed = $('btn-speed');
  private btnSound = $('btn-sound');
  private btnHelp = $('btn-help');

  private selectedDiff: DifficultyKey = 'normal';
  private panelSig = '';
  private hudTimer = 0;
  private miniTimer = 0;
  private gameOverTimer: number | null = null;
  private helpWasPaused = false;
  private started = false;

  helpOpen = false;

  constructor(app: AppApi) {
    this.app = app;
    this.minimap.width = 420;
    this.minimap.height = 315;
    this.buildToolbar();
    this.bind();
    this.updateSoundButton();
  }

  private buildToolbar(): void {
    this.toolbar.innerHTML =
      '<div class="tool-title">ТЕРРАФОРМИНГ</div>' +
      TOOL_ORDER.map((key) => {
        const t = TOOLS[key];
        const info = key === 'erase' ? `отмена · ${t.hotkey}` : `${t.costPerSecond} E/с · ${t.hotkey}`;
        return `<button class="tool-btn" data-tool="${key}" title="${t.desc}">
          <span class="tool-glyph" style="--c:${t.color}">${t.glyph}</span>
          <span class="tool-info"><b>${t.name}</b><i>${info}</i></span>
        </button>`;
      }).join('') +
      '<div class="tool-status" id="tool-status">только своя половина</div>';
  }

  /* --------------------------------- events ------------------------------ */

  private bind(): void {
    const row = $('diff-row');
    row.addEventListener('click', (e) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>('[data-diff]');
      if (!card) return;
      this.selectedDiff = card.dataset.diff as DifficultyKey;
      row.querySelectorAll('.diff-card').forEach((el) => el.classList.remove('active'));
      card.classList.add('active');
      this.app.audio.play('click');
    });

    $('start-btn').addEventListener('click', () => {
      this.app.audio.init();
      this.app.audio.play('queue');
      this.app.startGame(this.selectedDiff);
    });
    $('menu-help-btn').addEventListener('click', () => this.openHelp());

    this.btnPause.addEventListener('click', () => {
      this.app.game.togglePause();
      this.app.audio.play('click');
    });
    this.btnSpeed.addEventListener('click', () => {
      this.app.game.cycleSpeed();
      this.app.audio.play('click');
    });
    this.btnSound.addEventListener('click', () => this.toggleSound());
    this.btnHelp.addEventListener('click', () => this.toggleHelp());

    $('help-close').addEventListener('click', () => this.closeHelp());
    $('help-ok').addEventListener('click', () => this.closeHelp());
    $('again-btn').addEventListener('click', () => {
      this.app.audio.play('click');
      this.app.restart();
    });
    $('menu-btn').addEventListener('click', () => {
      this.app.audio.play('click');
      this.app.toMenu();
    });

    this.panel.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-action]');
      if (!btn || btn.disabled) return;
      this.handleAction(btn.dataset.action ?? '');
    });

    this.toolbar.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-tool]');
      if (!btn) return;
      this.app.game.startTool(btn.dataset.tool as TerrainTool);
      this.app.audio.play('click');
    });

    this.minimap.addEventListener('pointerdown', (e) => {
      if (!this.started) return;
      this.minimap.setPointerCapture(e.pointerId);
      this.minimapDrag(e);
      this.minimap.addEventListener('pointermove', this.minimapMove);
      this.minimap.addEventListener('pointerup', this.minimapUp, { once: true });
    });
  }

  private minimapMove = (e: PointerEvent): void => {
    if (e.buttons & 1) this.minimapDrag(e);
  };

  private minimapUp = (): void => {
    this.minimap.removeEventListener('pointermove', this.minimapMove);
  };

  private minimapDrag(e: PointerEvent): void {
    const rect = this.minimap.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * WORLD_W;
    const y = ((e.clientY - rect.top) / rect.height) * WORLD_H;
    const cam = this.app.game.camera;
    cam.x = x;
    cam.y = y;
    this.app.renderer.clampCamera();
  }

  private handleAction(action: string): void {
    const game = this.app.game;
    this.app.audio.play('click');
    if (action.startsWith('build:')) {
      const kind = action.slice(6) as BuildingKind;
      game.startPlacement(kind);
      return;
    }
    if (action.startsWith('train:')) {
      const b = game.getSelectedBuilding();
      if (b) game.queueUnit(b, action.slice(6) as UnitKind);
      return;
    }
    if (action === 'cancel-place') {
      game.cancelPlacement();
      return;
    }
    if (action === 'stop') {
      game.stopUnits(game.getSelectedUnits());
      return;
    }
    if (action === 'select-army') {
      game.selectUnits(game.units.filter((u) => !u.dead && u.owner === 0).map((u) => u.id));
      return;
    }
    if (action === 'center-base') {
      const base = game.buildings.find((b) => !b.dead && b.owner === 0 && b.kind === 'base');
      if (base) {
        game.camera.x = base.x;
        game.camera.y = base.y;
      }
      return;
    }
  }

  /* -------------------------------- lifecycle ---------------------------- */

  startGameUI(): void {
    this.started = true;
    this.menu.classList.add('hidden');
    this.gameover.classList.add('hidden');
    this.help.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.toasts.innerHTML = '';
    this.helpOpen = false;
    this.panelSig = '';
    this.panelContent.innerHTML = '';
    if (this.gameOverTimer != null) {
      clearTimeout(this.gameOverTimer);
      this.gameOverTimer = null;
    }
    this.updateSoundButton();
  }

  showMenuUI(): void {
    this.started = false;
    this.hud.classList.add('hidden');
    this.gameover.classList.add('hidden');
    this.help.classList.add('hidden');
    this.menu.classList.remove('hidden');
    this.helpOpen = false;
  }

  restartUI(): void {
    this.gameover.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.toasts.innerHTML = '';
    this.panelSig = '';
    if (this.gameOverTimer != null) {
      clearTimeout(this.gameOverTimer);
      this.gameOverTimer = null;
    }
  }

  showGameOver(): void {
    if (this.gameOverTimer != null) clearTimeout(this.gameOverTimer);
    this.gameOverTimer = window.setTimeout(() => {
      const game = this.app.game;
      const title = $('result-title');
      const text = $('result-text');
      const eyebrow = $('result-eyebrow');
      const stats = $('result-stats');
      if (game.winner === 0) {
        title.textContent = 'ПОБЕДА';
        title.classList.remove('lose');
        eyebrow.textContent = 'ПРОТИВНИК СТЁРТ С КАРТЫ';
        text.textContent = 'Твой зерослой оказался прочнее. Вражеская армия и здания уничтожены.';
      } else if (game.winner === 1) {
        title.textContent = 'ПОРАЖЕНИЕ';
        title.classList.add('lose');
        eyebrow.textContent = 'ОПЕРАЦИЯ ПРОВАЛЕНА';
        text.textContent = 'Противник переиграл тебя по земле и по времени. Попробуй другой подход.';
      } else {
        title.textContent = 'НИЧЬЯ';
        title.classList.add('lose');
        eyebrow.textContent = 'ВЗАИМНОЕ УНИЧТОЖЕНИЕ';
        text.textContent = 'От обоих фронтов остались только воронки.';
      }
      const zero = Math.round(game.terrain.zeroRatio(0) * 100);
      const enemyZero = Math.round(game.terrain.zeroRatio(1) * 100);
      stats.innerHTML = `
        <div class="stat-block"><span>ВРЕМЯ</span><strong>${formatTime(game.time)}</strong></div>
        <div class="stat-block"><span>ЗЕРОСЛОЙ</span><strong>${zero}%</strong></div>
        <div class="stat-block"><span>УНИЧТОЖЕНО</span><strong>${game.stats.kills}</strong></div>
        <div class="stat-block"><span>ПОТЕРИ</span><strong>${game.stats.losses}</strong></div>
        <div class="stat-block"><span>ВРАГ</span><strong>${enemyZero}%</strong></div>
      `;
      this.gameover.classList.remove('hidden');
    }, 1100);
  }

  /* --------------------------------- help -------------------------------- */

  toggleHelp(): void {
    if (this.helpOpen) this.closeHelp();
    else this.openHelp();
  }

  openHelp(): void {
    if (this.helpOpen) return;
    this.helpOpen = true;
    this.help.classList.remove('hidden');
    const game = this.app.game;
    this.helpWasPaused = game.paused;
    if (this.started) game.paused = true;
    this.app.audio.play('click');
  }

  closeHelp(): void {
    if (!this.helpOpen) return;
    this.helpOpen = false;
    this.help.classList.add('hidden');
    if (this.started && !this.helpWasPaused) this.app.game.paused = false;
  }

  toggleSound(): void {
    this.app.audio.init();
    const muted = this.app.audio.toggle();
    this.app.audio.play('click');
    this.updateSoundButton();
    this.toast(muted ? 'Звук выключен' : 'Звук включён');
  }

  private updateSoundButton(): void {
    const muted = this.app.audio.muted;
    this.btnSound.classList.toggle('on', !muted);
    this.btnSound.textContent = muted ? '♪̸' : '♪';
    this.btnSound.title = muted ? 'Включить звук (M)' : 'Выключить звук (M)';
  }

  /* -------------------------------- notifications ------------------------ */

  toast(text: string, bad = false): void {
    const el = document.createElement('div');
    el.className = `toast${bad ? ' bad' : ''}`;
    el.textContent = text;
    this.toasts.appendChild(el);
    while (this.toasts.children.length > 5) this.toasts.removeChild(this.toasts.firstChild as Node);
    window.setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .35s';
      window.setTimeout(() => el.remove(), 400);
    }, 2600);
  }

  /* --------------------------------- update ------------------------------ */

  update(dt: number): void {
    if (!this.started) return;
    this.hudTimer -= dt;
    this.miniTimer -= dt;

    if (this.hudTimer <= 0) {
      this.hudTimer = 0.12;
      this.updateHud();
      this.updateBanner();
      this.updatePanel();
    }
    if (this.miniTimer <= 0) {
      this.miniTimer = 0.14;
      this.app.renderer.drawMinimap(this.minimap);
    }
  }

  private updateHud(): void {
    const game = this.app.game;
    const p = game.player;
    this.energyEl.textContent = String(Math.floor(p.energy));
    this.incomeEl.textContent = `+${p.income.toFixed(1)}/с`;
    const ratio = game.terrain.zeroRatio(0);
    const zeroCells = game.terrain.zeroCount[0];
    this.zeroEl.textContent = `${(ratio * 100).toFixed(0)}%`;
    this.zeroDetail.textContent = `${zeroCells} ${plural(zeroCells, ['клетка', 'клетки', 'клеток'])}`;
    this.zeroBar.style.width = `${clamp(ratio * 100, 0, 100)}%`;
    const army = game.units.filter((u) => !u.dead && u.owner === 0).length;
    this.armyEl.textContent = String(army);
    this.armyLabel.textContent = plural(army, ['юнит', 'юнита', 'юнитов']);
    this.enemyZero.textContent = `${(game.terrain.zeroRatio(1) * 100).toFixed(0)}%`;
    this.timeLabel.textContent = formatTime(game.time);
    this.btnPause.textContent = game.paused ? '▶' : 'Ⅱ';
    this.btnPause.classList.toggle('on', game.paused);
    this.btnSpeed.textContent = `${game.speed}×`;

    this.toolbar.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      const key = btn.dataset.tool as TerrainTool;
      btn.classList.toggle('active', game.activeTool === key);
      btn.classList.toggle('poor', key !== 'erase' && p.energy < TOOLS[key].costPerSecond);
    });

    const status = document.getElementById('tool-status');
    if (status) {
      const b = game.brush;
      const brushDrain = game.brushDrain();
      const workDrain = game.unitWorkDrain(0);
      if (b && b.tool !== 'erase') {
        const mult = (0.55 + 1.65 * b.charge).toFixed(1);
        if (b.paused) {
          status.textContent = `кисть ×${mult} · пауза`;
        } else if (workDrain > 0) {
          status.textContent = `кисть ×${mult} · −${(brushDrain + workDrain).toFixed(1)} E/с`;
        } else {
          status.textContent = `кисть ×${mult} · −${brushDrain.toFixed(1)} E/с`;
        }
      } else if (workDrain > 0) {
        status.textContent = `работа земли · −${workDrain.toFixed(1)} E/с`;
      } else {
        status.textContent = 'удерживай ЛКМ — сильнее';
      }
    }
  }

  private updateBanner(): void {
    const game = this.app.game;
    if (game.placement) {
      const def = BUILDINGS[game.placement.kind];
      const bad = !game.placement.valid;
      this.banner.classList.remove('hidden');
      this.banner.classList.toggle('bad', bad);
      const reason = bad ? `<span class="hint">· ${game.placement.reason}</span>` : '';
      let stability = '';
      if (!bad) {
        const q = game.foundationQuality(
          game.placement.kind,
          game.placement.x,
          game.placement.y
        );
        if (!q.stable) {
          stability = `<span class="hint">· фундамент не в зерослое: −${q.rate.toFixed(0)} HP/с</span>`;
        }
      }
      this.banner.innerHTML = `РАЗМЕЩЕНИЕ · ${def.name.toUpperCase()}<span class="hint">· ЛКМ поставить · ПКМ отмена</span>${reason}${stability}`;
      return;
    }
    if (game.paused && game.state === 'playing' && !this.helpOpen) {
      this.banner.classList.remove('hidden');
      this.banner.classList.remove('bad');
      this.banner.innerHTML = 'ПАУЗА<span class="hint">P — продолжить</span>';
      return;
    }
    if (game.activeTool) {
      const def = TOOLS[game.activeTool];
      this.banner.classList.remove('hidden');
      this.banner.classList.remove('bad');
      const cost =
        game.activeTool === 'erase'
          ? 'отмена работы юнитов'
          : `${def.costPerSecond} E/с · держи ЛКМ для усиления`;
      this.banner.innerHTML = `ИНСТРУМЕНТ · ${def.name.toUpperCase()}<span class="hint">· ЛКМ рисовать · ПКМ / Esc выйти</span><span class="hint">· ${cost}</span>`;
      return;
    }
    this.banner.classList.add('hidden');
  }

  private updatePanel(): void {
    const game = this.app.game;
    const building = game.getSelectedBuilding();
    const units = game.getSelectedUnits();
    const p = game.player;

    const afford =
      UNIT_ORDER.map((k) => (p.energy >= UNITS[k].cost ? 1 : 0)).join('') +
      (p.energy >= BUILDINGS.factory.cost ? '1' : '0') +
      (p.energy >= BUILDINGS.base.cost ? '1' : '0');

    const sig = [
      game.state,
      game.placement?.kind ?? '',
      building?.id ?? '',
      building ? building.progress.toFixed(1) : '',
      building ? building.queue.map((q) => q.kind).join(',') : '',
      units.map((u) => u.id).join(','),
      units.map((u) => Math.round((u.hp / u.maxHp) * 8)).join(''),
      building ? Math.round(building.stress) : '',
      building ? Math.round((building.hp / building.maxHp) * 20) : '',
      afford
    ].join('|');

    if (sig !== this.panelSig) {
      this.panelSig = sig;
      this.renderPanel();
    }

    // прогресс первого элемента очереди
    if (building && building.kind === 'factory' && building.queue.length > 0) {
      const q = building.queue[0];
      const fill = this.panelContent.querySelector<HTMLElement>('.q-slot[data-i="0"] .q-fill');
      if (fill) fill.style.height = `${clamp((q.progress / q.time) * 100, 0, 100)}%`;
    }
  }

  private renderPanel(): void {
    const game = this.app.game;

    if (game.placement) {
      const def = BUILDINGS[game.placement.kind];
      this.panelContent.innerHTML = `
        <div class="panel-head">
          <span class="panel-title">РАЗМЕЩЕНИЕ · ${def.name.toUpperCase()}</span>
          <span class="panel-sub">${game.placement.valid ? 'площадка подходит' : game.placement.reason}</span>
        </div>
        <div class="panel-actions">
          <button class="action danger" data-action="cancel-place">
            <span class="emblem" style="--c:${TEAMS[1].color}">✕</span>
            <span class="a-body"><span class="a-name">Отменить</span><span class="a-cost">ПКМ / Esc</span></span>
          </button>
        </div>
        <div class="panel-note">Стройка возможна только на <b>своей половине</b> и на <b>ровной</b> земле. Разровняй участок ровнятелем, если подсветка красная.</div>
      `;
      return;
    }

    const building = game.getSelectedBuilding();
    if (building) {
      this.renderBuildingPanel(building);
      return;
    }

    const units = game.getSelectedUnits();
    if (units.length > 0) {
      this.renderUnitsPanel(units);
      return;
    }

    this.panelContent.innerHTML = `
      <div class="panel-empty">
        <div class="ph-title">КОМАНДОВАНИЕ</div>
        <div class="ph-sub">Выбери базу — откроется стройка. Выбери завод — производство юнитов. Инструменты земли справа (Q / E / R) — кисти: рисуй ЛКМ и держи для усиления, ластик (T) отменяет работу юнитов.</div>
        <div class="panel-actions" style="margin-top:2px">
          <button class="action" data-action="select-army">
            <span class="emblem" style="--c:#263c38">A</span>
            <span class="a-body"><span class="a-name">Вся армия</span><span class="a-cost">Ctrl+A</span></span>
          </button>
          <button class="action" data-action="center-base">
            <span class="emblem" style="--c:#263c38">⌂</span>
            <span class="a-body"><span class="a-name">К базе</span><span class="a-cost">Space</span></span>
          </button>
        </div>
      </div>
    `;
  }

  private hpBlock(hp: number, maxHp: number): string {
    const frac = clamp(hp / maxHp, 0, 1);
    return `<div class="panel-hp"><span>${Math.ceil(hp)} / ${Math.round(maxHp)}</span><div class="hp-track"><i style="width:${frac * 100}%"></i></div></div>`;
  }

  private renderBuildingPanel(b: ReturnType<Game['getSelectedBuilding']> & object): void {
    const game = this.app.game;
    const p = game.player;
    const def = BUILDINGS[b.kind];

    if (b.progress < 1) {
      this.panelContent.innerHTML = `
        <div class="panel-head">
          <span class="panel-title">${def.name.toUpperCase()} · СТРОИТСЯ</span>
          <span class="panel-sub">${Math.round(b.progress * 100)}%</span>
          ${this.hpBlock(b.hp, b.maxHp)}
        </div>
        <div class="panel-note">Здание вступит в строй автоматически. Его можно защитить, но нельзя ускорить.</div>
      `;
      return;
    }

    const actions =
      b.kind === 'base'
        ? `
          <button class="action" data-action="build:factory" ${p.energy < BUILDINGS.factory.cost ? 'disabled' : ''}>
            <span class="emblem" style="--c:${TEAMS[0].color}">З</span>
            <span class="a-body"><span class="a-name">Завод</span><span class="a-cost">${BUILDINGS.factory.cost} энергии · ${BUILDINGS.factory.time} с</span></span>
            <span class="key">1</span>
          </button>
          <button class="action" data-action="build:base" ${p.energy < BUILDINGS.base.cost ? 'disabled' : ''}>
            <span class="emblem" style="--c:${TEAMS[0].color}">Б</span>
            <span class="a-body"><span class="a-name">База</span><span class="a-cost">${BUILDINGS.base.cost} энергии · ${BUILDINGS.base.time} с</span></span>
            <span class="key">2</span>
          </button>
        `
        : UNIT_ORDER.map((kind, i) => {
            const u = UNITS[kind];
            const disabled = p.energy < u.cost ? 'disabled' : '';
            return `
              <button class="action" data-action="train:${kind}" ${disabled}>
                <span class="emblem" style="--c:${u.color}">${UNIT_GLYPH[kind]}</span>
                <span class="a-body"><span class="a-name">${u.name}</span><span class="a-cost">${u.cost} энергии · ${u.time} с</span></span>
                <span class="key">${i + 1}</span>
              </button>
            `;
          }).join('');

    let queue = '';
    if (b.kind === 'factory') {
      const slots: string[] = [];
      for (let i = 0; i < 5; i++) {
        const item = b.queue[i];
        if (item) {
          slots.push(
            `<div class="q-slot" data-i="${i}"><div class="q-fill"></div><span class="q-glyph" style="color:${UNITS[item.kind].color}">${UNIT_GLYPH[item.kind]}</span></div>`
          );
        } else {
          slots.push('<div class="q-empty"></div>');
        }
      }
      queue = `<div class="queue"><span class="queue-label">ОЧЕРЕДЬ</span>${slots.join('')}</div>`;
    }

    const note =
      b.kind === 'base'
        ? 'База даёт <b>+4 энергии/с</b> и открывает стройку. Новые здания появятся на выбранной площадке.'
        : 'ПКМ по земле при выбранном заводе задаёт <b>точку сбора</b>. Юниты выходят сразу с приказом идти туда.';

    const warning =
      b.stress > 0.5
        ? `<div class="panel-warning">⚠ Фундамент не в зерослое: −${b.stress.toFixed(0)} HP/с. Выровняйте землю под зданием.</div>`
        : '';

    this.panelContent.innerHTML = `
      <div class="panel-head">
        <span class="panel-title">${def.name.toUpperCase()}</span>
        <span class="panel-sub">${b.kind === 'base' ? 'ядро строительства' : 'производство'}</span>
        ${this.hpBlock(b.hp, b.maxHp)}
      </div>
      <div class="panel-actions">${actions}</div>
      ${queue}
      ${warning}
      <div class="panel-note">${note}</div>
    `;
  }

  private renderUnitsPanel(units: ReturnType<Game['getSelectedUnits']>): void {
    const counts: Partial<Record<UnitKind, number>> = {};
    for (const u of units) counts[u.kind] = (counts[u.kind] ?? 0) + 1;
    const single = units.length === 1 ? units[0] : null;

    const chips = UNIT_ORDER.filter((k) => counts[k]).map((k) => {
      const u = UNITS[k];
      return `<div class="sel-chip"><span class="emblem" style="--c:${u.color}">${UNIT_GLYPH[k]}</span><b>${u.name}</b> ×${counts[k]}</div>`;
    }).join('');

    let headSub = 'ПКМ: ехать · Ctrl+ПКМ: работать / удар';
    let note = '';
    if (single) {
      const def = UNITS[single.kind];
      headSub = def.name;
      if (single.kind === 'rocket') {
        note = 'Автоматически стреляет по врагам в радиусе. <b>ПКМ</b> по врагу — сосредоточенный огонь, <b>Ctrl+ПКМ</b> по земле — удар по точке.';
      } else {
        const cost = UNITS[single.kind].work?.energyPerSecond ?? 0;
        note = `<b>ПКМ</b> — просто ехать. <b>Ctrl+ПКМ</b> по земле — приступить к работе; юнит будет работать, пока участок не станет готов. Работа стоит <b>${cost} энергии/с</b>.`;
      }
    }

    this.panelContent.innerHTML = `
      <div class="panel-head">
        <span class="panel-title">ОТРЯД · ${units.length}</span>
        <span class="panel-sub">${headSub}</span>
        ${single ? this.hpBlock(single.hp, single.maxHp) : ''}
      </div>
      <div class="selection-line">${chips}</div>
      <div class="panel-actions" style="margin-top:9px">
        <button class="action" data-action="stop">
          <span class="emblem" style="--c:#263c38">■</span>
          <span class="a-body"><span class="a-name">Стоп</span><span class="a-cost">отменить приказ</span></span>
          <span class="key">X</span>
        </button>
        <button class="action" data-action="center-base">
          <span class="emblem" style="--c:#263c38">⌂</span>
          <span class="a-body"><span class="a-name">К базе</span><span class="a-cost">камера</span></span>
          <span class="key">Space</span>
        </button>
      </div>
      ${note ? `<div class="panel-note">${note}</div>` : ''}
    `;
  }
}
