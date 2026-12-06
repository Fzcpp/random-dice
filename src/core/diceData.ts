// 66 枚骰子的数值与文案。数值来源见 DESIGN.md 附录 A：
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
    '每次命中叠一层冰霜（最多 3 层），降低敌人移速；寒冰自身减速上限 50%。',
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
    { dmg: s(36, 0, 30), interval: s(0.8, -0.01), lockChance: s(0.05, 0.01, 0.02), lockDur: s(3.5, 0.2, 0.5) }),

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
    { dmg: s(10, 5, 10), interval: s(1.0), sacSp: s(160) }),
  crack: make('crack', '裂纹', 'rare', 'front', 'support', '#d6a3ff',
    '优先攻击未满层的敌人；裂痕使敌人受到的伤害提高，最多 3 层。',
    { dmg: s(20, 4, 20), interval: s(1.5), crack: s(0.012, 0.002, 0.03) }),
  critical: make('critical', '暴击', 'rare', 'none', 'support', '#ff9f43',
    '不攻击。使上下左右相邻的骰子暴击率提高，点数越高加成越大。',
    { critRate: s(0.08, 0.002, 0.01) }),
  energy: make('energy', '能量', 'rare', 'front', 'damage', '#ffd21f',
    '攻击最前方的敌人，并按当前 SP 追加一次额外伤害。',
    { dmg: s(20, 10, 10), interval: s(1.3), spBonus: s(0.04, 0.003, 0.006) }),
  arrow: make('arrow', '箭矢', 'rare', 'front', 'damage', '#e6edf7',
    '攻击最前方的敌人；每出手 5 次，向随机敌人射出与点数相同数量的强化箭。',
    { dmg: s(50, 10, 30), interval: s(1.0), arrowDmg: s(5, 0, 0.5) }),
  slingshot: make('slingshot', '弹弓', 'rare', 'weak', 'damage', '#8c6b4f',
    '攻击生命最低的敌人；对生命低于一半的敌人伤害提高。',
    { dmg: s(40, 10, 20), interval: s(1.0), lowHpBonus: s(0.05, 0.05) }),
  randomgrowth: make('randomgrowth', '随机成长', 'rare', 'front', 'special', '#3fbf7f',
    '每 45 秒变成卡组中的随机骰子，点数在 1–7 之间随机。',
    { dmg: s(30), interval: s(1.0), rgDur: s(45, -1, -1) }),
  sword: make('sword', '剑刃', 'rare', 'front', 'damage', '#7fb2ff',
    '近战骰子：只攻击 2 格范围内最前方的敌人。放在外圈才能打到路径，放在中间三格完全打不到。',
    { dmg: s(700, 30, 100), interval: s(0.5), range: s(2) }),
  smite: make('smite', '重击', 'rare', 'front', 'damage', '#a06bff',
    '出手间隔固定为 4 秒，不随点数加快；点数与受到的攻速增益改为等比例提高伤害。击杀时把怪物击飞。',
    { dmg: s(3000, 20, 80), interval: s(4) }),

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
  death: make('death', '死亡', 'unique', 'random', 'damage', '#a89bb8',
    '攻击随机敌人，有概率直接即死（对 Boss 与大型怪无效）；即死击杀 SP +50% 并向对手送出幽灵。',
    { dmg: s(20, 4, 20), interval: s(1.2), instaChance: s(0.05, 0.002, 0.005) }),
  modifiedelectric: make('modifiedelectric', '改造电力', 'unique', 'front', 'damage', '#6affea',
    '攻击最前方的敌人并追加电力伤害，电力继续弹射其后与点数相同数量的敌人，每弹一次伤害 ×1.5。',
    { dmg: s(20, 5, 10), interval: s(0.8), elec: s(50, 4, 50) }),
  crackedgrowth: make('crackedgrowth', '破碎成长', 'unique', 'front', 'special', '#9ad94a',
    '每 12 秒判定一次：成功则点数 +1 并变成卡组随机骰，失败则点数 −1 并变成卡组随机骰；成功到 7 点后停止。',
    { dmg: s(8, 5, 8), interval: s(2.0), growChance: s(0.6, 0.02, 0.02), growDur: s(12, -0.5) }),
  snowball: make('snowball', '雪球', 'unique', 'random', 'control', '#eafcff',
    '攻击随机敌人并叠雪球层（最多 4 层）减速；满层时爆炸，冻结周围敌人并给未满层的敌人 +1 层。',
    { dmg: s(50, 20), interval: s(2.0, 0.05), snowSlow: s(0.055, 0, 0.005) }),
  wave: make('wave', '波浪', 'unique', 'front', 'damage', '#3f8cff',
    '每在场 15 秒增幅一次：伤害与溅射范围提高；点数变化时重置。',
    { dmg: s(10), interval: s(1.0), waveAmp: s(50, 5, 10), waveTime: s(15) }),
  clone: make('clone', '克隆', 'unique', 'weak', 'special', '#e8e0c8',
    '每出手 50 次向周围 8 格的空格复制一枚 1 点克隆；每枚最多复制 3 × 点数次。',
    { dmg: s(20, 5, 10), interval: s(1.5), cloneAt: s(50, -1, -5) }),
  pinball: make('pinball', '弹珠', 'unique', 'random', 'damage', '#ff8fd0',
    '每 3 秒发射一颗弹珠，最多弹射 3 × 点数次，每弹一次伤害提高；不会把目标生命打到 5% 以下。',
    { dmg: s(800, 50), interval: s(3), pinHits: s(3), pinBounce: s(0.2, 0, 0.05) }),
  laser: make('laser', '激光', 'unique', 'front', 'damage', '#ff3864',
    '每出手 10 次向最前敌人发射激光，光束沿路径向后扫 0.7 秒，扫到的敌人各受一次激光伤害。',
    { dmg: s(40, 8, 12), interval: s(1.0), laserDmg: s(200, 40, 60), laserDur: s(0.7) }),
  switch: make('switch', '换位', 'unique', 'front', 'special', '#ff6fae',
    '可以与任意同点数骰子「合成」：两枚骰子交换位置，点数不变。',
    { dmg: s(30, 10, 20), interval: s(0.7, -0.02) }),
  teleport: make('teleport', '传送', 'unique', 'random', 'control', '#7af0d8',
    '攻击随机敌人，有概率把它移出路径并存进骰子（每点最多 5 只），只拿 80% 击杀 SP；合成时把存下的敌人送到对手场地。',
    { dmg: s(50, 4, 30), interval: s(1, -0.02), teleportChance: s(0.05, 0, 0.05), teleportCap: s(5) }),
  speedgun: make('speedgun', '速射枪', 'unique', 'front', 'damage', '#ffb347',
    '目标速度每变化 1%，伤害提高 3%（每阶级 +0.5%），再乘点数。',
    { dmg: s(100, 10, 10), interval: s(1), speedBonus: s(0.03, 0.005) }),
  exhaust: make('exhaust', '耗尽', 'unique', 'front', 'special', '#9aa0ff',
    '合成时使对手 2 × 点数枚骰子攻速降低 75%（每阶级 +2%），持续 11 秒（每强化 +2 秒）。',
    { dmg: s(20, 0, 10), interval: s(1), exhaustSlow: s(0.75, 0.02), exhaustDur: s(11, 0, 2) }),
  berserker: make('berserker', '狂战士', 'unique', 'front', 'damage', '#ff5a3c',
    '场上每只怪物伤害 +50%（最多 +500%）；怪物不少于 10 只时进入爆发：每次出手额外造成 400% 溅射，持续 7 秒，冷却 30 秒。',
    { dmg: s(50, 0, 20), interval: s(1), berserkSplash: s(4, 0.3), berserkDur: s(7, 0.5) }),
  solitude: make('solitude', '孤独', 'unique', 'front', 'damage', '#b8a6ff',
    '只有点数最高的一枚出手，伤害按点数提高 120%；暴击伤害只作用于基础攻击值。',
    { dmg: s(200, 0, 50), interval: s(1), solitudeUp: s(1.2, 0.05) }),
  barrier: make('barrier', '屏障', 'unique', 'front', 'support', '#6fd3ff',
    '攻击最前敌人；屏障层数等于点数，有概率挡下对手 Boss 的技能，挡下后所有屏障各少 1 层。',
    { dmg: s(40, 0, 10), interval: s(2.5), barrierChance: s(0.015, 0.002, 0.002) }),
  bounty: make('bounty', '赏金', 'unique', 'front', 'economy', '#ffd24a',
    '合成时按点数给对手的骰子打上赏金标记；被标记的骰子点数变化时获得 SP。每次出手赏金翻倍。',
    { dmg: s(30), interval: s(1), bountySp: s(70, 20, 30) }),
  flame: make('flame', '烈焰', 'unique', 'front', 'damage', '#ff9d2e',
    '伤害极高并带溅射，但每次出手伤害衰减 2%，降到 0 时熄灭；点数变化时回满，熄灭后拖到燃烧的烈焰上可重燃。',
    { dmg: s(500, 50, 100), interval: s(1.1), decay: s(0.02), splashRate: s(0.3) }),
  rock: make('rock', '滚石', 'unique', 'none', 'damage', '#b9a48a',
    '不直接攻击。每 15 秒从路径终点滚出一颗滚石，碰到的敌人各受一次伤害，并有概率眩晕 1 秒。',
    { rockDmg: s(400, 100, 100), rockCd: s(15), stunChance: s(0.1, 0.01, 0.03) }),
  healing: make('healing', '治疗', 'unique', 'front', 'special', '#7dffb0',
    '合成时治疗对手场上的所有怪物：按最大生命回复，合成结果点数越高回复越多。',
    { dmg: s(20, 5, 20), interval: s(0.8), healPct: s(0.1, 0.0025, 0.01) }),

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
    '合成时向对手随机一枚骰子发出暗杀，命中后 -1 点；1 点骰会被摧毁。暗杀有弹道时间，飞行期间目标骰子被合成或摧毁则落空。',
    { dmg: s(20, 5, 10), interval: s(1.5), assassSpeed: s(1.2, -0.1) }),
  blizzard: make('blizzard', '暴风雪', 'legendary', 'front', 'control', '#bfe8ff',
    '每 7 秒给全路径敌人叠一层暴风雪：减速并提高其受到的伤害；点数越高效果越强。',
    { dmg: s(50, 5, 20), interval: s(1.0), blizSlow: s(0.055, 0.005, 0.01), blizVuln: s(0.022, 0.002, 0.05), blizCd: s(7) }),
  hell: make('hell', '地狱', 'legendary', 'none', 'support', '#ff4d4d',
    '使相邻骰子获得即死概率；即死击杀 SP +50% 并向对手送出幽灵。',
    { hellChance: s(0.05, 0.005, 0.005) }),
  silence: make('silence', '噤声', 'legendary', 'front', 'control', '#9aa0c8',
    '合成时噤声对手随机 N 枚骰子（N = 合成结果点数）：被噤声的骰子不能出手、不能触发周期技能、不能被合成。',
    { dmg: s(50, 10, 30), interval: s(1.5), silenceTargets: s(1), silenceDur: s(10, 0.25, 1) }),
  royal: make('royal', '王室', 'legendary', 'front', 'special', '#ffd36b',
    '合成时把对手随机 2 × 点数 枚骰子改造成对手卡组里的随机骰子，点数不变。',
    { dmg: s(30, 20, 20), interval: s(1.5), royalTargets: s(2) }),
  combo: make('combo', '连击', 'legendary', 'front', 'damage', '#ff7a59',
    '合成连击骰时本方连击数 +1；伤害随连击数提高，所有连击骰共享连击数。',
    { dmg: s(50, 10, 10), interval: s(1.2), comboDmg: s(8, 2, 1) }),
  time: make('time', '时间', 'legendary', 'front', 'control', '#7fd4ff',
    '对手场上点数不超过我方最高点数时间骰的骰子攻速降低；我方每枚时间骰各算一次。',
    { dmg: s(10), interval: s(1.0), atkDown: s(0.04, 0.02, 0.02) }),
  flow: make('flow', '急流', 'legendary', 'none', 'special', '#5fe3c0',
    '不攻击。对手路径上的怪物移速提高，效果随点数提高；多枚累加，上限 +1000%。',
    { flowUp: s(0.07, 0.0075, 0.025) }),
  nuclear: make('nuclear', '核弹', 'legendary', 'front', 'special', '#e6ff4d',
    '合成时向己方最前方的敌人投下核弹：爆炸范围内的普通、快速、大型怪物与幽灵必定即死（击杀 SP +50%），首领按最大生命比例受伤。',
    { dmg: s(50, 10, 20), interval: s(1.0, -0.01), nukeDmg: s(20, 1.5), nukeRange: s(100, 0, 5) }),
  landmine: make('landmine', '地雷', 'legendary', 'none', 'special', '#a89070',
    '不攻击。每枚骰子安装一座地雷工厂，定期在附近埋雷；强化按钮改为切换「安装 / 移动」模式。',
    { mineDmg: s(4, 0.5), factoryDmg: s(8, 1), layCd: s(20), mineDur: s(20) }),
  sand: make('sand', '沙沼', 'legendary', 'random', 'control', '#dcc08a',
    '攻击随机敌人，并每 1 秒 ÷ 点数在己方路径的随机位置铺一块流沙，踩上去的怪物减速。',
    { dmg: s(50, 10), interval: s(1.0), sandSlow: s(0.25, 0, 0.025), sandDur: s(8, 1) }),
  typhoon: make('typhoon', '台风', 'legendary', 'front', 'damage', '#a8c0ff',
    '在三种状态间循环：基本状态 6 秒 → 一阶段（攻速 ×6）→ 二阶段（必定暴击）→ 回到基本状态。',
    { dmg: s(20, 0, 30), interval: s(0.6), typhoonUp: s(0, 0.03), phase1: s(4, 0.7), phase2: s(1, 0.7) }),
  bubble: make('bubble', '泡泡', 'legendary', 'front', 'support', '#ffc4f0',
    '合成时给己方随机 N 枚骰子（N = 合成结果点数）各罩一层泡泡：暴击率提高，并抵消一次负面技能。',
    { dmg: s(50, 0, 10), interval: s(1.0), bubbleCrit: s(0.10, 0.03, 0.03) }),
  shield: make('shield', '护盾', 'legendary', 'front', 'control', '#b8d4ff',
    '攻击最前方的敌人，并每 10 秒在最前面的怪物前方立起一面护盾：护盾后方 0.35 格内的怪物无法前进。',
    { dmg: s(20, 5, 20), interval: s(1.0), shieldDur: s(3, 0.5, 0.5), shieldCd: s(10, -0.1) }),
  atomic: make('atomic', '原子', 'legendary', 'front', 'damage', '#7afcff',
    '攻击最前方的敌人；与点数相同数量的原子绕骰子旋转，碰到怪物时按其当前生命造成伤害。放在外圈才能碰到路径。',
    { dmg: s(35, 20, 30), interval: s(0.8), atomDmg: s(4, 0.3, 0.5), orbit: s(5.7, 0, -1) }),
  rage: make('rage', '狂怒', 'legendary', 'front', 'damage', '#ff2e4d',
    '暴击时叠一层狂怒：每层提高伤害与攻速；自己击杀怪物时狂怒清零。',
    { dmg: s(200, 50, 30), interval: s(1.0), rageDmg: s(2.5, 0.4), rageSpd: s(10, 2), rageCd: s(0.5) }),
  medusa: make('medusa', '美杜莎', 'legendary', 'front', 'control', '#6fe39a',
    '召唤时石化己方场上的所有怪物并按其当前生命造成伤害，两项都随场上美杜莎的总点数提高；合成时石化时间翻倍。',
    { dmg: s(100, 10, 10), interval: s(1.0), medusaDur: s(0.75, 0.05, 0.05), medusaDmg: s(11, 1, 1) }),
  tsunami: make('tsunami', '海啸', 'legendary', 'front', 'special', '#3b6cff',
    '召唤或合成时从终点卷出一道海啸，推回并伤害路径上的怪物：按当前生命或已损失生命中较高的一项结算。',
    { dmg: s(50), interval: s(1.0), tsunamiLost: s(36, 4), tsunamiCur: s(11, 0.5), tsunamiHits: s(7, 0, 2) }),
};

