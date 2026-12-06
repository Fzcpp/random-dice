// 小怪、Boss、预设卡组与 AI 档位。数值来源见 DESIGN.md 附录 A。
import { BossDef, BossId, Difficulty, DiceId, EnemyKind } from './types';

export const ENEMY_NAME: Record<EnemyKind, string> = {
  common: '普通怪',
  speed: '快速怪',
  big: '大型怪',
  boss: '首领',
  ghost: '幽灵',
};

export const ENEMY_COLOR: Record<EnemyKind, string> = {
  common: '#ff8a5c',
  speed: '#ffd166',
  big: '#c97bff',
  boss: '#ff5d6c',
  ghost: '#9fe8ff',
};

export const BOSSES: Record<BossId, BossDef> = {
  snake: {
    id: 'snake', name: '蛇', firstCast: 2, cooldown: 10,
    desc: '每 10 秒在自身位置召唤 2 只普通怪（自身当前生命的 10%）和 1 只快速怪（5%）。',
    berserk: '召唤物血量提高到 15% / 8%，并刷在蛇的前方。',
  },
  silence: {
    id: 'silence', name: '沉默', firstCast: 2, cooldown: 7,
    desc: '每 7 秒沉默 2 枚随机骰子 4 秒：不能出手、不能合成。沉默死亡或本波结束时解除。',
    berserk: '每次多沉默 1 枚，最多 5 枚。',
  },
  knight: {
    id: 'knight', name: '随机骑士', firstCast: 2, cooldown: 10,
    desc: '每 10 秒随机改变所有骰子的类型（从卡组随机），点数不变。',
    berserk: '被击杀时再施放一次。',
  },
  magician: {
    id: 'magician', name: '魔术师', firstCast: 2, cooldown: 5,
    desc: '陨石与自愈交替：陨石锁定 1 枚骰子，2 秒后摧毁（期间被合成或变形则落空）；自愈回复 20% 最大生命。',
    berserk: '自愈提高到 30%，陨石下落期间受伤减半。',
  },
  leon: {
    id: 'leon', name: '莱昂', firstCast: 2, cooldown: 5,
    desc: '咆哮与冲刺交替：咆哮使一半骰子（向下取整）-1 点，1 点骰被摧毁；冲刺瞬间前进 3 格且无视减速。',
    berserk: '咆哮多影响 1 枚；被击杀时再咆哮一次。',
  },
  ix10: {
    id: 'ix10', name: '篡改者', firstCast: 2, cooldown: 10,
    desc: '每 10 秒篡改 2 枚随机骰子：它们的普通攻击改为治疗目标；被合成或变形后解除。',
    berserk: '每次篡改 3 枚。',
  },
  basilisk: {
    id: 'basilisk', name: '蛇怪', firstCast: 2, cooldown: 15,
    desc: '每 15 秒在自身位置召唤 1 个其他 Boss，生命为蛇怪当前生命的 50%，速度翻倍，击杀 SP 减半。',
    berserk: '召唤的是狂暴 Boss。',
  },
  slime: {
    id: 'slime', name: '史莱姆', firstCast: 0, cooldown: 0,
    desc: '死亡时分裂为 2 只小史莱姆（最大生命的 30%，速度 -20%），可分裂 2 次。',
    berserk: '每次分裂的数量增加。',
  },
  gravitor: {
    id: 'gravitor', name: '引力者', firstCast: 2, cooldown: 8,
    desc: '每 8 秒标记 1 枚骰子，3 秒后若存在可合成对象则强制合成。',
    berserk: '被击杀时再施放一次。',
  },
  nimbus: {
    id: 'nimbus', name: '云魔', firstCast: 2, cooldown: 10,
    desc: '每 10 秒在自身位置生成持续 100 秒的云：云下的敌人受伤减半。云在云魔死亡后保留。',
    berserk: '被击杀时再施放一次。',
  },
};

export const BOSS_ORDER: BossId[] = [
  'snake', 'silence', 'knight', 'magician', 'leon', 'ix10', 'basilisk', 'slime', 'gravitor', 'nimbus',
];

/** 难度越高，Boss 池越大（对应原作按对手阶级出现的 Boss 范围） */
export const BOSS_POOLS: Record<Difficulty, BossId[]> = {
  easy: ['snake', 'silence', 'knight', 'nimbus'],
  normal: ['snake', 'silence', 'knight', 'nimbus', 'magician', 'leon', 'slime', 'gravitor'],
  hard: [...BOSS_ORDER],
};

