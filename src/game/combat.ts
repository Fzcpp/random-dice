// 骰子出手与周期技能。所有数值都通过 Battle.statOf 读取，数据驱动。
import {
  BLIZZARD_DURATION, FROST_DURATION, MAX_CRACK_STACKS, MAX_FROST_STACKS, MAX_PIPS, MIN_ATTACK_INTERVAL, PATH_LENGTH,
  POISON_DURATION, SLOTS, SPLASH_RADIUS,
} from '../core/balance';
import { DICE } from '../core/diceData';
import type { DiceId } from '../core/types';
import type { Battle, Die, Enemy, SideState } from './Battle';
import { pathDistance } from './path';

/** 每个格子的上下左右邻居 */
export const NEIGHBORS: number[][] = (() => {
  const out: number[][] = [];
  for (let i = 0; i < SLOTS; i++) {
    const col = i % 5;
    const row = Math.floor(i / 5);
    const list: number[] = [];
    if (col > 0) list.push(i - 1);
    if (col < 4) list.push(i + 1);
    if (row > 0) list.push(i - 5);
    if (row < 2) list.push(i + 5);
    out.push(list);
  }
  return out;
})();

/** 重建邻接缓存：光耀攻速、地狱即死、齿轮相连数量 */
function rebuildCache(b: Battle, s: SideState): void {
  s.cacheVersion = s.boardVersion;
  for (let i = 0; i < SLOTS; i++) {
    s.light[i] = 0;
    s.hell[i] = 0;
    s.gear[i] = 0;
  }
  for (let i = 0; i < SLOTS; i++) {
    const d = s.board[i];
    if (!d) continue;
    if (d.type === 'light') {
      const v = b.statOf(s.index, 'light', 'lightBuff') * d.pips;
      for (const n of NEIGHBORS[i]) s.light[n] += v;
    } else if (d.type === 'hell') {
      const v = b.statOf(s.index, 'hell', 'hellChance') * d.pips;
      for (const n of NEIGHBORS[i]) s.hell[n] += v;
    }
  }
  const seen = new Array<boolean>(SLOTS).fill(false);
  for (let i = 0; i < SLOTS; i++) {
    const d = s.board[i];
    if (!d || d.type !== 'gear' || seen[i]) continue;
    const group: number[] = [];
    const stack = [i];
    seen[i] = true;
    while (stack.length) {
      const cur = stack.pop() as number;
      group.push(cur);
      for (const n of NEIGHBORS[cur]) {
        const nd = s.board[n];
        if (nd && nd.type === 'gear' && !seen[n]) {
          seen[n] = true;
          stack.push(n);
        }
      }
    }
    for (const g of group) s.gear[g] = group.length;
  }
}

export function attackInterval(b: Battle, s: SideState, slot: number, d: Die): number {
  let interval = b.statOf(s.index, d.type, 'interval');
  if (interval <= 0) return Infinity;
  if (d.type === 'wind') interval /= 1 + b.statOf(s.index, 'wind', 'speedUp');
  if (d.type === 'mightywind' && d.gust > 0) interval = MIN_ATTACK_INTERVAL;
  interval /= 1 + s.light[slot];
  interval /= d.pips;
  return Math.max(MIN_ATTACK_INTERVAL, interval);
}

function front(list: Enemy[]): Enemy | null {
  let best: Enemy | null = null;
  for (const e of list) if (!best || e.dist > best.dist) best = e;
  return best;
}

/** 优先攻击没有对应效果的敌人；全部都有时退回最前 */
function frontWithout(list: Enemy[], marked: (e: Enemy) => boolean): Enemy | null {
  let best: Enemy | null = null;
  for (const e of list) {
    if (marked(e)) continue;
    if (!best || e.dist > best.dist) best = e;
  }
  return best ?? front(list);
}

