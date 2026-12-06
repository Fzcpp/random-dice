// 全局常量。数值来源见 DESIGN.md 附录 A：标注“原作”的取自 Wiki，标注“本作”的由批量模拟校准。

export const BOARD_COLS = 5;
export const BOARD_ROWS = 3;
export const SLOTS = BOARD_COLS * BOARD_ROWS;
export const MAX_PIPS = 7;

// —— 经济（原作） ——
export const START_SP = 100;
export const SUMMON_BASE = 10;
export const SUMMON_STEP = 10;
export const POWER_COSTS = [100, 200, 400, 700] as const;
export const MAX_POWER = 5;

// —— 生命（原作） ——
export const HEARTS = 3;

// —— 暴击（原作：基础暴击率 5%，暴击伤害由阶级贡献累加） ——
export const BASE_CRIT = 0.05;
export const BASE_CRIT_DMG = 100;

// —— 击杀收益（原作） ——
export const SP_KILL_BASE = 10;
export const SP_KILL_STEP = 10;
export const SP_KILL_MAX = 100;
export const SP_KILL_BERSERK = 110;
export const BOSS_SP_MULT = 10;

// —— 波次（原作） ——
export const WAVE_TIME_FIRST = 90;
export const WAVE_TIME_STEP = 10;
export const WAVE_TIME_MIN = 40;
export const BOSS_ENTER_DELAY = 2;
export const BOSS_HP_REMAIN = 0.5;
export const DEATH_WAVE = 7;
export const BERSERK_WAVE = 10;

// —— 终局（本作新增，保证对局结束） ——
export const SUDDEN_DEATH_AFTER = 20;
export const SUDDEN_DEATH_INTERVAL = 30;

// —— 路径与速度（原作：快速 +50%，大型 8/9） ——
export const PATH_LENGTH = 24;
export const SPEED_COMMON = 1.0;
export const SPEED_FAST = 1.5;
export const SPEED_BIG = 8 / 9;
export const SPEED_BOSS = 0.55;
export const SPEED_GHOST = 1.2;

// —— 生命值（原作：普通 100、快速减半、大型 10 倍） ——
export const HP_BASE = 100;
export const HP_FAST = 0.5;
export const HP_BIG = 10;
export const HP_GHOST = 0.2;

// —— 需要校准的量（原作未公开或本作按 1 阶骰子重新标定；tools/simulate.mjs 可覆盖） ——
export const TUNING = {
  /** Boss 生命 = bossHpPerWave × 波次 + 0.5 × 剩余小怪生命（原作为 25000） */
  bossHpPerWave: 16000,
  /** 小怪生命 = 100 × mobHpGrowth^(波次 − 1) */
  mobHpGrowth: 1.34,
  spawnIntervalFirst: 0.9,
  spawnIntervalStep: 0.05,
  spawnIntervalMin: 0.45,
  /** 改造电力的弹射递增：每弹一次乘以 modElecArcMul，再加上初始电力伤害的 modElecArcAdd 倍（本作取值，见 DESIGN.md A.5） */
  modElecArcMul: 1.5,
  modElecArcAdd: 0,
};
/** 小怪阶段中用于刷怪的时间占比，剩余时间留给清场 */
export const SPAWN_WINDOW = 0.85;

// —— 死亡波与狂暴（原作） ——
export const DEATH_WAVE_SPEED = 1.25;
export const DEATH_WAVE_HP = 1.5;
export const DEATH_WAVE_BOSS_CD = 0.8;
export const BERSERK_HP = 1.2;
export const BERSERK_CD = 0.75;

