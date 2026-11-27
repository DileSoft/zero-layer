import { UNIT_ORDER } from './config';
import type { Audio } from './audio';
import type { Game } from './game';
import type { Renderer } from './renderer';
import type { UI } from './ui';
import { clamp } from './utils';

interface AppRef {
  game: Game;
  renderer: Renderer;
  ui: UI;
  audio: Audio;
}

export class Input {
  private app: AppRef;
  private game: Game;
  private renderer: Renderer;

  private keys = new Set<string>();
  private dragging = false;
  private rotating = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private rotLastX = 0;
  private rotLastY = 0;

  constructor(app: AppRef) {
    this.app = app;
    this.game = app.game;
    this.renderer = app.renderer;
    this.bind();
  }

  private bind(): void {
    const canvas = this.renderer.canvas;

    canvas.addEventListener('mousedown', (e) => this.onMouseDown(e));
    window.addEventListener('mousemove', (e) => this.onMouseMove(e));
    window.addEventListener('mouseup', (e) => this.onMouseUp(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('auxclick', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener('mouseleave', () => {
      this.game.mouse.over = false;
    });
    canvas.addEventListener('mouseenter', () => {
      this.game.mouse.over = true;
    });

    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.onKeyUp(e));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.rotating = false;
      this.dragging = false;
    });
  }

  /* --------------------------------- mouse ------------------------------- */

  private updateMouse(e: MouseEvent): void {
    const rect = this.renderer.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = this.renderer.screenToWorld(sx, sy);
    this.game.mouse.sx = sx;
    this.game.mouse.sy = sy;
    this.game.mouse.wx = w.x;
    this.game.mouse.wy = w.y;
    this.game.mouse.over = e.target === this.renderer.canvas;
  }

  private onMouseDown(e: MouseEvent): void {
    const game = this.game;
    this.updateMouse(e);

    if (e.button === 1) {
      this.rotating = true;
      this.rotLastX = e.clientX;
      this.rotLastY = e.clientY;
      e.preventDefault();
      return;
    }

    if (game.state !== 'playing' || this.app.ui.helpOpen) return;

    if (e.button === 0) {
      if (game.placement) {
        game.placeSelected();
        return;
      }
      if (game.activeTool) {
        if (game.activeTool === 'erase') {
          game.eraseTerrainOrders(game.mouse.wx, game.mouse.wy);
        } else {
          game.createTerrainOrder(game.mouse.wx, game.mouse.wy);
        }
        return;
      }
      this.dragging = true;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.renderer.dragBox = null;
    } else if (e.button === 2) {
      e.preventDefault();
      if (game.placement) {
        game.cancelPlacement();
        return;
      }
      if (game.activeTool) {
        game.cancelTool();
        return;
      }
      this.issueContextCommand();
    }
  }

  private onMouseMove(e: MouseEvent): void {
    const game = this.game;
    this.updateMouse(e);

    if (this.rotating) {
      const cam = game.camera;
      const dx = e.clientX - this.rotLastX;
      const dy = e.clientY - this.rotLastY;
      this.rotLastX = e.clientX;
      this.rotLastY = e.clientY;
      cam.yaw -= dx * 0.006;
      cam.pitch = clamp(cam.pitch + dy * 0.0045, 0.52, 1.3);
      this.renderer.clampCamera();
      return;
    }

    if (this.dragging) {
      const dx = e.clientX - this.dragStartX;
      const dy = e.clientY - this.dragStartY;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
        this.renderer.dragBox = {
          x0: this.dragStartX,
          y0: this.dragStartY,
          x1: e.clientX,
          y1: e.clientY
        };
      }
    }

