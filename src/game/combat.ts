// 骰子出手与周期技能。所有数值都通过 Battle.statOf 读取，数据驱动。
import {
  BERSERKER_COOLDOWN, BERSERKER_MAX_BONUS, BERSERKER_MIN_MONSTERS, BERSERKER_PER_MONSTER, BLIZZARD_DURATION, BOUNTY_MAX_MULT, FROST_DURATION, MAX_CRACK_STACKS, MAX_FROST_STACKS, MAX_PIPS, MAX_SNOW_STACKS, MIN_ATTACK_INTERVAL, PATH_LENGTH,
  ATOM_HIT_RADIUS, ATOM_RADIUS, PINBALL_FLOOR, POISON_DURATION, RAGE_MAX_PER_PIP, SHIELD_RETRY, SLOTS, SPLASH_RADIUS, TUNING, TYPHOON_BASIC, TYPHOON_PHASE_DIV, WAVE_SPLASH_MAX, WAVE_SPLASH_RATIO, WAVE_SPLASH_STEP,
} from '../core/balance';
import { DICE } from '../core/diceData';
import { BIG_ATOM_RADIUS, BIG_ATOM_SPEED, RITUAL_INTERVAL, SAFETY_MAX_PIPS, SAND_CLOUD_RADIUS_SMALL, SHAPE_MEMORY_LOCK } from '../core/traitData';
import type { DiceId } from '../core/types';
import type { Battle, Die, Enemy, SideState } from './Battle';
import { pathDistance, pathPoint, slotPathDistance, slotPos } from './path';

/** 箭矢每出手这么多次触发一次强化箭 */
const ARROW_EVERY = 5;
/** 激光每出手这么多次发射一道激光 */
const LASER_EVERY = 10;
/** 弹珠最多弹射 3 × 点数次 */
const PINBALL_PER_PIP = 3;
/** 克隆最多复制 3 × 点数次 */
const CLONE_PER_PIP = 3;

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

/** 每个格子的周围 8 格（克隆的复制范围） */
export const AROUND: number[][] = (() => {
  const out: number[][] = [];
  for (let i = 0; i < SLOTS; i++) {
    const col = i % 5;
    const row = Math.floor(i / 5);
    const list: number[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const r = row + dr;
        const c = col + dc;
        if (r >= 0 && r < 3 && c >= 0 && c < 5) list.push(r * 5 + c);
      }
    }
    out.push(list);
  }
  return out;
})();