// —— 状态上限（原作） ——
export const MAX_FROST_STACKS = 3;
/** 寒冰自身的减速上限（wiki.gg：Freeze 最高 50%） */
export const MAX_SLOW = 0.5;
/** 暴风雪的减速上限（wiki.gg：Blizzard 最高 90%）；与寒冰叠加时合计也不超过这个值 */
export const MAX_BLIZZARD_SLOW = 0.9;
/** 暗杀弹道的最短时间，防止极端参数下瞬发（本作取值，见 DESIGN.md A.5） */
export const MIN_STRIKE_DELAY = 0.1;
export const MAX_CRACK_STACKS = 3;
/** 雪球叠层上限（wiki.gg：最多 4 层） */
export const MAX_SNOW_STACKS = 4;
/** 雪球爆炸的冻结时长（本作取值，见 DESIGN.md A.5） */
export const SNOW_FREEZE = 1;
export const FROST_DURATION = 3;
export const BLIZZARD_DURATION = 5;
export const POISON_DURATION = 4;
export const SILENCE_DURATION = 4;
export const METEOR_DELAY = 2;
export const GRAVITY_DELAY = 3;
export const CLOUD_DURATION = 100;
export const CLOUD_RADIUS = 1.0;
export const TOXIN_DURATION = 3;
export const TOXIN_RADIUS = 1.2;
export const SPLASH_RADIUS = 1.2;
/** 波浪：每增幅 1 次溅射范围 +0.25 格，上限 1.5 格；溅射伤害为主伤害的 50%（本作取值，见 DESIGN.md A.5） */
export const WAVE_SPLASH_STEP = 0.25;
export const WAVE_SPLASH_MAX = 1.5;
export const WAVE_SPLASH_RATIO = 0.5;
/** 弹珠：单次命中最多把目标打到最大生命的这个比例（wiki.gg：5%） */
export const PINBALL_FLOOR = 0.05;
/** 耗尽：攻速降低比例的上限（wiki.gg 15 阶正好 95%） */
export const EXHAUST_MAX = 0.95;
/** 狂战士：场上每只怪物 +50% 伤害，最多 +500%（wiki.gg） */
export const BERSERKER_PER_MONSTER = 0.5;
export const BERSERKER_MAX_BONUS = 5;
/** 狂战士：场上怪物不少于这个数时进入爆发；冷却从爆发结束起算（wiki.gg） */
export const BERSERKER_MIN_MONSTERS = 10;
export const BERSERKER_COOLDOWN = 30;
/** 赏金：每次出手翻倍的上限倍数；单枚骰子最多叠加的标记层数（5.8.0：3 层） */
export const BOUNTY_MAX_MULT = 8;
export const BOUNTY_MAX_STACKS = 3;
export const TRAP_RADIUS = 0.6;
export const DASH_DISTANCE = 3;
/** 滚石：滚动速度（格/秒）与眩晕时长（秒）；原作未给数值，本作取值，见 DESIGN.md A.5 */
export const ROCK_SPEED = 6;
export const ROCK_STUN = 1;
/** 时间：我方多枚时间骰的攻速降低合计上限（NamuWiki：降到 95% 后减速不再生效） */
export const TIME_MAX_DOWN = 0.95;
/** 急流：对手怪物移速提高的合计上限（NamuWiki：对战模式最多 +1000%，即 11 倍） */
export const FLOW_MAX_UP = 10;

// —— v1.5 传说骰子（核弹、地雷、沙沼、台风、泡泡）——
/** 核弹：爆炸半径 100% 对应的格数（本作取值，见 DESIGN.md A.5）；核弹击杀的 SP 倍率 */
export const NUKE_RADIUS = 4;
export const NUKE_SP_MULT = 1.5;
/** 地雷：工厂埋雷的偏移范围（格）、踩中半径、工厂爆炸半径、工厂移动速度（格/秒）、最低伤害 */
export const MINE_SPREAD = 2;
export const MINE_RADIUS = 0.5;
export const FACTORY_RADIUS = 2;
export const FACTORY_SPEED = 1.5;
export const MINE_MIN_DMG = 800;
/** 流沙：半径（格）与有流沙参与时的合计减速上限（没有流沙时仍是 90%） */
export const SAND_RADIUS = 1.5;
export const MAX_SAND_SLOW = 0.8;
/** 台风：基本状态时长（秒）与一 / 二阶段相对基本状态的攻速倍数 */
export const TYPHOON_BASIC = 6;
export const TYPHOON_PHASE_DIV = 6;

// —— v1.6 传说骰子（护盾、原子、狂怒、美杜莎、海啸）——
/** 护盾：安装位置在己方最前面的怪物前方多少格、怪物停在护盾后方多少格、路径上没有怪物时的重试间隔（秒） */
export const SHIELD_AHEAD = 0.6;
export const SHIELD_STOP = 0.35;
export const SHIELD_RETRY = 0.05;
/** 护盾：电击波及范围（格）；电击的间隔与伤害见 traitData.ts */
export const SHIELD_SHOCK_RANGE = 1.5;
/** 原子：轨道半径与接触判定半径（格）；同一枚原子对同一只怪物每转一圈最多命中一次 */
export const ATOM_RADIUS = 1.75;
export const ATOM_HIT_RADIUS = 0.5;
/** 狂怒：每点可叠的狂怒层数上限（wiki.gg 未写上限，本作取值，见 DESIGN.md A.5） */
export const RAGE_MAX_PER_PIP = 10;
/** 美杜莎：合成时石化时间的倍率 */
export const MEDUSA_MERGE_MULT = 2;
/** 海啸：击退距离（格）、基础速度（格/秒）、每点速度增量、同一道海啸对同一只怪物的最多击退次数 */
export const TSUNAMI_PUSH = 2;
export const TSUNAMI_SPEED = 4;
export const TSUNAMI_SPEED_PER_PIP = 0.15;
export const TSUNAMI_MAX_PUSH = 4;

// —— 模拟 ——
export const SIM_DT = 1 / 30;
export const MIN_ATTACK_INTERVAL = 0.1;

export function waveDuration(wave: number): number {
  return Math.max(WAVE_TIME_MIN, WAVE_TIME_FIRST - WAVE_TIME_STEP * (wave - 1));
}

export function summonCost(summonCount: number): number {
  return SUMMON_BASE + SUMMON_STEP * summonCount;
}

export function mobHp(wave: number): number {
  const growth = HP_BASE * Math.pow(TUNING.mobHpGrowth, wave - 1);
  return Math.round(growth * (wave >= DEATH_WAVE ? DEATH_WAVE_HP : 1));
}

export function spawnInterval(wave: number): number {
  return Math.max(TUNING.spawnIntervalMin, TUNING.spawnIntervalFirst - TUNING.spawnIntervalStep * (wave - 1));
}
