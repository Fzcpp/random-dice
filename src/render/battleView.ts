// 把 Battle 的状态同步到 3D 场景，并把对局事件翻译成特效。
import * as THREE from 'three';
import { PATH_LENGTH, SIM_DT, WAVE_SPLASH_MAX, WAVE_SPLASH_STEP } from '../core/balance';
import { DICE } from '../core/diceData';
import { ENEMY_HEX } from '../core/palette';
import type { DiceId, EnemyKind, Side } from '../core/types';
import type { Battle, BattleEvent } from '../game/Battle';
import { ArenaView, MarkState } from './arenaView';
import { Assets } from './assets';
import { DieStatus, DieView } from './diceView';
import { Effects, FX_RED } from './effects';
import { EnemyView, enemyModelKey } from './enemyView';
import { WorldXZ, pathWorld, slotAt, slotWorld } from './layout';
import type { Stage } from './stage';

interface HitAgg {
  amount: number;
  crit: boolean;
  heal: boolean;
  t: number;
  x: number;
  y: number;
  z: number;
}

interface DeadPos {
  x: number;
  y: number;
  z: number;
  kind: EnemyKind;
}

/** 本垒打：被重击击飞、正在空中翻滚的怪物 */
interface Flying {
  v: EnemyView;
  t: number;
  vx: number;
  vy: number;
  vz: number;
}

const IDLE: DieStatus = { silence: 0, hacked: false, gravity: 0, meteor: 0, exhaust: 0, stored: 0, berserk: 0, barriers: 0, marks: 0, dormant: false, active: false, ember: 1, timeDown: 0, bubbles: 0, phase: 0 };
const SIDES: Side[] = [0, 1];

export class BattleView {
  battle: Battle | null = null;
  /** 每个对局事件都会回调一次（界面与音频用） */
  onEvent: ((e: BattleEvent) => void) | null = null;
  readonly fx: Effects;

  private readonly stage: Stage;
  private readonly assets: Assets;
  private readonly arenas: [ArenaView, ArenaView];
  private readonly dice: [Map<number, DieView>, Map<number, DieView>] = [new Map(), new Map()];
  private readonly leaving: DieView[] = [];
  private readonly enemies = new Map<number, EnemyView>();
  private readonly pool = new Map<string, EnemyView[]>();
  private readonly hits = new Map<number, HitAgg>();
  private readonly dead = new Map<number, DeadPos>();
  private readonly flying: Flying[] = [];
  private readonly mergeFrom = new Map<string, number>();
  private readonly tmpXZ: WorldXZ = { x: 0, z: 0, angle: 0 };
  private readonly tmpXZ2: WorldXZ = { x: 0, z: 0, angle: 0 };
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private time = 0;

  constructor(stage: Stage, assets: Assets, floaterRoot: HTMLElement) {
    this.stage = stage;
    this.assets = assets;
    // 构造发生在模型加载之前，这里先放一份替身几何；加载完成后由 rebuildArenas() 换成正式模型
    this.arenas = [new ArenaView(0, assets), new ArenaView(1, assets)];
    stage.scene.add(this.arenas[0].group, this.arenas[1].group);
    this.fx = new Effects(stage, floaterRoot, assets);
  }

  /** 模型加载完成后调用：把两块场地换成正式模型（必须在 assets.load() 之后） */
  rebuildArenas(): void {
    this.stage.scene.remove(this.arenas[0].group, this.arenas[1].group);
    this.arenas[0] = new ArenaView(0, this.assets);
    this.arenas[1] = new ArenaView(1, this.assets);
    this.stage.scene.add(this.arenas[0].group, this.arenas[1].group);
  }

  get canvas(): HTMLCanvasElement {
    return this.stage.renderer.domElement;
  }

  private readonly resolve = (id: number, out: THREE.Vector3): boolean => {
    const v = this.enemies.get(id);
    if (!v) return false;
    out.set(v.root.position.x, v.height * 0.55, v.root.position.z);
    return true;
  };

  /** 敌人还活着就取它的位置；已经被这一帧击杀就取死亡位置（弹道后到时目标可能已经不在） */
  private readonly resolveAny = (id: number, out: THREE.Vector3): boolean => {
    if (this.resolve(id, out)) return true;
    const p = this.dead.get(id);
    if (!p) return false;
    out.set(p.x, p.y, p.z);
    return true;
  };

  attach(battle: Battle): void {
    this.detach();
    this.battle = battle;
  }