/** 重建邻接缓存：光耀攻速、地狱即死、齿轮相连数量 */
function rebuildCache(b: Battle, s: SideState): void {
  s.cacheVersion = s.boardVersion;
  s.deadly = 0;
  for (let i = 0; i < SLOTS; i++) {
    s.light[i] = 0;
    s.hell[i] = 0;
    s.gear[i] = 0;
    s.crit[i] = 0;
  }
  for (let i = 0; i < SLOTS; i++) {
    const d = s.board[i];
    if (!d) continue;
    if (d.type === 'light') {
      const v = b.statOf(s.index, 'light', 'lightBuff') * d.pips;
      for (const n of NEIGHBORS[i]) s.light[n] += v;
    } else if (d.type === 'hell') {
      const v = b.statOf(s.index, 'hell', 'hellChance') * d.pips;
      // 致命地带：不再给相邻骰子即死，改为在路径中段取各枚地狱的最大值
      if (b.traitOn(s.index, 'hell')) s.deadly = Math.max(s.deadly, v);
      else for (const n of NEIGHBORS[i]) s.hell[n] += v;
    } else if (d.type === 'critical') {
      const v = b.statOf(s.index, 'critical', 'critRate') * d.pips;
      for (const n of NEIGHBORS[i]) s.crit[n] += v;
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
  // 重击与弹珠：出手间隔固定，点数与光耀都不缩短（重击的光耀改为加伤害，见 performAttack）
  if (d.type === 'smite' || d.type === 'pinball') return interval;
  if (d.type === 'wind') interval /= 1 + b.statOf(s.index, 'wind', 'speedUp');
  // 台风：每阶级攻速 +3%（相加）；一阶段与二阶段的出手间隔是基本状态的 1/6
  if (d.type === 'typhoon') {
    interval /= 1 + b.statOf(s.index, 'typhoon', 'typhoonUp');
    if (d.phase > 0) interval /= TYPHOON_PHASE_DIV;
  }
  // 狂怒：每层提高攻速
  if (d.type === 'rage' && d.rage > 0) interval /= 1 + (b.statOf(s.index, 'rage', 'rageSpd') / 100) * d.rage;
  if (d.type === 'mightywind' && d.gust > 0) interval = MIN_ATTACK_INTERVAL;
  // 耗尽：被对手的耗尽命中时出手间隔拉长
  if (d.exhaust > 0 && d.exhaustSlow > 0) interval /= Math.max(0.05, 1 - d.exhaustSlow);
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

function pickTarget(b: Battle, s: SideState, slot: number, d: Die): Enemy | null {
  const def = DICE[d.type];
  if (def.target === 'none') return null;
  const list = b.enemiesOn(s.index);
  if (!list.length) return null;
  // 剑刃：只打近战范围内最前方的敌人，范围外没有目标时不出手
  if (d.type === 'sword') {
    const range = b.statOf(s.index, 'sword', 'range');
    const near = list.filter((e) => slotPathDistance(slot, e.dist) <= range);
    return near.length ? front(near) : null;
  }
  if (def.target === 'random') return b.rng.pick(list);
  if (def.target === 'strong') {
    let best: Enemy | null = null;
    for (const e of list) if (!best || e.hp > best.hp) best = e;
    return best;
  }
  if (def.target === 'weak') {
    let best: Enemy | null = null;
    for (const e of list) if (!best || e.hp < best.hp) best = e;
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

/** 这一击是否暴击：基础暴击率 + 相邻暴击骰 + 泡泡层数；台风二阶段必定暴击 */
function critRoll(b: Battle, s: SideState, slot: number, d: Die): boolean {
  if (d.type === 'typhoon' && d.phase === 2) return true;
  let chance = b.critChance() + s.crit[slot];
  if (d.bubbles > 0) chance += d.bubbles * b.statOf(s.index, 'bubble', 'bubbleCrit');
  return b.rng.chance(chance);
}

/** 一次普通攻击命中：被篡改的骰子改为治疗，否则按暴击结算（暴击率含相邻暴击骰、泡泡的加成） */
/** homeRun：这一击来自重击，击杀时怪物被击飞 */
function hit(b: Battle, s: SideState, slot: number, d: Die, target: Enemy, amount: number, homeRun = false): void {
  if (target.dead) return;
  if (d.hacked) {
    b.heal(target, amount, s.index);
    return;
  }
  const crit = critRoll(b, s, slot, d);
  b.damage(target, crit ? amount * (1 + s.critDmg / 100) : amount, s.index, crit, homeRun);
}

function performAttack(b: Battle, s: SideState, slot: number, d: Die): boolean {
  const target = pickTarget(b, s, slot, d);
  if (!target) return false;
  const side = s.index;
  b.emit({ t: 'attack', side, slot, target: target.id, kind: d.type });
  const base = (): number => b.statOf(side, d.type, 'dmg');

  switch (d.type) {
    case 'fire': {
      const splash = b.statOf(side, 'fire', 'splash');
      hit(b, s, slot, d, target, base() + splash);
      for (const e of b.enemiesOn(side)) {
        if (e !== target && pathDistance(e.dist, target.dist) <= SPLASH_RADIUS) hit(b, s, slot, d, e, splash);
      }
      break;
    }
    case 'electric': {
      hit(b, s, slot, d, target, base());
      const chain = b.statOf(side, 'electric', 'chain');
      const order = b.enemiesOn(side).sort((a, c) => c.dist - a.dist);
      const idx = order.indexOf(target);
      hit(b, s, slot, d, target, chain);
      if (idx >= 0 && idx + 1 < order.length) hit(b, s, slot, d, order[idx + 1], chain * 0.7);
      if (idx >= 0 && idx + 2 < order.length) hit(b, s, slot, d, order[idx + 2], chain * 0.3);
      break;
    }
    case 'poison': {
      hit(b, s, slot, d, target, base());
      const p = b.statOf(side, 'poison', 'poison');
      target.poison = Math.max(target.poison, p);
      target.poisonT = POISON_DURATION;
      target.poisonTick = 1;
      b.damage(target, p, side);
      break;
    }
    case 'ice': {
      hit(b, s, slot, d, target, base());
      if (!target.dead) {
        target.frost = Math.min(MAX_FROST_STACKS, target.frost + 1);
        target.frostVal = Math.max(target.frostVal, b.statOf(side, 'ice', 'slow'));
        target.frostT = FROST_DURATION;
      }
      break;
    }
    case 'iron': {
      const bossish = target.kind === 'boss' || target.kind === 'big';
      hit(b, s, slot, d, target, base() * (bossish ? 2 : 1));
      break;
    }
    case 'gamble': {
      const dmg = base() + b.rng.range(1, s.critDmg);
      if (d.hacked) b.heal(target, dmg, side);
      else b.damage(target, dmg, side, false);
      break;
    }
    case 'lock': {
      hit(b, s, slot, d, target, base());
      if (!target.dead && !target.lockImmune && b.rng.chance(b.statOf(side, 'lock', 'lockChance'))) {
        target.locked = b.statOf(side, 'lock', 'lockDur');
        target.lockImmune = true;
      }
      break;
    }
    case 'crack': {
      hit(b, s, slot, d, target, base());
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
      hit(b, s, slot, d, target, base());
      if (!target.dead && target.absorb <= 0) {
        target.absorb = b.statOf(side, 'absorb', 'absorbSp') * d.pips;
        target.absorbCd = b.statOf(side, 'absorb', 'absorbCd');
        target.absorbT = target.absorbCd;
      }
      break;
    }
    case 'gear': {
      hit(b, s, slot, d, target, base() * (1 + b.statOf(side, 'gear', 'gearRate') * Math.max(0, s.gear[slot] - 1)));
      break;
    }
    case 'energy': {
      hit(b, s, slot, d, target, base());
      const extra = s.sp * b.statOf(side, 'energy', 'spBonus') * d.pips;
      if (extra >= 1) hit(b, s, slot, d, target, extra);
      break;
    }
    case 'arrow': {
      hit(b, s, slot, d, target, base());
      d.shots += 1;
      if (d.shots >= ARROW_EVERY) {
        d.shots = 0;
        const mult = b.statOf(side, 'arrow', 'arrowDmg');
        for (let k = 0; k < d.pips; k++) {
          const list = b.enemiesOn(side);
          if (!list.length) break;
          hit(b, s, slot, d, b.rng.pick(list), base() * mult);
        }
      }
      break;
    }
    case 'slingshot': {
      const low = target.hp * 2 < target.maxHp;
      const bonus = low ? 1 + b.statOf(side, 'slingshot', 'lowHpBonus') * d.pips : 1;
      hit(b, s, slot, d, target, base() * bonus);
      break;
    }
    case 'smite': {
      // 重击：间隔固定，原本会提高攻速的点数与光耀都改为等比例提高这一击的伤害
      hit(b, s, slot, d, target, base() * d.pips * (1 + s.light[slot]), true);
      break;
    }
    case 'death': {
      hit(b, s, slot, d, target, base());
      const bossish = target.kind === 'boss' || target.kind === 'big';
      if (!target.dead && !d.hacked && !bossish && b.rng.chance(b.statOf(side, 'death', 'instaChance'))) {
        b.kill(target, side, true);
      }
      break;
    }
    case 'modifiedelectric': {
      hit(b, s, slot, d, target, base());
      const elec = b.statOf(side, 'modifiedelectric', 'elec');
      hit(b, s, slot, d, target, elec);
      const order = b.enemiesOn(side).sort((a, c) => c.dist - a.dist);
      const idx = order.indexOf(target);
      let v = elec;
      let prev = target.id;
      for (let k = 1; k <= d.pips && idx >= 0 && idx + k < order.length; k++) {
        v = v * TUNING.modElecArcMul + elec * TUNING.modElecArcAdd;
        const next = order[idx + k];
        b.emit({ t: 'arc', side, from: prev, to: next.id });
        prev = next.id;
        hit(b, s, slot, d, next, v);
      }
      break;
    }
    case 'snowball': {
      hit(b, s, slot, d, target, base());
      if (!target.dead) {
        target.snow = Math.min(MAX_SNOW_STACKS, target.snow + 1);
        target.snowVal = Math.max(target.snowVal, b.statOf(side, 'snowball', 'snowSlow'));
        if (target.snow >= MAX_SNOW_STACKS) b.snowExplode(side, target);
      }
      break;
    }
    case 'wave': {
      // 波浪：伤害与溅射范围随增幅次数提高
      const amount = base() + d.amp * b.statOf(side, 'wave', 'waveAmp');
      hit(b, s, slot, d, target, amount);
      const radius = Math.min(WAVE_SPLASH_MAX, d.amp * WAVE_SPLASH_STEP);
      if (radius > 0) {
        for (const e of b.enemiesOn(side)) {
          if (e !== target && pathDistance(e.dist, target.dist) <= radius) hit(b, s, slot, d, e, amount * WAVE_SPLASH_RATIO);
        }
      }
      break;
    }
    case 'clone': {
      hit(b, s, slot, d, target, base());
      // 克隆：出手满次数后向周围 8 格的空格复制一枚 1 点克隆；没有空格时计数停在阈值
      if (d.clones < CLONE_PER_PIP * d.pips) {
        d.shots += 1;
        if (d.shots >= Math.max(1, b.statOf(side, 'clone', 'cloneAt'))) {
          const empty = AROUND[slot].filter((n) => !s.board[n]);
          if (empty.length && b.cloneDie(side, b.rng.pick(empty), slot)) {
            d.clones += 1;
            d.shots = 0;
          }
        }
      }
      break;
    }
    case 'pinball': {
      // 弹珠：没有普通攻击，一颗弹珠在敌人之间弹射，每弹一次伤害提高
      const maxHits = PINBALL_PER_PIP * d.pips;
      const grow = b.statOf(side, 'pinball', 'pinBounce');
      let v = base();
      let cur = target;
      let prev = -1;
      for (let k = 0; k < maxHits; k++) {
        if (k > 0) {
          const rest = b.enemiesOn(side).filter((e) => e !== cur);
          if (!rest.length) break;
          cur = b.rng.pick(rest);
          v *= 1 + grow;
        }
        b.emit({ t: 'pin', side, slot, from: prev, to: cur.id, k });
        prev = cur.id;
        const crit = critRoll(b, s, slot, d);
        const amount = crit ? v * (1 + s.critDmg / 100) : v;
        if (d.hacked) {
          b.heal(cur, Math.min(amount, cur.maxHp - cur.hp), side);
          continue;
        }
        // 5% 保底：单次命中最多打到最大生命的 5%
        const room = cur.hp - PINBALL_FLOOR * cur.maxHp;
        if (room > 0) b.damage(cur, Math.min(amount, room), side, crit);
      }
      break;
    }
    case 'teleport': {
      hit(b, s, slot, d, target, base());
      if (!target.dead && !d.hacked && b.rng.chance(b.statOf(side, 'teleport', 'teleportChance'))) b.teleport(side, slot, target);
      break;
    }
    case 'speedgun': {
      // 速射枪：目标当前速度相对基础速度每变化 1%，伤害 +speedBonus × 点数
      const change = target.speed > 0 ? Math.abs(b.enemySpeed(target) / target.speed - 1) * 100 : 0;
      hit(b, s, slot, d, target, base() * (1 + b.statOf(side, 'speedgun', 'speedBonus') * change * d.pips));
      break;
    }
    case 'berserker': {
      // 狂战士：场上每只怪物 +50% 伤害（最多 +500%）；爆发期间每次出手额外溅射
      let monsters = 0;
      for (const e of b.enemies) if (!e.dead) monsters++;
      const bonus = Math.min(BERSERKER_MAX_BONUS, BERSERKER_PER_MONSTER * monsters);
      hit(b, s, slot, d, target, base() * (1 + bonus));
      if (d.berserk > 0) {
        const splash = base() * b.statOf(side, 'berserker', 'berserkSplash');
        for (const e of b.enemiesOn(side)) {
          if (e !== target && pathDistance(e.dist, target.dist) <= SPLASH_RADIUS) hit(b, s, slot, d, e, splash);
        }
      }
      break;
    }
    case 'solitude': {
      // 孤独：伤害按点数提高；暴击伤害只作用于基础攻击值
      const up = base() * b.statOf(side, 'solitude', 'solitudeUp') * d.pips;
      if (d.hacked) {
        b.heal(target, base() + up, side);
        break;
      }
      const crit = critRoll(b, s, slot, d);
      b.damage(target, crit ? base() * (1 + s.critDmg / 100) + up : base() + up, side, crit);
      break;
    }
    case 'barrier': {
      hit(b, s, slot, d, target, base());
      break;
    }
    case 'bounty': {
      hit(b, s, slot, d, target, base());
      // 每次出手赏金值翻倍，上限为初始值的 BOUNTY_MAX_MULT 倍
      const cap = b.statOf(side, 'bounty', 'bountySp') * BOUNTY_MAX_MULT;
      d.bounty = Math.min(cap, Math.max(1, d.bounty) * 2);
      break;
    }
    case 'combo': {
      // 连击：伤害 = 基础伤害 + 连击数 × 每层连击伤害（连击数由本方所有连击骰共享）
      hit(b, s, slot, d, target, base() + s.combo * b.statOf(side, 'combo', 'comboDmg'));
      break;
    }
    case 'rage': {
      // 狂怒：伤害随层数提高；暴击时叠一层（至少间隔 rageCd，上限 10 × 点数），自己击杀怪物时清零
      const amount = base() * (1 + (b.statOf(side, 'rage', 'rageDmg') / 100) * d.rage);
      if (d.hacked) {
        b.heal(target, amount, side);
        break;
      }
      const crit = critRoll(b, s, slot, d);
      b.damage(target, crit ? amount * (1 + s.critDmg / 100) : amount, side, crit);
      if (crit && d.rageCd <= 0) {
        if (d.rage < RAGE_MAX_PER_PIP * d.pips) {
          d.rage += 1;
          b.emit({ t: 'rage', side, slot, level: d.rage });
        }
        d.rageCd = b.statOf(side, 'rage', 'rageCd');
      }
      if (target.dead && d.rage > 0) {
        d.rage = 0;
        b.emit({ t: 'rage', side, slot, level: 0 });
      }
      break;
    }
    case 'flame': {
      // 烈焰：伤害随余烬衰减并带溅射；每次出手后余烬 −decay，降到 0 时熄灭
      const amount = base() * d.ember;
      hit(b, s, slot, d, target, amount);
      const splash = amount * b.statOf(side, 'flame', 'splashRate');
      for (const e of b.enemiesOn(side)) {
        if (e !== target && pathDistance(e.dist, target.dist) <= SPLASH_RADIUS) hit(b, s, slot, d, e, splash);
      }
      d.ember = Math.max(0, Math.round((d.ember - b.statOf(side, 'flame', 'decay')) * 1e6) / 1e6);
      if (d.ember <= 0) b.emit({ t: 'extinguish', side, slot });
      break;
    }
    case 'laser': {
      hit(b, s, slot, d, target, base());
      d.shots += 1;
      if (d.shots >= LASER_EVERY) {
        d.shots = 0;
        const dur = b.statOf(side, 'laser', 'laserDur');
        b.lasers.push({ id: b.nextId++, side, slot, from: target.dist, t: 0, dur, dmg: b.statOf(side, 'laser', 'laserDmg'), hit: [] });
        b.emit({ t: 'laser', side, slot, from: target.dist, dur });
      }
      break;
    }
    default:
      hit(b, s, slot, d, target, base());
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
        // 早霜：暴风雪的减速效果减半
        const val = b.statOf(side, 'blizzard', 'blizSlow') * d.pips * (b.traitOn(side, 'blizzard') ? 0.5 : 1);
        // 易伤不随早霜减半：特性原文只写「减速效果减半」
        const vuln = b.statOf(side, 'blizzard', 'blizVuln') * d.pips;
        for (const e of b.enemiesOn(side)) {
          e.bliz = Math.min(MAX_FROST_STACKS, e.bliz + 1);
          e.blizVal = Math.max(e.blizVal, val);
          e.blizVuln = Math.max(e.blizVuln, vuln);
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
        b.emit({ t: 'transform', side, slot, die: d.type, pips: d.pips, why: 'gust', delta: 0 });
      }
      break;
    }
    case 'summoner': {
      if (!b.traitOn(side, 'summoner')) break;
      d.cycle -= dt;
      if (d.cycle <= 0) {
        d.cycle += RITUAL_INTERVAL;
        b.ritual(side, slot);
      }
      break;
    }
    case 'growth': {
      // 安全第一：成长最多长到 3 点
      if (d.pips >= (b.traitOn(side, 'growth') ? SAFETY_MAX_PIPS : MAX_PIPS)) break;
      d.grow -= dt;
      if (d.grow <= 0) {
        b.collectBounty(side, slot);
        d.pips += 1;
        b.transformDie(side, slot, b.rng.pick(s.deck), 'growth');
      }
      break;
    }
    case 'randomgrowth': {
      // 变形时间随点数缩短（randomdice.gg）
      d.grow -= dt * d.pips;
      if (d.grow <= 0) {
        const next = 1 + b.rng.int(MAX_PIPS);
        if (next !== d.pips) b.collectBounty(side, slot);
        d.pips = next;
        b.transformDie(side, slot, b.rng.pick(s.deck), 'randomgrowth');
      }
      break;
    }
    case 'crackedgrowth': {
      // 成功到 7 点后停止
      if (d.pips >= MAX_PIPS) break;
      d.grow -= dt;
      if (d.grow <= 0) {
        d.grow = b.cgTime(side);
        if (b.rng.chance(b.statOf(side, 'crackedgrowth', 'growChance'))) {
          b.collectBounty(side, slot);
          d.pips += 1;
          b.transformDie(side, slot, b.rng.pick(s.deck), 'crackedgrowth', 1);
        } else if (d.pips <= 1) {
          // 1 点失败：点数归零，骰子被摧毁
          b.removeDie(side, slot, 'crackedgrowth');
        } else {
          b.collectBounty(side, slot);
          d.pips -= 1;
          b.transformDie(side, slot, b.rng.pick(s.deck), 'crackedgrowth', -1);
        }
      }
      break;
    }
    case 'wave': {
      // 波浪：每 15 秒增幅一次
      d.ampT -= dt;
      if (d.ampT <= 0) {
        d.ampT += b.statOf(side, 'wave', 'waveTime');
        d.amp += 1;
        b.emit({ t: 'amp', side, slot, level: d.amp });
      }
      break;
    }
    case 'rock': {
      // 滚石：每 15 秒（固定）从路径终点滚出一颗滚石
      d.cycle -= dt;
      if (d.cycle <= 0) {
        d.cycle += b.statOf(side, 'rock', 'rockCd');
        b.rollBoulder(side, slot);
      }
      break;
    }
    case 'shield': {
      // 护盾：冷却结束后在己方最前面的怪物前方立起护盾；路径上没有怪物时稍后重试
      d.cycle -= dt;
      if (d.cycle <= 0) {
        if (b.installShield(side, d)) d.cycle += b.statOf(side, 'shield', 'shieldCd');
        else d.cycle = SHIELD_RETRY;
      }
      break;
    }
    case 'sand': {
      // 沙沼：每 1 秒 ÷ 点数铺一块流沙；沙云特性下改为在对手路径上、最前面的怪物附近放一朵小沙云
      d.cycle -= dt;
      if (d.cycle <= 0) {
        d.cycle += 1 / d.pips;
        if (b.traitOn(side, 'sand')) b.placeSandCloud(side, b.other(side), SAND_CLOUD_RADIUS_SMALL);
        else b.placeSand(side);
      }
      break;
    }
    case 'typhoon': {
      // 台风：基本 6 秒 → 一阶段 → 二阶段 → 回到基本；蝴蝶效应下不自动进入二阶段
      d.phaseT -= dt;
      if (d.phaseT <= 0) {
        if (d.phase === 0) {
          d.phase = 1;
          d.phaseT = b.statOf(side, 'typhoon', 'phase1');
        } else if (d.phase === 1 && !b.traitOn(side, 'typhoon')) {
          d.phase = 2;
          d.phaseT = b.statOf(side, 'typhoon', 'phase2');
        } else {
          d.phase = 0;
          d.phaseT = TYPHOON_BASIC;
        }
        b.emit({ t: 'typhoon', side, slot, phase: d.phase });
      }
      break;
    }
    default:
      break;
  }
}

/** 原子：与点数相同数量的原子绕骰子旋转，碰到怪物时按其当前生命造成伤害；同一枚原子对同一只怪物每圈最多命中一次 */
function tickAtoms(b: Battle, s: SideState, slot: number, d: Die, dt: number): void {
  const side = s.index;
  const trait = b.traitOn(side, 'atomic');
  const period = Math.max(1, b.statOf(side, 'atomic', 'orbit') / (trait ? BIG_ATOM_SPEED : 1));
  const radius = ATOM_RADIUS * (trait ? BIG_ATOM_RADIUS : 1);
  d.atomT += dt / period;
  const list = b.enemiesOn(side);
  if (!list.length) return;
  const home = slotPos(slot);
  // 只有离骰子足够近的怪物才可能被原子碰到
  const near: Enemy[] = [];
  for (const e of list) {
    const p = pathPoint(e.dist);
    if (Math.hypot(p.x - home.x, p.z - home.z) <= radius + ATOM_HIT_RADIUS) near.push(e);
  }
  if (!near.length) return;
  const pct = b.statOf(side, 'atomic', 'atomDmg') / 100;
  const turn = Math.PI * 2;
  for (let k = 0; k < d.pips; k++) {
    const a = turn * (d.atomT + k / d.pips);
    const ax = home.x + Math.cos(a) * radius;
    const az = home.z + Math.sin(a) * radius;
    for (const e of near) {
      if (e.dead) continue;
      const p = pathPoint(e.dist);
      if (Math.hypot(p.x - ax, p.z - az) > ATOM_HIT_RADIUS) continue;
      const key = k * 1000000 + e.id;
      const last = d.atomHits.get(key);
      if (last !== undefined && d.atomT - last < 1) continue;
      d.atomHits.set(key, d.atomT);
      b.emit({ t: 'atomHit', side, slot, k, target: e.id });
      b.damage(e, e.hp * pct, side);
    }
  }
  if (d.atomHits.size > 96) {
    for (const [key, v] of d.atomHits) if (d.atomT - v > 1) d.atomHits.delete(key);
  }
}

export function updateBoard(b: Battle, s: SideState, dt: number): void {
  if (s.cacheVersion !== s.boardVersion) rebuildCache(b, s);
  for (let i = 0; i < SLOTS; i++) {
    const d = s.board[i];
    if (!d) continue;
    // 形状记忆：复制体到时变回小丑，随后 3 秒内不能再复制
    if (d.copyT > 0) {
      d.copyT -= dt;
      if (d.copyT <= 0) {
        d.copyT = 0;
        b.transformDie(s.index, i, 'joker', 'shape');
        d.copyLock = SHAPE_MEMORY_LOCK;
      }
    }
    if (d.copyLock > 0) d.copyLock = Math.max(0, d.copyLock - dt);
    if (d.rageCd > 0) d.rageCd = Math.max(0, d.rageCd - dt);
    if (d.exhaust > 0) {
      d.exhaust -= dt;
      if (d.exhaust <= 0) {
        d.exhaust = 0;
        d.exhaustSlow = 0;
      }
    }
    if (d.type === 'berserker') {
      if (d.berserk > 0) {
        // 爆发计时在不出手时暂停：被沉默或己方路径上没有敌人
        if (d.silence <= 0 && b.enemiesOn(s.index).length > 0) d.berserk -= dt;
        if (d.berserk <= 0) {
          d.berserk = 0;
          d.berserkCd = BERSERKER_COOLDOWN;
        }
      } else if (d.berserkCd > 0) {
        d.berserkCd = Math.max(0, d.berserkCd - dt);
      } else {
        let monsters = 0;
        for (const e of b.enemies) if (!e.dead) monsters++;
        if (monsters >= BERSERKER_MIN_MONSTERS) {
          d.berserk = b.statOf(s.index, 'berserker', 'berserkDur');
          b.emit({ t: 'berserk', side: s.index, slot: i, dur: d.berserk });
        }
      }
    }
    if (d.silence > 0) {
      // 倒计时归零后钳到 0：骰子恢复行动，也才能再次被噤声
      d.silence = Math.max(0, d.silence - dt);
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
    // 时间：对手的时间骰让这枚骰子行动变慢；时间偷取让同点数的时间骰行动变快
    const rate = Math.max(0.05, 1 - b.timeDown(s.index, d.pips)) * (1 + (d.type === 'time' ? b.timeStolen(s.index, d.pips) : 0));
    tickPeriodic(b, s, i, d, dt * rate);
    const cur = s.board[i];
    if (!cur || cur.id !== d.id) continue;
    // 原子：绕骰子旋转并命中路径上的怪物
    if (d.type === 'atomic') tickAtoms(b, s, i, d, dt * rate);
    // 召唤仪式 / 目标锁定：召唤师与刺客不再造成基础伤害
    if (DICE[d.type].target === 'none') continue;
    // 孤独：只有点数最高的一枚出手
    if (d.type === 'solitude' && !b.solitudeActive(s.index, i)) continue;
    if ((d.type === 'summoner' || d.type === 'assassin') && b.traitOn(s.index, d.type)) continue;
    // 烈焰：熄灭后不再出手
    if (d.type === 'flame' && d.ember <= 0) continue;
    d.cd -= dt * rate;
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
