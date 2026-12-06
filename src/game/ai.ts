// AI 对手：与玩家使用同一套规则和指令，差别只在决策频率与策略旋钮（见 core/enemyData.ts 的 AiProfile）。
import { PATH_LENGTH, SLOTS } from '../core/balance';
import { DICE, diceDps } from '../core/diceData';
import type { AiProfile } from '../core/enemyData';
import type { DiceId, Side } from '../core/types';
import type { Battle, SideState } from './Battle';

/** 合成能直接触发效果的骰子，优先级高于普通合成 */
const EFFECT_SCORE: Record<string, number> = {
  growth: 5,
  joker: 5,
  summoner: 5,
  sacrifice: 5,
  mimic: 4,
  assassin: 3,
  nuclear: 5,
  bubble: 4,
  medusa: 4,
  tsunami: 4,
};

/** 形状记忆生效时：小丑 + 小丑得到永久的随机骰子（加分），小丑 + 其他只有 15 秒的复制体（扣分） */
const JOKER_TRAIT_BONUS = 6;

function effectTable(b: Battle, side: Side, profile: AiProfile): Record<string, number> {
  const table: Record<string, number> = profile.keepGrowth ? { ...EFFECT_SCORE, growth: -2 } : { ...EFFECT_SCORE };
  // 形状记忆：复制体 15 秒后变回小丑，合成只是临时复制并让小丑点数 +1，长期等于把对方的骰子换成小丑
  if (b.traitOn(side, 'joker')) table.joker = 0;
  return table;
}

/** 盘面上当前总输出最高的类型 */
function mainDamageType(b: Battle, s: SideState): DiceId {
  let best = s.deck[0];
  let bestScore = -1;
  for (const type of s.deck) {
    let score = 0;
    for (const d of s.board) {
      if (d && d.type === type) score += diceDps(DICE[type], s.classes[type], s.levels[type], d.pips);
    }
    if (score > bestScore) {
      bestScore = score;
      best = type;
    }
  }
  return best;
}

function mergePairs(b: Battle, side: Side): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < SLOTS; i++) {
    for (let j = i + 1; j < SLOTS; j++) {
      if (!b.canMerge(side, i, j)) continue;
      // 换位不提高点数，AI 不做换位
      const a = b.sides[side].board[i];
      const c = b.sides[side].board[j];
      if (a && c && (a.type === 'switch' || c.type === 'switch')) continue;
      out.push([i, j]);
    }
  }
  return out;
}

/** 按估值挑一对合成；mergeRandom 概率下改为随机挑 */
function choosePair(b: Battle, s: SideState, pairs: [number, number][], profile: AiProfile, main: DiceId): [number, number] {
  if (b.rng.chance(profile.mergeRandom ?? 1 - profile.quality)) return b.rng.pick(pairs);
  const effects = effectTable(b, s.index, profile);
  const mainBonus = profile.mainMergeBonus ?? 0;
  const jokerTrait = b.traitOn(s.index, 'joker');
  let best = pairs[0];
  let bestScore = -Infinity;
  for (const pair of pairs) {
    const a = s.board[pair[0]];
    const c = s.board[pair[1]];
    if (!a || !c) continue;
    let score = 0;
    for (const d of [a, c]) {
      score += effects[d.type] ?? 0;
      if (d.type !== main) score += 1;
      if (d.type === main) score += mainBonus;
      score -= d.pips * 0.5;
    }
    if (jokerTrait) {
      const ja = a.type === 'joker';
      const jc = c.type === 'joker';
      if (ja && jc) score += JOKER_TRAIT_BONUS;
      else if (ja || jc) score -= JOKER_TRAIT_BONUS;
    }
    if (score > bestScore) {
      bestScore = score;
      best = pair;
    }
  }
  return best;
}

/** 挑强化类型：主输出优先，其次盘面数量最多的类型；powerRandom 概率下随机挑 */
function choosePower(b: Battle, s: SideState, profile: AiProfile, main: DiceId): DiceId | null {
  // 地雷没有强化等级（强化按钮是切换模式），AI 不切换
  const affordable = s.deck.filter((t) => {
    if (t === 'landmine') return false;
    const c = b.powerCost(s.index, t);
    return c !== null && s.sp >= c;
  });
  if (!affordable.length) return null;
  if (b.rng.chance(profile.powerRandom ?? 1 - profile.quality)) return b.rng.pick(affordable);
  if (affordable.includes(main)) return main;
  let best = affordable[0];
  let count = -1;
  for (const t of affordable) {
    if (t === main) continue;
    let n = 0;
    for (const d of s.board) if (d && d.type === t) n++;
    if (n > count) {
      count = n;
      best = t;
    }
  }
  return best;
}

export function aiThink(b: Battle, side: Side, profile: AiProfile): void {
  if (b.winner !== null) return;
  const s = b.sides[side];
  const empty = b.emptySlots(side);
  const cost = b.summonCost(side);
  const danger = b.frontDist(side) > PATH_LENGTH * 0.6;
  const main = mainDamageType(b, s);
  const powerAtEmpty = profile.powerAtEmpty ?? 1;

  const power = (): boolean => {
    if (empty > powerAtEmpty || s.wave.wave < (profile.powerMinWave ?? 1)) return false;
    const type = choosePower(b, s, profile, main);
    return type !== null && b.powerUp(side, type);
  };

  // 0) 抢先强化：不等空格用完
  if (profile.powerFirst && power()) return;

  // 1) 铺盘：只要有空格和 SP 就召唤；summonSkip 概率下犹豫一次
  if (empty > 0 && s.sp >= cost) {
    const hesitate = empty <= 3 && !danger && b.rng.chance(profile.summonSkip ?? 1 - profile.quality);
    if (!hesitate) {
      b.summon(side);
      return;
    }
  }

  // 2) 合成：需要腾空格、抢着合成（mergeEager）或能触发效果
  const pairs = mergePairs(b, side);
  if (pairs.length) {
    const needSpace = empty === 0 || (empty <= 2 && s.sp < cost) || (danger && s.sp >= cost);
    const eager = profile.mergeEager === true && (s.sp >= cost || empty >= 2);
    const chosen = choosePair(b, s, pairs, profile, main);
    const first = s.board[chosen[0]];
    const second = s.board[chosen[1]];
    const effects = effectTable(b, side, profile);
    let effect = first !== null && (effects[first.type] ?? 0) > 0;
    // 形状记忆生效时，两枚小丑合成能得到永久的随机骰子，同样值得主动合成
    if (!effect && first !== null && second !== null && first.type === 'joker' && second.type === 'joker' && b.traitOn(side, 'joker')) effect = true;
    if (needSpace || eager || (effect && empty >= 3)) {
      b.merge(side, chosen[0], chosen[1]);
      return;
    }
  }

  // 3) 强化
  power();
}