function pickTarget(b: Battle, s: SideState, d: Die): Enemy | null {
  const def = DICE[d.type];
  if (def.target === 'none') return null;
  const list = b.enemiesOn(s.index);
  if (!list.length) return null;
  if (def.target === 'random') return b.rng.pick(list);
  if (def.target === 'strong') {
    let best: Enemy | null = null;
    for (const e of list) if (!best || e.hp > best.hp) best = e;
    return best;
  }
  switch (d.type) {
    case 'poison':
      return frontWithout(list, (e) => e.poisonT > 0);
    case 'crack':
      return frontWithout(list, (e) => e.crack >= MAX_CRACK_STACKS);
    case 'infect':
      return frontWithout(list, (e) => e.infect);
    case 'absorb':
      return frontWithout(list, (e) => e.absorb > 0);
    default:
      return front(list);
  }
}

/** 一次普通攻击命中：被篡改的骰子改为治疗，否则按暴击结算 */
function hit(b: Battle, s: SideState, d: Die, target: Enemy, amount: number): void {
  if (target.dead) return;
  if (d.hacked) {
    b.heal(target, amount, s.index);
    return;
  }
  const crit = b.rng.chance(b.critChance());
  b.damage(target, crit ? amount * (1 + s.critDmg / 100) : amount, s.index, crit);
}

function performAttack(b: Battle, s: SideState, slot: number, d: Die): boolean {
  const target = pickTarget(b, s, d);
  if (!target) return false;
  const side = s.index;
  b.emit({ t: 'attack', side, slot, target: target.id, kind: d.type });
  const base = (): number => b.statOf(side, d.type, 'dmg');

  switch (d.type) {
    case 'fire': {
      const splash = b.statOf(side, 'fire', 'splash');
      hit(b, s, d, target, base() + splash);
      for (const e of b.enemiesOn(side)) {
        if (e !== target && pathDistance(e.dist, target.dist) <= SPLASH_RADIUS) hit(b, s, d, e, splash);
      }
      break;
    }
    case 'electric': {
      hit(b, s, d, target, base());
      const chain = b.statOf(side, 'electric', 'chain');
      const order = b.enemiesOn(side).sort((a, c) => c.dist - a.dist);
      const idx = order.indexOf(target);
      hit(b, s, d, target, chain);
      if (idx >= 0 && idx + 1 < order.length) hit(b, s, d, order[idx + 1], chain * 0.7);
      if (idx >= 0 && idx + 2 < order.length) hit(b, s, d, order[idx + 2], chain * 0.3);
      break;
    }
    case 'poison': {
      hit(b, s, d, target, base());
      const p = b.statOf(side, 'poison', 'poison');
      target.poison = Math.max(target.poison, p);
      target.poisonT = POISON_DURATION;
      target.poisonTick = 1;
      b.damage(target, p, side);
      break;
    }
    case 'ice': {
      hit(b, s, d, target, base());
      if (!target.dead) {
        target.frost = Math.min(MAX_FROST_STACKS, target.frost + 1);
        target.frostVal = Math.max(target.frostVal, b.statOf(side, 'ice', 'slow'));
        target.frostT = FROST_DURATION;
      }
      break;
    }
    case 'iron': {
      const bossish = target.kind === 'boss' || target.kind === 'big';
      hit(b, s, d, target, base() * (bossish ? 2 : 1));
      break;
    }
    case 'gamble': {
      const dmg = base() + b.rng.range(1, s.critDmg);
      if (d.hacked) b.heal(target, dmg, side);
      else b.damage(target, dmg, side, false);
      break;
    }
    case 'lock': {
      hit(b, s, d, target, base());
      if (!target.dead && !target.lockImmune && b.rng.chance(b.statOf(side, 'lock', 'lockChance'))) {
        target.locked = b.statOf(side, 'lock', 'lockDur');
        target.lockImmune = true;
      }
      break;
    }
    case 'crack': {
      hit(b, s, d, target, base());
      if (!target.dead) {
        target.crack = Math.min(MAX_CRACK_STACKS, target.crack + 1);
        target.crackVal = Math.max(target.crackVal, b.statOf(side, 'crack', 'crack') * d.pips);
      }
      break;
    }
    case 'infect': {
      target.infect = true;
      target.gasDmg = b.statOf(side, 'infect', 'gas') * d.pips;
      break;
    }
    case 'absorb': {
      hit(b, s, d, target, base());
      if (!target.dead && target.absorb <= 0) {
        target.absorb = b.statOf(side, 'absorb', 'absorbSp') * d.pips;
        target.absorbCd = b.statOf(side, 'absorb', 'absorbCd');
        target.absorbT = target.absorbCd;
      }
      break;
    }
    case 'gear': {
      hit(b, s, d, target, base() * (1 + b.statOf(side, 'gear', 'gearRate') * Math.max(0, s.gear[slot] - 1)));
      break;
    }
    default:
      hit(b, s, d, target, base());
  }

  // 地狱：相邻骰子获得即死概率
  const hell = s.hell[slot];
  if (hell > 0 && !d.hacked && !target.dead && target.kind !== 'boss' && b.rng.chance(hell)) {
    b.kill(target, side, true);
  }
  return true;
}

