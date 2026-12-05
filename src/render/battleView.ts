// 把 Battle 的状态同步到 3D 场景，并把对局事件翻译成特效。
import * as THREE from 'three';
import { PATH_LENGTH, SIM_DT } from '../core/balance';
import { DICE } from '../core/diceData';
import { ENEMY_COLOR } from '../core/enemyData';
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

const IDLE: DieStatus = { silence: 0, hacked: false, gravity: 0, meteor: 0 };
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
  private readonly mergeFrom = new Map<string, number>();
  private readonly tmpXZ: WorldXZ = { x: 0, z: 0, angle: 0 };
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private time = 0;

  constructor(stage: Stage, assets: Assets, floaterRoot: HTMLElement) {
    this.stage = stage;
    this.assets = assets;
    this.arenas = [new ArenaView(0, assets), new ArenaView(1, assets)];
    stage.scene.add(this.arenas[0].group, this.arenas[1].group);
    this.fx = new Effects(stage, floaterRoot);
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
    this.hits.clear();
    this.dead.clear();
    this.mergeFrom.clear();
    this.fx.clear();
    for (const a of this.arenas) a.clearMarks();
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
    for (const a of this.arenas) a.update(dt, this.time);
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
      } else if (e.t === 'kill' || e.t === 'leak') {
        const v = this.enemies.get(e.id);
        if (v && !this.dead.has(e.id)) {
          this.dead.set(e.id, { x: v.root.position.x, y: v.height * 0.5, z: v.root.position.z, kind: e.kind });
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
          v.setSlot(slot);
        }
        if (v.type !== d.type) {
          v.setType(d.type);
          v.spin();
        }
        if (v.pips !== d.pips) {
          v.setPips(d.pips);
          v.pop();
        }
        v.update(dt, this.time, { silence: d.silence, hacked: d.hacked, gravity: d.gravity, meteor: meteor.get(slot) ?? 0 });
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
          fx.summon(this.tmpXZ.x, this.tmpXZ.z, this.diceColor(e.die));
          break;
        case 'merge':
          slotWorld(e.side, e.to, this.tmpXZ);
          fx.merge(this.tmpXZ.x, this.tmpXZ.z, this.diceColor(e.die));
          break;
        case 'transform':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.transform(this.tmpXZ.x, this.tmpXZ.z);
          break;
        case 'destroy':
          slotWorld(e.side, e.slot, this.tmpXZ);
          fx.destroy(this.tmpXZ.x, this.tmpXZ.z);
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
          fx.shot(from, e.target, this.v2, this.diceColor(e.kind));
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
          if (p) {
            const c = e.kind === 'boss' ? FX_RED : this.color.set(ENEMY_COLOR[e.kind]);
            fx.kill(p.x, p.y, p.z, c, e.kind === 'boss');
          }
          break;
        }
        case 'leak': {
          const p = this.dead.get(e.id);
          if (p) fx.leak(p.x, p.z);
          else {
            pathWorld(e.side, 0, this.tmpXZ);
            fx.leak(this.tmpXZ.x, this.tmpXZ.z);
          }
          this.arenas[e.side].pulseGate(0xff5d6c);
          if (e.side === 0) fx.shake(0.1 + 0.08 * e.cost);
          break;
        }
        case 'bossSkill':
          for (const slot of e.slots) {
            slotWorld(e.side, slot, this.tmpXZ);
            fx.skill(this.tmpXZ.x, this.tmpXZ.z);
          }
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

  clearMarks(): void {
    this.arenas[0].clearMarks();
  }
}