/** 按稀有度排列的固定顺序，界面与图鉴都用它 */
export const DICE_ORDER: DiceId[] = [
  'fire', 'electric', 'wind', 'poison', 'ice', 'iron', 'broken', 'gamble', 'lock',
  'mine', 'light', 'thorn', 'sacrifice', 'crack', 'critical', 'energy', 'arrow', 'slingshot', 'randomgrowth', 'sword', 'smite',
  'mimic', 'infect', 'absorb', 'mightywind', 'gear', 'death', 'modifiedelectric', 'crackedgrowth', 'snowball',
  'wave', 'clone', 'pinball', 'laser', 'switch', 'teleport', 'speedgun', 'exhaust',
  'berserker', 'solitude', 'barrier', 'bounty', 'flame', 'rock', 'healing',
  'growth', 'joker', 'summoner', 'assassin', 'blizzard', 'hell',
  'silence', 'royal', 'combo', 'time', 'flow',
  'nuclear', 'landmine', 'sand', 'typhoon', 'bubble',
  'shield', 'atomic', 'rage', 'medusa', 'tsunami',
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
  // 弹珠：间隔固定，按打满 3 × 点数次弹射的伤害估算
  if (def.id === 'pinball') {
    const grow = stat(def, 'pinBounce', cls, level);
    let total = 0;
    let v = dmg;
    for (let k = 0; k < 3 * pips; k++) {
      total += v;
      v *= 1 + grow;
    }
    return total / interval;
  }
  // 激光：每 10 次出手多一道激光
  if (def.id === 'laser') return ((dmg + stat(def, 'laserDmg', cls, level) / 10) * pips) / interval;
  // 烈焰：余烬逐次衰减，按熄灭前的平均伤害估算
  if (def.id === 'flame') return (dmg * pips) / interval / 2;
  return (dmg * pips) / interval;
}