function tickPeriodic(b: Battle, s: SideState, slot: number, d: Die, dt: number): void {
  const side = s.index;
  switch (d.type) {
    case 'mine': {
      d.cycle -= dt;
      if (d.cycle <= 0) {
        d.cycle += b.statOf(side, 'mine', 'mineCd');
        b.addSp(side, b.statOf(side, 'mine', 'mineSp') * d.pips, 'mine');
      }
      break;
    }
    case 'thorn': {
      d.cycle -= dt;
      if (d.cycle <= 0) {
        d.cycle += Math.max(MIN_ATTACK_INTERVAL, b.statOf(side, 'thorn', 'interval') / d.pips);
        b.traps.push({
          id: b.nextId++,
          side,
          dist: b.rng.range(0, PATH_LENGTH),
          t: b.statOf(side, 'thorn', 'trapDur'),
          dmg: b.statOf(side, 'thorn', 'trapDmg') * d.pips,
          hit: [],
        });
      }
      break;
    }
    case 'blizzard': {
      d.cycle -= dt;
      if (d.cycle <= 0) {
        d.cycle += b.statOf(side, 'blizzard', 'blizCd');
        const val = b.statOf(side, 'blizzard', 'blizSlow') * d.pips;
        for (const e of b.enemiesOn(side)) {
          e.bliz = Math.min(MAX_FROST_STACKS, e.bliz + 1);
          e.blizVal = Math.max(e.blizVal, val);
          e.blizT = BLIZZARD_DURATION;
        }
        b.emit({ t: 'attack', side, slot, target: -1, kind: 'blizzard' });
      }
      break;
    }
    case 'mightywind': {
      if (d.gust > 0) d.gust -= dt;
      d.gustCd -= dt;
      if (d.gustCd <= 0) {
        d.gustCd += b.statOf(side, 'mightywind', 'gustCd');
        d.gust = b.statOf(side, 'mightywind', 'gustDur');
        b.emit({ t: 'transform', side, slot, die: d.type, pips: d.pips, why: 'gust' });
      }
      break;
    }
    case 'growth': {
      if (d.pips >= MAX_PIPS) break;
      d.grow -= dt;
      if (d.grow <= 0) {
        d.pips += 1;
        b.transformDie(side, slot, b.rng.pick(s.deck), 'growth');
      }
      break;
    }
    default:
      break;
  }
}

export function updateBoard(b: Battle, s: SideState, dt: number): void {
  if (s.cacheVersion !== s.boardVersion) rebuildCache(b, s);
  for (let i = 0; i < SLOTS; i++) {
    const d = s.board[i];
    if (!d) continue;
    if (d.silence > 0) {
      d.silence -= dt;
      continue;
    }
    if (d.gravity > 0) {
      d.gravity -= dt;
      if (d.gravity <= 0) {
        d.gravity = 0;
        b.forceMerge(s.index, i);
      }
      const cur = s.board[i];
      if (!cur || cur.id !== d.id) continue;
    }
    tickPeriodic(b, s, i, d, dt);
    if (DICE[d.type].target === 'none') continue;
    d.cd -= dt;
    let guard = 0;
    while (d.cd <= 0 && guard++ < 6) {
      if (!performAttack(b, s, i, d)) {
        d.cd = 0.05;
        break;
      }
      d.cd += attackInterval(b, s, i, d);
    }
    if (d.cd < 0) d.cd = 0;
  }
}

export type { DiceId };
