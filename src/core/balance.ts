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
export const MAX_SLOW = 0.5;
export const MAX_CRACK_STACKS = 3;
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
export const TRAP_RADIUS = 0.6;
export const DASH_DISTANCE = 3;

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
