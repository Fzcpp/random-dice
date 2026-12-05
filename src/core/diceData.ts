// 25 枚骰子的数值与文案。数值来源见 DESIGN.md 附录 A：
// 基础伤害 / 每阶级 / 每强化 / 攻速取 wiki.gg 当前版本；特殊量取 Fandom Dice Mechanics。
import { DiceDef, DiceId, Rarity, StatLine } from './types';

export const START_CLASS: Record<Rarity, number> = { common: 1, rare: 3, unique: 5, legendary: 7 };

export const RARITY_NAME: Record<Rarity, string> = {
  common: '普通',
  rare: '稀有',
  unique: '独特',
  legendary: '传说',
};

export const RARITY_COLOR: Record<Rarity, string> = {
  common: '#c9d1e3',
  rare: '#5aa9ff',
  unique: '#b18cff',
  legendary: '#ffb648',
};

export const ROLE_NAME: Record<string, string> = {
  damage: '输出',
  control: '控制',
  economy: '经济',
  support: '辅助',
  special: '特殊',
};

function make(
  id: DiceId,
  name: string,
  rarity: Rarity,
  target: DiceDef['target'],
  role: DiceDef['role'],
  color: string,
  desc: string,
  stats: Record<string, StatLine>,
): DiceDef {
  return { id, name, rarity, target, role, desc, color, startClass: START_CLASS[rarity], stats };
}

const s = (base: number, perClass = 0, perPower = 0): StatLine => ({ base, perClass, perPower });

