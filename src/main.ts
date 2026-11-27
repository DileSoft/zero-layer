import '../styles.css';
import { Audio } from './audio';
import { Game } from './game';
import { Input } from './input';
import { Renderer } from './renderer';
import type { DifficultyKey } from './types';
import { UI } from './ui';
import type { AppApi } from './ui';

class App implements AppApi {
  game: Game;
  renderer: Renderer;
  audio: Audio;
  ui: UI;
  input: Input;

  constructor() {
    const canvas = document.getElementById('game') as HTMLCanvasElement | null;
    if (!canvas) throw new Error('Canvas #game not found');

    this.game = new Game('normal');
    this.renderer = new Renderer(canvas, this.game);
    this.audio = new Audio(this.game);
    this.ui = new UI(this);
    this.input = new Input(this);

    this.game.onNotify = (text, bad) => this.ui.toast(text, bad);
    this.game.onGameOver = () => this.ui.showGameOver();
    this.game.onSfx = (name, x, y) => this.audio.play(name, x, y);

    // пока открыто меню — мир стоит
    this.game.paused = true;
    this.renderer.onGameReset();
    this.ui.showMenuUI();

    if (import.meta.env.DEV) {
      (window as unknown as { __zero: App }).__zero = this;
    }

    this.loop();
  }

  startGame(diff: DifficultyKey): void {
    this.game.reset(diff);
    this.game.paused = false;
    this.renderer.dragBox = null;
    this.renderer.onGameReset();
    this.ui.startGameUI();
    this.ui.toast('Выровняй землю. Построй завод. Победи.');
  }

  restart(): void {
    this.startGame(this.game.difficultyKey);
  }

  toMenu(): void {
    this.game.paused = true;
    this.renderer.dragBox = null;
    this.ui.showMenuUI();
  }

  private loop = (): void => {
    let last = performance.now();

    const frame = (now: number): void => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;

      this.input.update(dt);
      if (this.game.state === 'playing' && !this.game.paused) {
        this.game.update(dt * this.game.speed);
      }
      this.renderer.draw();
      this.ui.update(dt);

      requestAnimationFrame(frame);
    };

    requestAnimationFrame((now) => {
      last = now;
      requestAnimationFrame(frame);
    });
  };
}

new App();
