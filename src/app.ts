// 应用装配：存档、音频、舞台、战斗视图、HUD 与各个界面，并驱动固定步长的主循环。
import { audio } from './audio';
import { SIM_DT } from './core/balance';
import { AI_PROFILES, PRESET_DECKS } from './core/enemyData';
import type { Difficulty } from './core/types';
import { Battle, BattleEvent } from './game/Battle';
import { Assets } from './render/assets';
import { BattleView } from './render/battleView';
import type { Insets } from './render/stage';
import { Stage } from './render/stage';
import { SaveStore } from './save';
import { Hud } from './ui/hud';
import { Screens } from './ui/screens';

type Mode = 'menu' | 'battle' | 'result';

function randomSeed(): number {
  return (Math.random() * 0x100000000) >>> 0;
}

export class App {
  readonly save = new SaveStore();
  readonly stage: Stage;
  readonly assets = new Assets();
  readonly view: BattleView;
  readonly hud: Hud;
  readonly screens: Screens;
  readonly embedded: boolean;
  seed = 0;

  private battle: Battle | null = null;
  private mode: Mode = 'menu';
  private difficulty: Difficulty = 'normal';
  private paused = false;
  private speed: 1 | 2 = 1;
  private acc = 0;
  private last = 0;
  private endTimer = 0;
  private demoTimer = 0;

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    this.embedded = window.parent !== window;
    this.stage = new Stage(canvas);

    // 暗角：只压画面四周，不遮 HUD
    const vignette = document.createElement('div');
    vignette.className = 'vignette';
    canvas.insertAdjacentElement('afterend', vignette);

    const floaters = document.createElement('div');
    floaters.id = 'floaters';
    ui.appendChild(floaters);