    if (game.placement) {
      game.updatePlacementValidity();
    }
  }

  private onMouseUp(e: MouseEvent): void {
    const game = this.game;
    if (e.button === 1) {
      this.rotating = false;
      return;
    }
    if (e.button !== 0) return;

    if (this.dragging) {
      this.dragging = false;
      const box = this.renderer.dragBox;
      this.renderer.dragBox = null;
      if (box) {
        const a = this.renderer.screenToWorld(box.x0, box.y0);
        const b = this.renderer.screenToWorld(box.x1, box.y1);
        const x0 = Math.min(a.x, b.x);
        const x1 = Math.max(a.x, b.x);
        const y0 = Math.min(a.y, b.y);
        const y1 = Math.max(a.y, b.y);
        const found = game.units
          .filter(
            (u) =>
              !u.dead &&
              u.owner === 0 &&
              u.x >= x0 &&
              u.x <= x1 &&
              u.y >= y0 &&
              u.y <= y1
          )
          .map((u) => u.id);
        if (e.shiftKey) {
          game.selectUnits([...game.selectedUnits, ...found]);
        } else {
          game.selectUnits(found);
        }
        if (found.length > 0) this.app.ui.toast(`Выбрано: ${found.length}`);
        this.app.audio.play('click');
      } else {
        this.clickSelect(e);
      }
    }
  }

  private clickSelect(e: MouseEvent): void {
    const game = this.game;
    this.updateMouse(e);
    const u = game.unitAt(game.mouse.wx, game.mouse.wy, 0);
    if (u) {
      if (e.shiftKey) {
        const set = new Set(game.selectedUnits);
        if (set.has(u.id)) set.delete(u.id);
        else set.add(u.id);
        game.selectUnits([...set]);
      } else {
        game.selectUnits([u.id]);
      }
      this.app.audio.play('click');
      return;
    }
    const b = game.buildingAt(game.mouse.wx, game.mouse.wy, 0);
    if (b) {
      game.selectBuilding(b.id);
      this.app.audio.play('click');
      return;
    }
    if (!e.shiftKey) game.clearSelection();
  }

  private issueContextCommand(): void {
    const game = this.game;
    const b = game.getSelectedBuilding();
    if (b && b.kind === 'factory' && b.progress >= 1) {
      game.setRally(b, game.mouse.wx, game.mouse.wy);
      return;
    }
    const units = game.getSelectedUnits();
    if (units.length === 0) return;

    const enemyUnit = game.unitAt(game.mouse.wx, game.mouse.wy, 1);
    const enemyBuilding = game.buildingAt(game.mouse.wx, game.mouse.wy, 1);
    const target = enemyUnit ?? enemyBuilding;
    game.issueOrders(units, game.mouse.wx, game.mouse.wy, target);
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const game = this.game;
    const cam = game.camera;
    this.updateMouse(e);
    const before = this.renderer.screenToWorld(game.mouse.sx, game.mouse.sy);
    const factor = Math.exp(-e.deltaY * 0.0013);
    cam.zoom = clamp(cam.zoom * factor, 0.55, 2.8);
    const after = this.renderer.screenToWorld(game.mouse.sx, game.mouse.sy);
    cam.x += before.x - after.x;
    cam.y += before.y - after.y;
    this.renderer.clampCamera();
  }

  /* -------------------------------- keyboard ----------------------------- */

  private onKeyDown(e: KeyboardEvent): void {
    const game = this.game;
    const key = e.key.toLowerCase();

    if (
      !e.ctrlKey &&
      !e.metaKey &&
      ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)
    ) {
      this.keys.add(key);
    }

    if (e.repeat) return;

    if (e.key === 'Escape') {
      if (this.app.ui.helpOpen) {
        this.app.ui.closeHelp();
      } else if (game.placement) {
        game.cancelPlacement();
      } else if (game.activeTool) {
        game.cancelTool();
      } else if (game.state === 'playing') {
        game.togglePause();
      }
      return;
    }

    if (key === 'p') {
      if (game.state === 'playing' && !this.app.ui.helpOpen) game.togglePause();
      return;
    }
    if (key === 'm') {
      this.app.ui.toggleSound();
      return;
    }
    if (key === 'h' || key === 'f1') {
      e.preventDefault();
      if (game.state !== 'over') this.app.ui.toggleHelp();
      return;
    }
    if (this.app.ui.helpOpen) return;
    if (game.state !== 'playing') return;

    if (key === ' ') {
      e.preventDefault();
      const base = game.buildings.find((b) => !b.dead && b.owner === 0 && b.kind === 'base');
      if (base) {
        game.camera.x = base.x;
        game.camera.y = base.y;
      }
      return;
    }

    if (key === 'x' || key === 'delete' || key === 'backspace') {
      e.preventDefault();
      game.stopUnits(game.getSelectedUnits());
      return;
    }

    if (key === 'a' && e.ctrlKey) {
      e.preventDefault();
      game.selectUnits(game.units.filter((u) => !u.dead && u.owner === 0).map((u) => u.id));
      return;
    }

    if (e.ctrlKey || e.metaKey) return;

    if (key === 'q') {
      game.startTool('flatten');
      return;
    }
    if (key === 'e') {
      game.startTool('dig');
      return;
    }
    if (key === 'r') {
      game.startTool('hill');
      return;
    }
    if (key === 't') {
      game.startTool('erase');
      return;
    }

    const digit = Number(key);
    if (digit >= 1 && digit <= 4) {
      const b = game.getSelectedBuilding();
      if (b && b.progress >= 1) {
        if (b.kind === 'factory') {
          game.queueUnit(b, UNIT_ORDER[digit - 1]);
        } else if (b.kind === 'base') {
          if (digit === 1) game.startPlacement('factory');
          if (digit === 2) game.startPlacement('base');
        }
      }
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.key.toLowerCase());
  }

  /* --------------------------------- update ------------------------------ */

  update(dt: number): void {
    const game = this.game;
    const cam = game.camera;

    if (this.app.ui.helpOpen) return;

    let dx = 0;
    let dy = 0;
    if (this.keys.has('w') || this.keys.has('arrowup')) dy -= 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) dy += 1;
    if (this.keys.has('a') || this.keys.has('arrowleft')) dx -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) dx += 1;

    const mouse = game.mouse;
    if (mouse.over && !this.dragging && !this.rotating) {
      const edge = 16;
      if (mouse.sx < edge) dx -= 1;
      if (mouse.sx > this.renderer.w - edge) dx += 1;
      if (mouse.sy < edge) dy -= 1;
      if (mouse.sy > this.renderer.h - edge) dy += 1;
    }

    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy) || 1;
      const speed = 720 / cam.zoom;
      const yaw = cam.yaw;
      const rightX = Math.cos(yaw);
      const rightY = -Math.sin(yaw);
      const fwdX = -Math.sin(yaw);
      const fwdY = -Math.cos(yaw);
      const mx = (dx * rightX - dy * fwdX) / len;
      const my = (dx * rightY - dy * fwdY) / len;
      cam.x += mx * speed * dt;
      cam.y += my * speed * dt;
      this.renderer.clampCamera();
    }

    // пересчёт мировой позиции курсора после движения камеры
    if (mouse.over) {
      const w = this.renderer.screenToWorld(mouse.sx, mouse.sy);
      mouse.wx = w.x;
      mouse.wy = w.y;
      if (game.placement) game.updatePlacementValidity();
    }
  }
}