export interface PresetDeck {
  id: string;
  name: string;
  desc: string;
  dice: DiceId[];
}

export const PRESET_DECKS: PresetDeck[] = [
  { id: 'rookie-iron', name: '新手铁壁', desc: '只用普通骰子：铁壁主攻，寒冰减速，火焰与毒液补范围。', dice: ['iron', 'ice', 'fire', 'poison', 'electric'] },
  { id: 'rookie-wind', name: '新手疾风', desc: '只用普通骰子：疾风与破碎高频输出，电力连锁清群，锁定身拖住敌人。', dice: ['wind', 'broken', 'gamble', 'lock', 'electric'] },
  { id: 'iron-ice', name: '稳健铁冰', desc: '铁壁主攻，寒冰减速，电力清群，成长养出高点数主力，锁定身拖住首领。', dice: ['iron', 'ice', 'electric', 'growth', 'lock'] },
  { id: 'summon-board', name: '召唤铺场', desc: '召唤师与小丑不断补位，成长养点数，火焰清场，铁壁主攻。', dice: ['iron', 'fire', 'summoner', 'growth', 'joker'] },
  { id: 'poison-fire', name: '毒火压制', desc: '毒液、火焰、电力持续清场，地狱给相邻骰子即死。', dice: ['poison', 'fire', 'electric', 'ice', 'hell'] },
  { id: 'sacrifice-growth', name: '献祭成长', desc: '牺牲骰合成返还 SP，成长养点数，锁与火焰稳住战线。', dice: ['iron', 'fire', 'sacrifice', 'growth', 'lock'] },
];

export interface AiProfile {
  /** 难度卡片上显示的对手卡组名 */
  name: string;
  /** 决策间隔（秒） */
  interval: number;
  /** 决策质量 0..1：越高越少犯错 */
  quality: number;
  deck: DiceId[];
  /** 召唤犹豫：0..1，盘面快铺满且战线安全时跳过本次召唤的概率（缺省 1 − quality） */
  summonSkip?: number;
  /** 合成选对：0..1，随机挑一对合成的概率（缺省 1 − quality） */
  mergeRandom?: number;
  /** 强化选对：0..1，随机挑一种类型强化的概率（缺省 1 − quality） */
  powerRandom?: number;
  /** 空格数不超过这个值且 SP 够时强化 */
  powerAtEmpty?: number;
  /** 从第几波开始才强化（缺省 1） */
  powerMinWave?: number;
  /** 强化排在召唤与合成之前 */
  powerFirst?: boolean;
  /** 有对就合成，不等空格用完 */
  mergeEager?: boolean;
  /** 成长骰不参与合成，除非没有别的对 */
  keepGrowth?: boolean;
  /** 合成时对主输出骰子的偏好（正数偏向合成主输出，负数偏向保留） */
  mainMergeBonus?: number;
}

// 三档难度只改决策频率、决策质量与策略旋钮，不改数值；卡组见 DESIGN.md 8.3。
//   quality     每次决策不犯错的概率（犯错 = 随机挑合成对、随机挑强化类型、犹豫一次召唤）
//   powerAtEmpty 空格数不超过它且 SP 够时强化（越小越晚强化）
//   powerFirst  强化排在召唤与合成之前
//   keepGrowth  成长骰不参与合成，除非没有别的对
export const AI_PROFILES: Record<Difficulty, AiProfile> = {
  easy: { name: '学徒卡组', interval: 1.6, quality: 0.6, powerAtEmpty: 1, keepGrowth: false, deck: ['wind', 'broken', 'ice', 'lock', 'mine'] },
  normal: { name: '游击卡组', interval: 0.9, quality: 0.85, powerAtEmpty: 3, keepGrowth: true, deck: ['wind', 'broken', 'gamble', 'lock', 'ice'] },
  hard: { name: '齿轮成长', interval: 0.4, quality: 1, powerAtEmpty: 3, keepGrowth: true, deck: ['iron', 'fire', 'electric', 'growth', 'gear'] },
};

export const DIFFICULTY_NAME: Record<Difficulty, string> = {
  easy: '简单',
  normal: '普通',
  hard: '困难',
};