    this.view = new BattleView(this.stage, this.assets, floaters);
    this.hud = new Hud(ui, this.view, {
      summon: () => this.summon(),
      power: (i) => this.power(i),
      merge: (from, to) => this.merge(from, to),
      rekindle: (from, to) => this.rekindle(from, to),
      pause: () => this.togglePause(),
      surrender: () => this.askSurrender(),
      speed: () => this.toggleSpeed(),
      insets: (ins) => this.insets(ins),
    });
    this.screens = new Screens(ui, this);
    this.applySettings();

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.canPause() && !this.paused) this.togglePause();
    });
    window.addEventListener('keydown', (ev) => {
      if (ev.code === 'Escape' && this.paused && this.screens.overlayKind === 'pause') this.setPaused(false);
    });
    const unlock = (): void => audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  async start(): Promise<void> {
    this.screens.loading(0, 16);
    await this.assets.load('./assets/models/', (done, total) => this.screens.loading(done, total));
    this.view.rebuildArenas();
    this.screens.closeOverlay();

    if (this.save.status === 'corrupt') {
      const choice = await this.screens.saveProblem();
      if (choice === 'reset') this.save.reset();
      else this.save.readOnly = true;
    }
    this.enterMenu();
    this.last = performance.now();
    requestAnimationFrame(this.frame);
    this.post({ type: 'lowpoly:ready' });
  }

  private post(msg: unknown): void {
    if (!this.embedded) return;
    try {
      window.parent.postMessage(msg, '*');
    } catch {
      // 父窗口不可达时忽略
    }
  }

  // ———————————————————————— 状态切换 ————————————————————————

  private enterMenu(): void {
    this.mode = 'menu';
    this.paused = false;
    this.hud.setLocked(false);
    this.hud.detach();
    this.screens.closeOverlay();
    audio.resume();
    audio.setMusic('menu');
    this.startDemo();
    this.screens.show('menu');
  }

  /** 菜单背景：一场 AI 对 AI 的演示对局 */
  private startDemo(): void {
    const a = PRESET_DECKS[Math.floor(Math.random() * PRESET_DECKS.length)];
    const b = PRESET_DECKS[Math.floor(Math.random() * PRESET_DECKS.length)];
    this.seed = randomSeed();
    this.battle = new Battle({ seed: this.seed, player: { deck: a.dice }, opponent: { deck: b.dice }, difficulty: 'normal', playerIsAi: true });
    this.view.onEvent = null;
    this.view.attach(this.battle);
    this.demoTimer = 0;
    this.acc = 0;
  }

  startBattle(difficulty: Difficulty): void {
    const classes = this.save.classes();
    this.difficulty = difficulty;
    this.mode = 'battle';
    this.paused = false;
    this.acc = 0;
    this.endTimer = 0;
    this.screens.show('none');
    this.screens.closeOverlay();

    this.seed = randomSeed();
    this.battle = new Battle({
      seed: this.seed,
      player: { deck: this.save.deck(), classes },
      opponent: { deck: AI_PROFILES[difficulty].deck, classes },
      difficulty,
    });
    this.view.onEvent = (e) => {
      this.hud.onEvent(e);
      this.playSound(e);
    };
    this.view.attach(this.battle);
    this.hud.attach(this.battle, difficulty, this.speed);
    audio.resume();
    audio.setMusic('battle');
  }

  private finish(): void {
    const b = this.battle;
    if (!b || this.mode !== 'battle') return;
    this.mode = 'result';
    const me = b.sides[0];
    const win = b.winner === 0;
    const reward = this.save.applyResult({ win, wave: me.wave.wave, kills: me.kills, merges: me.merges, summons: me.summons });
    this.hud.setLocked(true);
    this.hud.detach();
    this.screens.showResult({
      win,
      difficulty: this.difficulty,
      wave: me.wave.wave,
      duration: b.time,
      kills: me.kills,
      merges: me.merges,
      summons: me.summons,
      damage: me.damage,
      bestHit: me.bestHit,
      reward,
      surrendered: b.surrendered === 0,
    });
    if (reward.achievements.length) this.screens.achievement(reward.achievements);
    audio.setMusic('menu');
  }

  again(): void {
    this.startBattle(this.difficulty);
  }

  toMenu(): void {
    if (this.mode === 'battle' && this.battle && this.battle.winner === null) {
      const was = this.paused;
      this.setPaused(true, false);
      void this.screens.confirm('返回主菜单', '当前对局会被放弃，不结算奖励。', '放弃对局', '继续战斗').then((ok) => {
        if (ok) this.enterMenu();
        else if (was) this.screens.pause();
        else this.setPaused(false);
      });
      return;
    }
    this.enterMenu();
  }

  exit(): void {
    if (this.embedded) {
      this.post({ type: 'lowpoly:exit' });
    } else if (document.referrer && window.history.length > 1) {
      window.history.back();
    }
  }

  resume(): void {
    this.setPaused(false);
  }

  surrender(): void {
    this.askSurrender();
  }

  settingsChanged(): void {
    this.applySettings();
  }

  insets(insets: Insets): void {
    this.stage.setInsets(insets);
  }

  private applySettings(): void {
    const st = this.save.data.settings;
    audio.setVolumes(st.sfx, st.music);
    this.stage.shakeEnabled = st.shake;
    this.view.fx.setParticles(st.particles);
    this.speed = st.speed;
    this.hud.setSpeed(st.speed);
  }

  // ———————————————————————— 对局操作 ————————————————————————

  private canAct(): boolean {
    return this.mode === 'battle' && !this.paused && this.battle !== null && this.battle.winner === null;
  }

  private canPause(): boolean {
    return this.mode === 'battle' && this.battle !== null && this.battle.winner === null;
  }

  private summon(): void {
    if (!this.canAct()) return;
    const b = this.battle as Battle;
    if (!b.summon(0)) audio.play('error', { volume: 0.6 });
  }

  private power(index: number): void {
    if (!this.canAct()) return;
    const b = this.battle as Battle;
    const id = b.sides[0].deck[index];
    if (!id) return;
    if (!b.powerUp(0, id)) audio.play('error', { volume: 0.6 });
  }

  private merge(from: number, to: number): void {
    if (!this.canAct()) return;
    const b = this.battle as Battle;
    if (!b.merge(0, from, to)) audio.play('error', { volume: 0.6 });
  }

  private rekindle(from: number, to: number): void {
    if (!this.canAct()) return;
    const b = this.battle as Battle;
    if (!b.rekindle(0, from, to)) audio.play('error', { volume: 0.6 });
  }

  private toggleSpeed(): void {
    this.speed = this.speed === 1 ? 2 : 1;
    this.save.setSettings({ speed: this.speed });
    this.hud.setSpeed(this.speed);
  }

  private togglePause(): void {
    if (!this.canPause()) return;
    if (this.paused) {
      // 只有暂停弹层能这样继续；确认弹层要等玩家自己选
      if (this.screens.overlayKind === 'pause') this.setPaused(false);
    } else {
      this.setPaused(true);
      this.screens.pause();
    }
  }

  private setPaused(paused: boolean, closeOverlay = true): void {
    this.paused = paused;
    this.hud.setLocked(paused);
    if (paused) audio.suspend();
    else audio.resume();
    if (!paused && closeOverlay) this.screens.closeOverlay();
  }

  private askSurrender(): void {
    if (!this.canPause()) return;
    const was = this.paused;
    this.setPaused(true, false);
    void this.screens.confirm('投降', '投降后本局直接判负，仍按到达波次结算奖励。', '投降', '继续战斗').then((ok) => {
      if (ok) {
        this.screens.closeOverlay();
        this.setPaused(false);
        (this.battle as Battle).surrender(0);
      } else if (was) {
        this.screens.pause();
      } else {
        this.setPaused(false);
      }
    });
  }

  private playSound(e: BattleEvent): void {
    const mine = 'side' in e && e.side === 0;
    switch (e.t) {
      case 'summon':
        if (!mine) break;
        if (e.why === 'clone') audio.play('clone', { volume: 0.45 });
        else audio.play('summon');
        break;
      case 'merge':
        if (mine) audio.play('merge');
        break;
      case 'power':
        if (mine) audio.play('powerup');
        break;
      case 'pips':
        if (mine) audio.play('pip', { volume: 0.6 });
        break;
      case 'transform':
        if (mine) audio.play('shuffle', { volume: 0.5 });
        break;
      case 'destroy':
        if (mine) audio.play('boom', { volume: 0.7 });
        break;
      case 'attack':
        if (!mine) break;
        if (e.kind === 'electric' || e.kind === 'modifiedelectric') audio.play('zap', { volume: 0.3 });
        else if (e.kind === 'ice' || e.kind === 'snowball') audio.play('freeze', { volume: 0.35 });
        else if (e.kind === 'poison') audio.play('poison', { volume: 0.35 });
        else if (e.kind === 'smite') audio.play('boom', { volume: 0.4 });
        break;
      case 'hit':
        if (e.crit) audio.play('crit', { volume: 0.6 });
        else if (mine) audio.play('hit', { volume: 0.22 });
        break;
      case 'kill':
        if (e.kind === 'boss') audio.play('boom');
        else if (e.insta && mine) audio.play('boom', { volume: 0.35 });
        else if (e.homeRun && mine) audio.play('crit', { volume: 0.5 });
        break;
      case 'arc':
        if (mine) audio.play('zap', { volume: 0.25 });
        break;
      case 'snowBoom':
        if (mine) audio.play('freeze', { volume: 0.5 });
        break;
      case 'amp':
        if (mine) audio.play('amp', { volume: 0.4 });
        break;
      case 'pin':
        if (mine && e.k === 0) audio.play('pin', { volume: 0.4 });
        break;
      case 'laser':
        if (mine) audio.play('laser', { volume: 0.4 });
        break;
      case 'swap':
        if (mine) audio.play('swap', { volume: 0.5 });
        break;
      case 'teleport':
        if (mine) audio.play('teleport', { volume: 0.4 });
        break;
      case 'release':
        if (mine) audio.play('teleport', { volume: 0.5, pitch: 0.8 });
        break;
      case 'exhaust':
        audio.play('exhaust', { volume: mine ? 0.5 : 0.35 });
        break;
      case 'berserk':
        if (mine) audio.play('berserker', { volume: 0.55 });
        break;
      case 'barrier':
        audio.play('barrier', { volume: mine ? 0.5 : 0.35 });
        break;
      case 'bounty':
        if (mine) audio.play('coin', { volume: 0.4 });
        break;
      case 'bountyCollect':
        // 兑现的 SP 归打标记的一方：对手的骰子点数变化时我方入账
        if (!mine) audio.play('coin', { volume: 0.5, pitch: 1.2 });
        break;
      case 'rekindle':
        if (mine) audio.play('rekindle', { volume: 0.5 });
        break;
      case 'boulder':
        audio.play('boulder', { volume: mine ? 0.5 : 0.3 });
        break;
      case 'healField':
        audio.play('heal', { volume: mine ? 0.5 : 0.35 });
        break;
      case 'silence':
        audio.play('silence', { volume: mine ? 0.5 : 0.35 });
        break;
      case 'royal':
        audio.play('royal', { volume: mine ? 0.5 : 0.35 });
        break;
      case 'combo':
        if (mine) audio.play('combo', { volume: 0.4, pitch: 1 + Math.min(0.6, e.count * 0.02) });
        break;
      case 'nuke':
        audio.play('nuke', { volume: e.mini ? (mine ? 0.45 : 0.3) : mine ? 0.7 : 0.45 });
        break;
      case 'bubble':
      case 'bubbleBlock':
        audio.play('bubblePop', { volume: mine ? 0.5 : 0.35 });
        break;
      case 'mine':
        audio.play('mineBlast', { volume: e.factory ? (mine ? 0.6 : 0.4) : mine ? 0.4 : 0.25 });
        break;
      case 'mineMode':
        if (mine) audio.play('click', { volume: 0.5 });
        break;
      case 'typhoon':
        if (e.phase > 0) audio.play('typhoonShift', { volume: mine ? 0.45 : 0.3 });
        break;
      case 'shield':
        audio.play('barrier', { volume: mine ? 0.4 : 0.25 });
        break;
      case 'shieldShock':
        audio.play('zap', { volume: mine ? 0.25 : 0.15 });
        break;
      case 'atomHit':
        if (mine) audio.play('zap', { volume: 0.16, pitch: 1.4 });
        break;
      case 'rage':
        if (e.level > 0 && mine) audio.play('amp', { volume: 0.25, pitch: 1 + Math.min(0.5, e.level * 0.02) });
        break;
      case 'medusa':
        if (e.count > 0) audio.play('freeze', { volume: mine ? 0.5 : 0.35, pitch: 0.75 });
        break;
      case 'tsunami':
        audio.play('boulder', { volume: mine ? 0.45 : 0.3, pitch: 1.25 });
        break;
      case 'tsunamiHit':
        if (mine) audio.play('bubblePop', { volume: 0.28, pitch: 0.7 });
        break;
      case 'spawn':
        if (e.kind === 'boss' && mine) audio.play('bossSpawn');
        break;
      case 'bossSkill':
        if (mine) audio.play(e.boss === 'silence' ? 'silence' : 'bossSkill');
        break;
      case 'assassinate':
        if (mine) audio.play('bossSkill', { volume: 0.5 });
        break;
      case 'assassinHit':
        if (mine) audio.play('boom', { volume: 0.5 });
        break;
      case 'meteor':
        if (mine) audio.play('meteor');
        break;
      case 'leak':
        audio.play(mine ? 'heartLost' : 'leak', { volume: mine ? 1 : 0.5 });
        break;
      case 'wave':
        if (!mine) break;
        if (e.phase === 'mob') audio.play('waveStart');
        audio.setMusic(e.phase === 'boss' ? 'boss' : 'battle');
        break;
      case 'sp':
        if (mine && e.why === 'mine') audio.play('sp', { volume: 0.5 });
        break;
      case 'end':
        audio.play(e.winner === 0 ? 'victory' : 'defeat');
        break;
      default:
        break;
    }
  }

  // ———————————————————————— 主循环 ————————————————————————

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.stage.resize();

    const b = this.battle;
    let alpha = 1;
    let viewDt = dt;
    if (b) {
      if (this.mode === 'battle' && !this.paused && b.winner === null) {
        // 逻辑固定 30Hz；渲染用 alpha 在两步之间插值
        this.acc += dt * this.speed;
        let steps = 0;
        while (this.acc >= SIM_DT && steps < 12) {
          b.step(SIM_DT);
          this.acc -= SIM_DT;
          steps += 1;
        }
        if (this.acc >= SIM_DT) this.acc = 0;
        alpha = this.acc / SIM_DT;
        viewDt = dt * this.speed;
      } else if (this.paused) {
        viewDt = 0;
      } else if (this.mode === 'menu' && b.winner === null) {
        // 菜单背景的演示对局按 1 倍速推进（不接 HUD 与音效）
        this.acc += dt;
        let steps = 0;
        while (this.acc >= SIM_DT && steps < 12) {
          b.step(SIM_DT);
          this.acc -= SIM_DT;
          steps += 1;
        }
        if (this.acc >= SIM_DT) this.acc = 0;
        alpha = this.acc / SIM_DT;
      }
      if (this.mode === 'battle' && b.winner !== null) {
        this.endTimer += dt;
        if (this.endTimer > 1.3) this.finish();
      } else if (this.mode === 'menu' && b.winner !== null) {
        this.demoTimer += dt;
        if (this.demoTimer > 4) this.startDemo();
      }
    }

    this.view.update(viewDt, alpha);
    this.hud.update();
    this.stage.render(dt);
  };

  /** 调试 / 冒烟测试用的状态快照 */
  debug(): Record<string, unknown> {
    const b = this.battle;
    const side = (i: number): Record<string, unknown> => {
      const s = b ? b.sides[i] : null;
      if (!s) return {};
      return {
        sp: s.sp,
        hearts: s.hearts,
        wave: s.wave.wave,
        phase: s.wave.phase,
        summons: s.summons,
        merges: s.merges,
        kills: s.kills,
        board: s.board.map((d) => (d ? d.type + d.pips : '-')).join(','),
      };
    };
    return {
      mode: this.mode,
      paused: this.paused,
      speed: this.speed,
      seed: this.seed,
      save: this.save.status,
      failedModels: [...this.assets.failed],
      screen: this.screens.name,
      battle: b ? { time: Math.round(b.time * 10) / 10, winner: b.winner, enemies: b.enemies.length, me: side(0), opp: side(1) } : null,
    };
  }
}
