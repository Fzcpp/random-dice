// 骰子阶级：升级成本与暴击伤害贡献。来源：Fandom Dice Class Upgrade / Dice Upgrade。
import { Rarity } from './types';

export const MAX_CLASS = 15;

export interface ClassCost {
  /** 需要的碎片（原作的“卡牌”） */
  cards: number;
  /** 需要的金币 */
  gold: number;
  /** 本次升级带来的暴击伤害贡献（百分比） */
  crit: number;
}

const cost = (cards: number, gold: number, crit: number): ClassCost => ({ cards, gold, crit });

/** costs[i] 表示从 (from + i) 阶升到 (from + i + 1) 阶 */
export const CLASS_COSTS: Record<Rarity, { from: number; costs: ClassCost[] }> = {
  common: {
    from: 1,
    costs: [
      cost(2, 5, 1), cost(4, 20, 2), cost(10, 50, 2), cost(20, 150, 3), cost(50, 400, 3), cost(100, 1000, 3),
      cost(200, 2000, 4), cost(400, 4000, 4), cost(800, 8000, 4), cost(2000, 20000, 4), cost(5000, 50000, 5),
      cost(10000, 100000, 5), cost(20000, 200000, 5), cost(40000, 400000, 5),
    ],
  },
  rare: {
    from: 3,
    costs: [
      cost(2, 50, 2), cost(4, 150, 2), cost(10, 400, 3), cost(20, 1000, 3), cost(50, 2000, 3), cost(100, 4000, 4),
      cost(200, 8000, 4), cost(500, 20000, 4), cost(1000, 50000, 4), cost(2000, 100000, 5), cost(4000, 200000, 5),
      cost(10000, 400000, 5),
    ],
  },
  unique: {
    from: 5,
    costs: [
      cost(2, 400, 3), cost(4, 1000, 3), cost(10, 2000, 3), cost(20, 4000, 4), cost(50, 8000, 4),
      cost(100, 20000, 4), cost(300, 50000, 4), cost(600, 100000, 5), cost(1000, 200000, 5), cost(2000, 400000, 5),
    ],
  },
  legendary: {
    from: 7,
    costs: [
      cost(2, 4000, 4), cost(4, 8000, 4), cost(10, 16000, 4), cost(20, 50000, 4), cost(50, 200000, 5),
      cost(100, 400000, 5), cost(150, 600000, 5), cost(200, 800000, 5),
    ],
  },
};

/** 解锁骰子需要的碎片（本作取值；普通骰子初始拥有） */
export const UNLOCK_COST: Record<Rarity, number> = { common: 0, rare: 20, unique: 40, legendary: 80 };

/** 从起始阶级升到 cls 累计贡献的暴击伤害（百分比） */
export function critContribution(rarity: Rarity, cls: number): number {
  const table = CLASS_COSTS[rarity];
  let sum = 0;
  for (let i = 0; i < table.costs.length && table.from + i < cls; i++) sum += table.costs[i].crit;
  return sum;
}

/** 下一阶的升级成本；已满阶返回 null */
export function nextClassCost(rarity: Rarity, cls: number): ClassCost | null {
  const table = CLASS_COSTS[rarity];
  const idx = cls - table.from;
  if (idx < 0 || idx >= table.costs.length) return null;
  return table.costs[idx];
}
