// 特性：原作里部分骰子达到指定阶级后解锁的被动改造。
// 本作实现 14 枚传说骰子的特性（v0.6 的 6 枚 + v1.4 的时间与连击 + v1.5 的核弹、沙沼、台风、泡泡 + v1.6 的护盾与原子）；数值与说明取自 wiki.gg 各骰子页的 TraitName / TraitUnlock / TraitEffect 字段，
// wiki.gg 没有写明的取值见 DESIGN.md 附录 A.5。
import type { DiceId } from './types';

/** 本作实现的特性都在 10 阶解锁 */
export const TRAIT_CLASS = 10;

export interface TraitDef {
  name: string;
  /** 解锁阶级 */
  unlockClass: number;
  /** 特性说明（中文） */
  desc: string;
}

export const TRAITS: Partial<Record<DiceId, TraitDef>> = {
  growth: {
    name: '安全第一',
    unlockClass: TRAIT_CLASS,
    desc: '成长最多长到 3 点；4 点以上的成长不会出现在盘面上，会换成卡组里的其他骰子。',
  },
  joker: {
    name: '形状记忆',
    unlockClass: TRAIT_CLASS,
    desc: '复制其他骰子 15 秒后变回小丑；变回后的 3 秒内不能再复制。',
  },
  summoner: {
    name: '召唤仪式',
    unlockClass: TRAIT_CLASS,
    desc: '每 30 秒失去 1 点，随后召唤一枚随机的 1 点骰子；召唤师不再造成基础伤害。',
  },
  assassin: {
    name: '目标锁定',
    unlockClass: TRAIT_CLASS,
    desc: '暗杀改为打到对手场地的同一格，没有骰子也会触发；刺客不再造成基础伤害。',
  },
  blizzard: {
    name: '早霜',
    unlockClass: TRAIT_CLASS,
    desc: '合成时冻结己方场地的所有怪物 1–3 秒，点数越高越久；暴风雪的减速效果减半。',
  },
  hell: {
    name: '致命地带',
    unlockClass: TRAIT_CLASS,
    desc: '不再给相邻骰子即死概率；改为在路径中段生成致命地带，地带内的怪物受伤时按概率即死，对首领与大型怪无效。',
  },
  time: {
    name: '时间偷取',
    unlockClass: TRAIT_CLASS,
    desc: '对手点数等于我方最高点数时间骰的骰子不再被减速；我方同点数的时间骰按被偷走的减速量提高攻速。',
  },
  combo: {
    name: '反转',
    unlockClass: TRAIT_CLASS,
    desc: '合成不含连击骰的骰子时连击数 +1；合成连击骰时连击数 −2（不低于 0）。',
  },
  nuclear: {
    name: '小型化',
    unlockClass: TRAIT_CLASS,
    desc: '核弹参与合成后，合成结果若是核弹，会在 1 秒后、2 秒后、3 秒后各发射一枚小型核弹：威力与范围都是正常核弹的 50%，即死普通与快速怪但不即死大型怪。',
  },
  sand: {
    name: '沙云',
    unlockClass: TRAIT_CLASS,
    desc: '召唤出来的是「沙云骰」：不再铺流沙，改为每 1 秒 ÷ 点数在对手路径上、最前面的怪物附近放一朵小沙云；沙云骰参与合成时，在对手最前面的怪物附近放 N 朵沙云（N = 合成结果点数）。沙云内的怪物受到的伤害减少 25%（+5%/强化），多朵叠加，合计上限 99%。',
  },
  typhoon: {
    name: '蝴蝶效应',
    unlockClass: TRAIT_CLASS,
    desc: '不再自动进入二阶段；己方任意两枚骰子合成时，己方场上所有台风骰进入二阶段并持续 1 秒（+0.7/阶级），结束后回到基本状态。',
  },
  bubble: {
    name: '双重泡泡',
    unlockClass: TRAIT_CLASS,
    desc: '泡泡最多叠 2 层（暴击加成与抵消次数都按层数算）；召唤出来的泡泡骰不再自带泡泡。',
  },
  shield: {
    name: '电击护盾',
    unlockClass: TRAIT_CLASS,
    desc: '护盾每秒电击相邻的怪物，造成其已损失生命 6% 的伤害；护盾持续时间缩短到 75%。',
  },
  atomic: {
    name: '大原子',
    unlockClass: TRAIT_CLASS,
    desc: '原子的旋转半径扩大 35%，转速降低 20%。',
  },
};

// —— 特性数值 ——

/** 安全第一：成长的点数上限 */
export const SAFETY_MAX_PIPS = 3;
/** 形状记忆：复制后多久变回小丑（秒） */
export const SHAPE_MEMORY_BACK = 15;
/** 形状记忆：变回后多久内不能再复制（秒） */
export const SHAPE_MEMORY_LOCK = 3;
/** 召唤仪式：失去 1 点并召唤的间隔（秒） */
export const RITUAL_INTERVAL = 30;
/** 早霜：冻结时长的下限与上限（秒） */
export const EARLY_FROST_MIN = 1;
export const EARLY_FROST_MAX = 3;
/** 致命地带：路径上的起止位置（占全长的比例，本作取值） */
export const DEADLY_ZONE_FROM = 0.35;
export const DEADLY_ZONE_TO = 0.65;

/** 小型化：小型核弹的发射次数、间隔（秒）与威力 / 范围比例 */
export const MINIMIZE_COUNT = 3;
export const MINIMIZE_INTERVAL = 1;
export const MINIMIZE_RATIO = 0.5;
/** 沙云：减伤比例、每级强化的增量、合计上限，以及小沙云与合成沙云的半径（格） */
export const SAND_CLOUD_REDUCE = 0.25;
export const SAND_CLOUD_PER_POWER = 0.05;
export const SAND_CLOUD_MAX = 0.99;
export const SAND_CLOUD_RADIUS_SMALL = 1;
export const SAND_CLOUD_RADIUS_BIG = 2;
/** 泡泡：层数上限（没有特性时 1 层，双重泡泡 2 层） */
export const BUBBLE_MAX = 1;
export const DOUBLE_BUBBLE_MAX = 2;
/** 电击护盾：护盾持续时间比例、电击间隔（秒）与电击伤害（已损失生命的比例） */
export const ELECTRIC_SHIELD_DURATION = 0.75;
export const ELECTRIC_SHIELD_INTERVAL = 1;
export const ELECTRIC_SHIELD_PCT = 0.06;
/** 大原子：轨道半径倍率与转速（周期 = 1 ÷ 转速） */
export const BIG_ATOM_RADIUS = 1.35;
export const BIG_ATOM_SPEED = 0.8;

export function traitOf(id: DiceId): TraitDef | null {
  return TRAITS[id] ?? null;
}