export const DICE: Record<DiceId, DiceDef> = {
  // —— 普通 ——
  fire: make('fire', '火焰', 'common', 'front', 'damage', '#ff6b3d',
    '攻击最前方的敌人，并对其周围 1.2 格内的所有敌人造成溅射伤害。',
    { dmg: s(18, 3, 10), interval: s(0.8, -0.01), splash: s(16, 3, 20) }),
  electric: make('electric', '电力', 'common', 'front', 'damage', '#62d8ff',
    '攻击最前方的敌人，电流继续弹射其后两个敌人（100% / 70% / 30%）。',
    { dmg: s(28, 3, 10), interval: s(0.7, -0.02), chain: s(26, 3, 20) }),
  wind: make('wind', '疾风', 'common', 'front', 'damage', '#6ef0c8',
    '出手最快的骰子，并随强化提高自身攻速。',
    { dmg: s(30, 3, 30), interval: s(0.45), speedUp: s(0.15, 0.02, 0.1) }),
  poison: make('poison', '毒液', 'common', 'front', 'damage', '#8ee34b',
    '优先攻击未中毒的敌人；中毒每秒造成伤害，命中时立刻结算一次。',
    { dmg: s(18, 2, 10), interval: s(1.3), poison: s(42, 5, 25) }),
  ice: make('ice', '寒冰', 'common', 'front', 'control', '#9ccfff',
    '每次命中叠一层冰霜（最多 3 层），降低敌人移速，总减速上限 50%。',
    { dmg: s(36, 3, 40), interval: s(1.5, -0.02), slow: s(0.06, 0.005, 0.02) }),
  iron: make('iron', '铁壁', 'common', 'strong', 'damage', '#9aa4b2',
    '始终攻击生命最高的敌人，对 Boss 与大型怪伤害翻倍。',
    { dmg: s(80, 10, 60), interval: s(1.0) }),
  broken: make('broken', '破碎', 'common', 'random', 'damage', '#c9a27a',
    '伤害可观，但目标完全随机。',
    { dmg: s(66, 10, 60), interval: s(0.9) }),
  gamble: make('gamble', '赌博', 'common', 'front', 'damage', '#ffcf5a',
    '在基础伤害上附加 1 到“暴击伤害%”之间的随机伤害；不会暴击。',
    { dmg: s(7, 10, 100), interval: s(1.0, -0.01) }),
  lock: make('lock', '锁', 'common', 'front', 'control', '#b8b0ff',
    '命中时有概率定身敌人；每个敌人只能被定身一次，对 Boss 有效。',
    { dmg: s(36, 5, 30), interval: s(0.8, -0.01), lockChance: s(0.05, 0.01, 0.02), lockDur: s(3, 0.2, 0.5) }),

  // —— 稀有 ——
  mine: make('mine', '矿工', 'rare', 'none', 'economy', '#e0b35a',
    '不攻击。每 10 秒产出 SP，点数越高产得越多。',
    { mineSp: s(20, 0, 20), mineCd: s(10, -0.5) }),
  light: make('light', '光耀', 'rare', 'none', 'support', '#fff2a8',
    '不攻击。使上下左右相邻的骰子攻速提高，点数越高加成越大。',
    { lightBuff: s(0.06, 0.003, 0.01) }),
  thorn: make('thorn', '荆棘', 'rare', 'none', 'damage', '#6fbf73',
    '不直接攻击。周期性在路径上布置陷阱，经过的敌人受到伤害。',
    { trapDmg: s(90, 10, 100), interval: s(5, -0.02), trapDur: s(2, 0, 0.75) }),
  sacrifice: make('sacrifice', '牺牲', 'rare', 'front', 'economy', '#ff7d9c',
    '被合成或被敌方效果降点时，每点返还 160 SP。',
    { dmg: s(10, 10, 10), interval: s(1.0), sacSp: s(160) }),
  crack: make('crack', '裂纹', 'rare', 'front', 'support', '#d6a3ff',
    '优先攻击未满层的敌人；裂痕使敌人受到的伤害提高，最多 3 层。',
    { dmg: s(20, 4, 20), interval: s(1.5), crack: s(0.012, 0.002, 0.03) }),

  // —— 独特 ——
  mimic: make('mimic', '模仿', 'unique', 'front', 'special', '#c0c8ff',
    '可以与任意同点数骰子合成，结果为随机卡组骰并触发对方效果。',
    { dmg: s(30, 5, 10), interval: s(1.5) }),
  infect: make('infect', '感染', 'unique', 'front', 'special', '#7be0a0',
    '标记敌人。被感染者死亡时留下毒雾，对范围内敌人造成伤害。',
    { interval: s(5, -0.02), gas: s(100, 5, 100), gasDur: s(3) }),
  absorb: make('absorb', '吸收', 'unique', 'front', 'economy', '#c77dff',
    '标记敌人并周期性吸取 SP；击杀被标记的敌人有额外 SP。',
    { dmg: s(10, 2, 10), interval: s(1.3), absorbSp: s(1, 0, 3), absorbCd: s(5, -0.1) }),
  mightywind: make('mightywind', '强风', 'unique', 'front', 'damage', '#9ff5e1',
    '每 7 秒进入阵风状态，出手间隔降到 0.1 秒。',
    { dmg: s(20, 3, 30), interval: s(0.6), gustDur: s(3, 0.3, 0.3), gustCd: s(7) }),
  gear: make('gear', '齿轮', 'unique', 'front', 'damage', '#d9a05b',
    '与相邻的齿轮相连，每多一枚相连齿轮伤害提高。',
    { dmg: s(150, 10, 50), interval: s(1.0), gearRate: s(0.03, 0.004, 0.05) }),

  // —— 传说 ——
  growth: make('growth', '成长', 'legendary', 'front', 'special', '#7ddc6a',
    '每 15 秒点数 +1 并变成卡组中的随机骰子；7 点后停止。',
    { dmg: s(10, 5, 10), interval: s(2.0), growDur: s(15, -1) }),
  joker: make('joker', '小丑', 'legendary', 'front', 'special', '#ff5d8f',
    '可以与任意同点数骰子合成，变成对方的类型。',
    { dmg: s(40, 5, 10), interval: s(1.5) }),
  summoner: make('summoner', '召唤师', 'legendary', 'front', 'economy', '#7aa8ff',
    '合成时额外召唤一枚随机骰子。',
    { dmg: s(10, 10, 10), interval: s(1.5) }),
  assassin: make('assassin', '刺客', 'legendary', 'front', 'special', '#8f9bb3',
    '合成时使对手随机一枚骰子 -1 点；1 点骰会被摧毁。',
    { dmg: s(20, 5, 10), interval: s(1.5) }),
  blizzard: make('blizzard', '暴风雪', 'legendary', 'front', 'control', '#bfe8ff',
    '每 8 秒给全路径敌人叠一层冰霜；点数越高减速越强。',
    { dmg: s(50, 5, 20), interval: s(1.0), blizSlow: s(0.05, 0.005, 0.01), blizCd: s(8) }),
  hell: make('hell', '地狱', 'legendary', 'none', 'support', '#ff4d4d',
    '使相邻骰子获得即死概率；即死击杀 SP +50% 并向对手送出幽灵。',
    { hellChance: s(0.005, 0.002, 0.005) }),
};

/** 按稀有度排列的固定顺序，界面与图鉴都用它 */
export const DICE_ORDER: DiceId[] = [
  'fire', 'electric', 'wind', 'poison', 'ice', 'iron', 'broken', 'gamble', 'lock',
  'mine', 'light', 'thorn', 'sacrifice', 'crack',
  'mimic', 'infect', 'absorb', 'mightywind', 'gear',
  'growth', 'joker', 'summoner', 'assassin', 'blizzard', 'hell',
];

/** 数值 = 基础 + 每阶级 × (阶级 − 起始阶级) + 每强化 × (局内等级 − 1) */
export function stat(def: DiceDef, key: string, cls: number, level: number): number {
  const line = def.stats[key];
  if (!line) return 0;
  return line.base + (line.perClass ?? 0) * Math.max(0, cls - def.startClass) + (line.perPower ?? 0) * (level - 1);
}

/** 骰子单次出手的每秒伤害（用于 AI 判断主输出与界面展示） */
export function diceDps(def: DiceDef, cls: number, level: number, pips: number): number {
  const dmg = stat(def, 'dmg', cls, level);
  const interval = stat(def, 'interval', cls, level);
  if (dmg <= 0 || interval <= 0) return 0;
  return (dmg * pips) / interval;
}