  detach(): void {
    for (const map of this.dice) {
      for (const v of map.values()) v.dispose();
      map.clear();
    }
    for (const v of this.leaving) v.dispose();
    this.leaving.length = 0;
    for (const v of this.enemies.values()) this.recycle(v);
    this.enemies.clear();
    for (const f of this.flying) this.recycle(f.v);
    this.flying.length = 0;
    this.hits.clear();
    this.dead.clear();
    this.mergeFrom.clear();
    this.fx.clear();
    for (const a of this.arenas) a.clearMarks();
    this.arenas[0].setRange(-1, 0, '');
    this.battle = null;
  }

  // ———————————————————————— 每帧同步 ————————————————————————

  /** dt：真实帧时间；alpha：距离上一次逻辑步进的进度（0..1），用于让敌人移动更顺滑 */
  update(dt: number, alpha: number): void {
    const b = this.battle;
    if (!b) return;
    this.time += dt;
    this.prescan(b);
    this.syncDice(b, dt);
    this.syncEnemies(b, dt, alpha);
    this.handleEvents(b);
    this.flushHits(dt);
    this.fx.syncFields(b, dt, this.time);
    this.fx.update(dt, this.resolve);
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i];
      f.t += dt;
      f.vy -= 18 * dt;
      const p = f.v.root.position;
      p.x += f.vx * dt;
      p.y += f.vy * dt;
      p.z += f.vz * dt;
      f.v.root.rotation.x += dt * 10;
      f.v.root.rotation.z += dt * 7;
      if (f.t > 1.2) {
        this.recycle(f.v);
        this.flying.splice(i, 1);
      }
    }
    for (let i = 0; i < 2; i++) {
      this.arenas[i].setDeadly(b.sides[i].deadly);
      this.arenas[i].update(dt, this.time);
    }
    for (let i = this.leaving.length - 1; i >= 0; i--) {
      const v = this.leaving[i];
      v.update(dt, this.time, IDLE);
      if (v.done) {
        v.dispose();
        this.leaving.splice(i, 1);
      }
    }
  }

  /** 先看一遍事件：记住合成来源与死亡位置，供同步阶段使用 */
  private prescan(b: Battle): void {
    this.mergeFrom.clear();
    this.dead.clear();
    for (const e of b.events) {
      if (e.t === 'merge') {
        this.mergeFrom.set(e.side + ':' + e.from, e.to);
      } else if (e.t === 'kill' || e.t === 'leak' || e.t === 'teleport') {
        const v = this.enemies.get(e.id);
        if (v && !this.dead.has(e.id)) {
          this.dead.set(e.id, { x: v.root.position.x, y: v.height * 0.5, z: v.root.position.z, kind: e.t === 'teleport' ? 'common' : e.kind });
          // 本垒打：模型交给 flying 列表继续播放，不再走回收流程
          if (e.t === 'kill' && e.homeRun) {
            this.enemies.delete(e.id);
            slotWorld(e.side, 7, this.tmpXZ);
            let dx = v.root.position.x - this.tmpXZ.x;
            let dz = v.root.position.z - this.tmpXZ.z;
            const len = Math.hypot(dx, dz) || 1;
            dx /= len;
            dz /= len;
            v.launch();
            this.flying.push({ v, t: 0, vx: dx * 9, vy: 8, vz: dz * 9 });
          }
        }
      }
    }
  }

  private syncDice(b: Battle, dt: number): void {
    const meteor = new Map<number, number>();
    for (const side of SIDES) {
      const s = b.sides[side];
      const map = this.dice[side];
      const seen = new Set<number>();
      meteor.clear();
      for (const m of b.meteors) if (m.side === side) meteor.set(m.slot, m.t);
      for (let slot = 0; slot < s.board.length; slot++) {
        const d = s.board[slot];
        if (!d) continue;
        seen.add(d.id);
        let v = map.get(d.id);
        if (!v) {
          v = new DieView(this.assets, side, slot, d.type, d.pips);
          v.id = d.id;
          v.drop();
          map.set(d.id, v);
          this.stage.scene.add(v.group);
        } else if (v.slot !== slot) {
          const ox = v.homeX;
          const oz = v.homeZ;
          v.setSlot(slot);
          v.glideFrom(ox, oz);
          v.pop();
        }
        if (v.type !== d.type) {
          v.setType(d.type);
          v.spin();
        }
        if (v.pips !== d.pips) {
          v.setPips(d.pips);
          v.pop();
        }
        const solitude = d.type === 'solitude' && b.solitudeActive(side, slot);
        v.update(dt, this.time, {
          silence: d.silence,
          hacked: d.hacked,
          gravity: d.gravity,
          meteor: meteor.get(slot) ?? 0,
          exhaust: d.exhaust,
          stored: d.stored.length,
          berserk: d.berserk,
          barriers: d.barriers,
          marks: d.marks.length,
          dormant: d.type === 'solitude' && !solitude,
          active: solitude,
          ember: d.ember,
          timeDown: b.timeDown(side, d.pips),
          bubbles: d.bubbles,
          phase: d.type === 'typhoon' ? d.phase : 0,
        });
      }
      for (const [id, v] of map) {
        if (seen.has(id)) continue;
        map.delete(id);
        const to = this.mergeFrom.get(side + ':' + v.slot);
        if (to !== undefined) {
          slotWorld(side, to, this.tmpXZ);
          v.flyTo(this.tmpXZ.x, this.tmpXZ.z, 0.16);
        } else {
          v.shrink(0.22);
        }
        this.leaving.push(v);
      }
    }
  }

  private syncEnemies(b: Battle, dt: number, alpha: number): void {
    const seen = new Set<number>();
    for (const e of b.enemies) {
      if (e.dead) continue;
      seen.add(e.id);
      let v = this.enemies.get(e.id);
      if (!v) {
        const key = enemyModelKey(e);
        const free = this.pool.get(key);
        v = free && free.length ? (free.pop() as EnemyView) : new EnemyView(this.assets, key, e.kind, e.boss);
        v.reset(e);
        this.stage.scene.add(v.root);
        this.enemies.set(e.id, v);
      }
      const dist = Math.min(PATH_LENGTH, e.dist + b.enemySpeed(e) * alpha * SIM_DT);
      v.update(dt, this.time, e, dist);
    }
    for (const [id, v] of this.enemies) {
      if (seen.has(id)) continue;
      this.enemies.delete(id);
      this.recycle(v);
    }
  }

  private recycle(v: EnemyView): void {
    v.root.visible = false;
    v.root.removeFromParent();
    let free = this.pool.get(v.key);
    if (!free) {
      free = [];
      this.pool.set(v.key, free);
    }
    free.push(v);
  }

  private viewAtSlot(side: Side, slot: number): DieView | undefined {
    for (const v of this.dice[side].values()) if (v.slot === slot) return v;
    return undefined;
  }

  private diceColor(id: DiceId): THREE.Color {
    return this.color.set(DICE[id].color);
  }

  private handleEvents(b: Battle): void {
    const fx = this.fx;
    for (const e of b.events) {
      switch (e.t) {
        case 'summon':
          slotWorld(e.side, e.slot, this.tmpXZ);
          if (e.why === 'clone' && e.from !== undefined && e.from >= 0) {
            // 克隆：母体到复制体之间画一道连线
            slotWorld(e.side, e.from, this.tmpXZ2);
            fx.clone(this.tmpXZ2.x, this.tmpXZ2.z, this.tmpXZ.x, this.tmpXZ.z, this.diceColor(e.die));
          } else {
            fx.summon(this.tmpXZ.x, this.tmpXZ.z, this.diceColor(e.die));
          }
          break;
        case 'merge':
          slotWorld(e.side, e.to, this.tmpXZ);
          fx.merge(this.tmpXZ.x, this.tmpXZ.z, this.diceColor(e.die));
          break;
        case 'transform':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.transform(this.tmpXZ.x, this.tmpXZ.z);
          if (e.why === 'crackedgrowth' && e.delta !== 0) fx.grow(this.tmpXZ.x, this.tmpXZ.z, e.delta > 0);
          break;
        case 'destroy':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.destroy(this.tmpXZ.x, this.tmpXZ.z);
          if (e.why === 'crackedgrowth') fx.shatter(this.tmpXZ.x, this.tmpXZ.z);
          break;
        case 'arc':
          if (!this.resolve(e.from, this.v1) || !this.resolve(e.to, this.v2)) break;
          fx.arc(this.v1, this.v2, this.diceColor('modifiedelectric'));
          break;
        case 'snowBoom':
          if (!this.resolve(e.id, this.v1)) break;
          fx.snowBoom(this.v1.x, this.v1.z);
          break;
        case 'amp':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.amp(this.tmpXZ.x, this.tmpXZ.z, e.level, this.diceColor('wave'));
          break;
        case 'pin': {
          const v = this.viewAtSlot(e.side, e.slot);
          if (!v) break;
          if (e.from < 0) this.v1.set(v.group.position.x, 0.78, v.group.position.z);
          else if (!this.resolveAny(e.from, this.v1)) break;
          if (!this.resolveAny(e.to, this.v2)) break;
          if (e.k === 0) v.kick(this.v2.x - this.v1.x, this.v2.z - this.v1.z);
          fx.pin(this.v1, this.v2, this.diceColor('pinball'), e.k);
          break;
        }
        case 'laser': {
          const v = this.viewAtSlot(e.side, e.slot);
          if (!v) break;
          pathWorld(e.side, e.from, this.tmpXZ);
          v.kick(this.tmpXZ.x - v.group.position.x, this.tmpXZ.z - v.group.position.z);
          fx.laser(this.v1.set(v.group.position.x, 0.7, v.group.position.z), this.tmpXZ.x, this.tmpXZ.z, this.diceColor('laser'));
          break;
        }
        case 'swap':
          slotWorld(e.side, e.from, this.tmpXZ);
          slotWorld(e.side, e.to, this.tmpXZ2);
          fx.swap(this.tmpXZ.x, this.tmpXZ.z, this.tmpXZ2.x, this.tmpXZ2.z, this.diceColor('switch'));
          break;
        case 'teleport': {
          if (!this.resolveAny(e.id, this.v1)) break;
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.teleport(this.v1.x, this.v1.z, this.tmpXZ.x, this.tmpXZ.z, this.diceColor('teleport'));
          break;
        }
        case 'release': {
          pathWorld(e.to, 0, this.tmpXZ);
          fx.release(this.tmpXZ.x, this.tmpXZ.z, e.count, this.diceColor('teleport'));
          this.arenas[e.to].pulseGate();
          break;
        }
        case 'exhaust':
          for (const slot of e.slots) {
            slotWorld(e.side, slot, this.tmpXZ);
            fx.exhaust(this.tmpXZ.x, this.tmpXZ.z);
          }
          break;
        case 'berserk':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.berserk(this.tmpXZ.x, this.tmpXZ.z);
          if (e.side === 0) fx.shake(0.06);
          break;
        case 'barrier':
          // 挡下技能的那一侧场地中央升起一圈护盾
          slotWorld(e.side, 7, this.tmpXZ);
          fx.barrier(this.tmpXZ.x, this.tmpXZ.z);
          break;
        case 'bounty':
          // 标记打在对手的盘面上
          for (const slot of e.slots) {
            slotWorld(e.side === 0 ? 1 : 0, slot, this.tmpXZ);
            fx.bountyMark(this.tmpXZ.x, this.tmpXZ.z);
          }
          break;
        case 'bountyCollect':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.bountyCollect(this.tmpXZ.x, this.tmpXZ.z, e.value);
          break;
        case 'extinguish':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.extinguish(this.tmpXZ.x, this.tmpXZ.z);
          break;
        case 'rekindle': {
          // 火星从燃烧的那枚（e.from）飞到被重燃的那枚（e.slot）
          slotWorld(e.side, e.from, this.tmpXZ2);
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.rekindle(this.tmpXZ2.x, this.tmpXZ2.z, this.tmpXZ.x, this.tmpXZ.z);
          const v = this.viewAtSlot(e.side, e.slot);
          if (v) v.pop();
          break;
        }
        case 'boulder': {
          const v = this.viewAtSlot(e.side, e.slot);
          if (v) v.pop();
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.boulderStart(this.tmpXZ.x, this.tmpXZ.z);
          break;
        }
        case 'healField':
          // 回复落在对手的场地上：那一侧的场地中央升起一圈绿光
          slotWorld(e.target, 7, this.tmpXZ);
          fx.healField(this.tmpXZ.x, this.tmpXZ.z, e.pct, e.count);
          break;
        case 'silence':
          for (const slot of e.slots) {
            slotWorld(e.side, slot, this.tmpXZ);
            fx.silence(this.tmpXZ.x, this.tmpXZ.z);
          }
          break;
        case 'royal':
          for (const slot of e.slots) {
            slotWorld(e.side, slot, this.tmpXZ);
            fx.royal(this.tmpXZ.x, this.tmpXZ.z);
          }
          break;
        case 'combo':
          // 连击数飘在那一侧场地的中央
          slotWorld(e.side, 7, this.tmpXZ);
          fx.combo(this.tmpXZ.x, this.tmpXZ.z, e.count, e.delta);
          break;
        case 'nuke':
          pathWorld(e.side, e.dist, this.tmpXZ);
          fx.nuke(this.tmpXZ.x, this.tmpXZ.z, e.radius, e.mini, e.kills);
          if (e.side === 0) fx.shake(e.mini ? 0.05 : 0.14);
          break;
        case 'bubble':
          for (const slot of e.slots) {
            slotWorld(e.side, slot, this.tmpXZ);
            fx.bubblePop(this.tmpXZ.x, this.tmpXZ.z);
          }
          break;
        case 'bubbleBlock':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.bubbleBlock(this.tmpXZ.x, this.tmpXZ.z);
          break;
        case 'mine':
          pathWorld(e.side, e.dist, this.tmpXZ);
          fx.mineBlast(this.tmpXZ.x, this.tmpXZ.z, e.factory, e.count);
          if (e.side === 0 && e.factory) fx.shake(0.06);
          break;
        case 'typhoon':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.typhoonShift(this.tmpXZ.x, this.tmpXZ.z, e.phase);
          break;
        case 'shield':
          pathWorld(e.side, e.dist, this.tmpXZ);
          fx.shieldUp(this.tmpXZ.x, this.tmpXZ.z, e.dur);
          break;
        case 'shieldShock':
          pathWorld(e.side, e.dist, this.tmpXZ);
          fx.shieldShock(this.tmpXZ.x, this.tmpXZ.z, e.count);
          break;
        case 'atomHit':
          if (!this.resolveAny(e.target, this.v2)) break;
          fx.atomHit(this.v2.x, this.v2.y, this.v2.z);
          break;
        case 'rage':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.rage(this.tmpXZ.x, this.tmpXZ.z, e.level);
          break;
        case 'medusa':
          // 石化落在这一侧场地中央
          slotWorld(e.side, 7, this.tmpXZ);
          fx.medusa(this.tmpXZ.x, this.tmpXZ.z, e.dur, e.count, e.merge);
          break;
        case 'tsunami':
          pathWorld(e.side, PATH_LENGTH, this.tmpXZ);
          fx.tsunamiStart(this.tmpXZ.x, this.tmpXZ.z);
          break;
        case 'tsunamiHit':
          if (!this.resolveAny(e.target, this.v2)) break;
          fx.tsunamiHit(this.v2.x, this.v2.y, this.v2.z);
          break;
        case 'pips': {
          const v = this.viewAtSlot(e.side, e.slot);
          if (v) v.pop();
          break;
        }
        case 'power': {
          const board = b.sides[e.side].board;
          for (let i = 0; i < board.length; i++) {
            const d = board[i];
            if (!d || d.type !== e.die) continue;
            slotWorld(e.side, i, this.tmpXZ);
            fx.power(this.tmpXZ.x, this.tmpXZ.z, this.diceColor(e.die));
          }
          break;
        }
        case 'attack': {
          const v = this.viewAtSlot(e.side, e.slot);
          if (!v) break;
          const from = this.v1.set(v.group.position.x, 0.78, v.group.position.z);
          if (e.target < 0) {
            fx.frost(from.x, from.z);
            break;
          }
          if (!this.resolve(e.target, this.v2)) break;
          v.kick(this.v2.x - from.x, this.v2.z - from.z);
          if (e.kind === 'sword') {
            // 近战：剑光直接落在目标身上
            fx.shot(from, e.target, this.v2, this.diceColor(e.kind), 34);
            fx.spark(this.v2.x, this.v2.y, this.v2.z, this.diceColor(e.kind), false);
          } else if (e.kind === 'smite') {
            fx.shot(from, e.target, this.v2, this.diceColor(e.kind), 40);
            fx.smite(this.v2.x, this.v2.y, this.v2.z, this.diceColor(e.kind));
            if (e.side === 0) fx.shake(0.05);
          } else if (e.kind === 'pinball') {
            // 弹珠的弹道由 pin 事件播放，这里不重复画
          } else if (e.kind === 'wave') {
            fx.shot(from, e.target, this.v2, this.diceColor(e.kind));
            const d = b.sides[e.side].board[e.slot];
            if (d) fx.wave(this.v2.x, this.v2.z, Math.min(WAVE_SPLASH_MAX, d.amp * WAVE_SPLASH_STEP), this.diceColor(e.kind));
          } else {
            fx.shot(from, e.target, this.v2, this.diceColor(e.kind));
          }
          break;
        }
        case 'hit': {
          const ev = this.enemies.get(e.target);
          if (ev) ev.hit();
          let a = this.hits.get(e.target);
          if (!a) {
            a = { amount: 0, crit: false, heal: false, t: 0.22, x: 0, y: 0, z: 0 };
            this.hits.set(e.target, a);
          }
          a.amount += e.amount;
          a.crit = a.crit || e.crit;
          a.heal = a.heal || e.heal;
          if (ev) {
            a.x = ev.root.position.x;
            a.y = ev.height + 0.4;
            a.z = ev.root.position.z;
          }
          if (e.crit && ev) fx.spark(ev.root.position.x, ev.height * 0.6, ev.root.position.z, this.diceColor('fire'), true);
          break;
        }
        case 'spawn':
          if (e.kind === 'boss') {
            pathWorld(e.side, 0, this.tmpXZ);
            fx.bossSpawn(this.tmpXZ.x, this.tmpXZ.z);
            if (e.side === 0) fx.shake(0.1);
          }
          this.arenas[e.side].pulseGate();
          break;
        case 'kill': {
          const p = this.dead.get(e.id);
          if (!p) break;
          if (e.homeRun) {
            fx.homeRun(p.x, p.y, p.z);
            if (e.side === 0) fx.shake(0.08);
            break;
          }
          const c = e.kind === 'boss' ? FX_RED : this.color.set(ENEMY_HEX.body);
          fx.kill(p.x, p.y, p.z, c, e.kind === 'boss');
          if (e.insta) fx.insta(p.x, p.y, p.z);
          break;
        }
        case 'leak': {
          const p = this.dead.get(e.id);
          if (p) fx.leak(p.x, p.z);
          else {
            pathWorld(e.side, 0, this.tmpXZ);
            fx.leak(this.tmpXZ.x, this.tmpXZ.z);
          }
          this.arenas[e.side].pulseGate(FX_RED.getHex());
          if (e.side === 0) fx.shake(0.1 + 0.08 * e.cost);
          break;
        }
        case 'bossSkill':
          for (const slot of e.slots) {
            slotWorld(e.side, slot, this.tmpXZ);
            fx.skill(this.tmpXZ.x, this.tmpXZ.z);
          }
          break;
        case 'assassinate': {
          slotWorld(e.from, e.fromSlot, this.tmpXZ);
          const sx = this.tmpXZ.x;
          const sz = this.tmpXZ.z;
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.assassinate(sx, sz, this.tmpXZ.x, this.tmpXZ.z, e.delay);
          break;
        }
        case 'assassinHit':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.skill(this.tmpXZ.x, this.tmpXZ.z);
          if (e.side === 0) fx.shake(0.06);
          break;
        case 'assassinMiss':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.fizzle(this.tmpXZ.x, this.tmpXZ.z);
          break;
        default:
          break;
      }
      if (this.onEvent) this.onEvent(e);
    }
    b.events.length = 0;
  }

  /** 同一目标 0.22 秒内的伤害合并成一个数字，避免满屏飘字 */
  private flushHits(dt: number): void {
    for (const [id, a] of this.hits) {
      a.t -= dt;
      if (a.t > 0) continue;
      this.hits.delete(id);
      if (a.amount <= 0) continue;
      const text = (a.heal ? '+' : '') + Math.round(a.amount);
      this.fx.number(a.x, a.y, a.z, text, a.heal ? 'heal' : a.crit ? 'crit' : 'dmg');
    }
  }

  // ———————————————————————— 交互 ————————————————————————

  /** 我方盘面：屏幕坐标 → 格编号；没点中返回 -1 */
  pickSlot(clientX: number, clientY: number): number {
    if (!this.stage.pick(clientX, clientY, 0.4, this.v1)) return -1;
    return slotAt(this.v1.x, this.v1.z);
  }

  dieAt(slot: number): DieView | undefined {
    return this.viewAtSlot(0, slot);
  }

  drag(view: DieView, clientX: number, clientY: number): void {
    if (!this.stage.pick(clientX, clientY, 0.55, this.v1)) return;
    view.setDrag(this.v1.x - view.homeX, this.v1.z - view.homeZ, true);
  }

  release(view: DieView): void {
    view.setDrag(0, 0, false);
  }

  setMark(slot: number, state: MarkState): void {
    this.arenas[0].setMark(slot, state);
  }

  /** 剑刃的近战范围圈；slot 为 -1 时隐藏 */
  setRange(slot: number, radius: number, color: string): void {
    this.arenas[0].setRange(slot, radius, color);
  }

  clearMarks(): void {
    this.arenas[0].clearMarks();
  }
}
