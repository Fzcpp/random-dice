// 对局状态机与固定步长模拟。规则核心不依赖 DOM 与 three.js，可以在 Node 里直接跑。
import {
  BASE_CRIT, BASE_CRIT_DMG, BERSERK_CD, BERSERK_HP, BERSERK_WAVE, BOSS_ENTER_DELAY,
  BOSS_HP_REMAIN, BOSS_SP_MULT, BOUNTY_MAX_STACKS, CLOUD_DURATION, CLOUD_RADIUS, DEATH_WAVE, DEATH_WAVE_BOSS_CD, DEATH_WAVE_SPEED, EXHAUST_MAX, FACTORY_RADIUS, FACTORY_SPEED, FLOW_MAX_UP,
  HEARTS, HP_BIG, HP_FAST, HP_GHOST, MAX_BLIZZARD_SLOW, MAX_CRACK_STACKS, MAX_PIPS, MAX_SAND_SLOW, MAX_SNOW_STACKS, MAX_POWER, MAX_SLOW, MINE_MIN_DMG, MINE_RADIUS, MINE_SPREAD, MIN_STRIKE_DELAY, NUKE_RADIUS, NUKE_SP_MULT,
  PATH_LENGTH, POWER_COSTS, ROCK_SPEED, ROCK_STUN, SAND_RADIUS,
  SIM_DT, SLOTS, SNOW_FREEZE, SPAWN_WINDOW, SPLASH_RADIUS, SPEED_BIG, SPEED_BOSS, SPEED_COMMON, SPEED_FAST, SPEED_GHOST, SP_KILL_BASE,
  SP_KILL_BERSERK, SP_KILL_MAX, SP_KILL_STEP, START_SP, SUDDEN_DEATH_AFTER, SUDDEN_DEATH_INTERVAL, TIME_MAX_DOWN, TOXIN_DURATION,
  MEDUSA_MERGE_MULT, SHIELD_AHEAD, SHIELD_RETRY, SHIELD_SHOCK_RANGE, SHIELD_STOP,
  TOXIN_RADIUS, TRAP_RADIUS, TSUNAMI_MAX_PUSH, TSUNAMI_PUSH, TSUNAMI_SPEED, TSUNAMI_SPEED_PER_PIP, TUNING, TYPHOON_BASIC, mobHp, spawnInterval, summonCost, waveDuration,
} from '../core/balance';
import { critContribution } from '../core/classData';
import { DICE, START_CLASS } from '../core/diceData';
import { AI_PROFILES, BOSS_POOLS } from '../core/enemyData';
import type { AiProfile } from '../core/enemyData';
import { Rng } from '../core/rng';
import {
  BUBBLE_MAX, DEADLY_ZONE_FROM, DEADLY_ZONE_TO, DOUBLE_BUBBLE_MAX, EARLY_FROST_MAX, EARLY_FROST_MIN, MINIMIZE_COUNT, MINIMIZE_INTERVAL, MINIMIZE_RATIO,
  ELECTRIC_SHIELD_DURATION, ELECTRIC_SHIELD_INTERVAL, ELECTRIC_SHIELD_PCT,
  RITUAL_INTERVAL, SAFETY_MAX_PIPS, SAND_CLOUD_MAX, SAND_CLOUD_PER_POWER, SAND_CLOUD_RADIUS_BIG, SAND_CLOUD_RADIUS_SMALL, SAND_CLOUD_REDUCE,
  SHAPE_MEMORY_BACK, SHAPE_MEMORY_LOCK, TRAITS,
} from '../core/traitData';
import { BossId, DiceId, Difficulty, EnemyKind, Side } from '../core/types';
import { aiThink } from './ai';
import { onBossDeath, spawnBoss, updateBosses } from './bosses';
import { NEIGHBORS, updateBoard } from './combat';
import { pathDistance } from './path';

/** 把路径进度折回 0 到 PATH_LENGTH 之间（路径是环形的） */
function wrapDist(d: number): number {
  return ((d % PATH_LENGTH) + PATH_LENGTH) % PATH_LENGTH;
}

/** 海啸：波前扫过怪物的判定宽度（格），防止高速移动时漏判 */
const TSUNAMI_REACH = 0.3;

/** 传送骰子里存下的敌人：保留种类与生命，放出时重新生成 */
export interface StoredEnemy {
  kind: EnemyKind;
  hp: number;
  maxHp: number;
  speed: number;
  mini: boolean;
  berserk: boolean;
  splitGen: number;
  infect: boolean;
  gasDmg: number;
}

/** 赏金：对手打在这枚骰子上的标记，点数变化时兑现 */
export interface BountyMark {
  owner: Side;
  value: number;
}

export interface Die {
  id: number;
  type: DiceId;
  pips: number;
  /** 距离下一次出手的剩余时间 */
  cd: number;
  /** 周期技能计时（矿工、荆棘、暴风雪、阵风、成长） */
  cycle: number;
  grow: number;
  /** 箭矢已出手次数（每 5 次触发一次强化箭） */
  shots: number;
  gust: number;
  gustCd: number;
  /** 剩余噤声时间 */
  silence: number;
  hacked: boolean;
  /** 引力标记倒计时；0 表示没有 */
  gravity: number;
  /** 形状记忆：距离变回小丑的剩余时间；0 表示不是复制体 */
  copyT: number;
  /** 形状记忆：变回小丑后，剩余的不可复制时间 */
  copyLock: number;
  /** 波浪：已增幅次数与距离下一次增幅的时间 */
  amp: number;
  ampT: number;
  /** 克隆：已经复制出的克隆数量 */
  clones: number;
  /** 传送：存进骰子里的敌人 */
  stored: StoredEnemy[];
  /** 耗尽：剩余时间与攻速降低比例；0 表示没有 */
  exhaust: number;
  exhaustSlow: number;
  /** 狂战士：爆发剩余时间与冷却 */
  berserk: number;
  berserkCd: number;
  /** 屏障：剩余可用的屏障层数 */
  barriers: number;
  /** 赏金：自己的当前赏金值 */
  bounty: number;
  /** 赏金：被对手打上的标记 */
  marks: BountyMark[];
  /** 烈焰：剩余的余烬（1 = 满，0 = 熄灭） */
  ember: number;
  /** 泡泡：剩余层数 */
  bubbles: number;
  /** 台风：当前阶段（0 基本 / 1 一阶段 / 2 二阶段）与距离下一阶段的剩余时间 */
  phase: number;
  phaseT: number;
  /** 地雷：距离可以安装工厂的剩余时间 */
  factoryT: number;
  /** 原子：已转过的圈数；atomHits 记录每枚原子对每只怪物的上次命中圈数（键 = 原子序号 × 1000000 + 怪物编号） */
  atomT: number;
  atomHits: Map<number, number>;
  /** 狂怒：当前层数与距离下一次叠层的剩余时间 */
  rage: number;
  rageCd: number;
}

export interface Enemy {
  id: number;
  kind: EnemyKind;
  boss: BossId | null;
  /** 在谁的路径上行走 */
  side: Side;
  /** 路径进度（格） */
  dist: number;
  hp: number;
  maxHp: number;
  speed: number;
  /** 由对手的击杀传送而来 */
  sent: boolean;
  /** 蛇怪或史莱姆召唤出来的次级 Boss */
  mini: boolean;
  berserk: boolean;
  splitGen: number;
  frost: number;
  frostVal: number;
  frostT: number;
  bliz: number;
  blizVal: number;
  /** 暴风雪每层的易伤 */
  blizVuln: number;
  blizT: number;
  /** 雪球层数与每层减速 */
  snow: number;
  snowVal: number;
  poison: number;
  poisonT: number;
  poisonTick: number;
  crack: number;
  crackVal: number;
  locked: number;
  lockImmune: boolean;
  /** 早霜：剩余冻结时间 */
  frozen: number;
  infect: boolean;
  gasDmg: number;
  absorb: number;
  absorbT: number;
  absorbCd: number;
  absorbTotal: number;
  shieldT: number;
  cloud: boolean;
  /** 流沙：当前脚下的减速之和（每步重新统计） */
  sand: number;
  /** 沙云：当前受到的伤害减少比例之和（每步重新统计，合计上限 99%） */
  sandCloud: number;
  castT: number;
  castIndex: number;
  /** 美杜莎：剩余石化时间（表现用；规则上按冻结结算） */
  stone: number;
  dead: boolean;
}

/** 飞行中的暗杀弹道；dieId 为空表示按格锁定（目标锁定特性） */
interface Strike {
  side: Side;
  slot: number;
  dieId: number | null;
  t: number;
}

export interface Trap {
  id: number;
  side: Side;
  dist: number;
  t: number;
  dmg: number;
  hit: number[];
}

export interface Toxin {
  id: number;
  side: Side;
  dist: number;
  t: number;
  dps: number;
  tick: number;
}

export interface Cloud {
  id: number;
  side: Side;
  dist: number;
  t: number;
}

export interface Meteor {
  side: Side;
  slot: number;
  dieId: number;
  t: number;
}

/** 激光：光束从 from（路径进度）匀速扫到路径起点 */
export interface Laser {
  id: number;
  side: Side;
  slot: number;
  from: number;
  t: number;
  dur: number;
  dmg: number;
  hit: number[];
}

/** 滚石：从路径终点滚向起点，碰到的每个敌人各受一次伤害与一次眩晕判定 */
export interface Boulder {
  id: number;
  side: Side;
  slot: number;
  /** 当前路径进度（格）；从 PATH_LENGTH 递减到 0 */
  dist: number;
  dmg: number;
  stunChance: number;
  hit: number[];
}

/** 流沙：沙沼铺在己方路径上的减速带 */
export interface Sand {
  id: number;
  side: Side;
  dist: number;
  t: number;
  slow: number;
}

/** 沙云：沙沼 10 阶特性下放在对手路径上的减伤云 */
export interface SandCloud {
  id: number;
  side: Side;
  dist: number;
  t: number;
  radius: number;
  /** 减伤比例（已含强化加成） */
  reduce: number;
}

/** 地雷工厂：每枚地雷骰一座；安装模式定期埋雷，移动模式向入口移动并在碰到怪物时爆炸 */
export interface Factory {
  id: number;
  side: Side;
  dieId: number;
  dist: number;
  /** 距离下一次埋雷的剩余时间 */
  t: number;
}

/** 地雷：踩中即爆炸，只触发一次 */
export interface Mine {
  id: number;
  side: Side;
  dist: number;
  t: number;
  /** 伤害比例（当前生命 × 这个比例，最低 800） */
  pct: number;
}

/** 护盾：挡在路径上，护盾后方的怪物不能前进 */
export interface Shield {
  id: number;
  side: Side;
  dieId: number;
  dist: number;
  /** 剩余持续时间 */
  t: number;
  /** 电击护盾：距离下一次电击的剩余时间 */
  shockT: number;
}

/** 海啸：从路径终点卷向入口，碰撞次数用完或到达入口后消失 */
export interface Tsunami {
  id: number;
  side: Side;
  slot: number;
  dist: number;
  speed: number;
  /** 剩余碰撞次数 */
  hits: number;
  /** 已被推回过的怪物编号（同一只最多 TSUNAMI_MAX_PUSH 次） */
  pushed: number[];
}

export interface WaveState {
  wave: number;
  phase: 'mob' | 'boss';
  t: number;
  duration: number;
  spawnEnd: number;
  spawnT: number;
  extras: { at: number; kind: EnemyKind }[];
  bossId: number | null;
}

export interface SideState {
  index: Side;
  deck: DiceId[];
  classes: Record<string, number>;
  critDmg: number;
  hearts: number;
  sp: number;
  summonCount: number;
  levels: Record<string, number>;
  board: (Die | null)[];
  boardVersion: number;
  wave: WaveState;
  bossesDefeated: number;
  kills: number;
  merges: number;
  /** 连击数：合成连击骰时 +1，由本方所有连击骰共享 */
  combo: number;
  summons: number;
  powers: number;
  damage: number;
  leaks: number;
  bestHit: number;
  // 邻接缓存（光耀、地狱、齿轮），盘面变化时重建
  cacheVersion: number;
  light: number[];
  hell: number[];
  gear: number[];
  crit: number[];
  /** 致命地带的即死概率；0 表示没有 */
  deadly: number;
  /** 地雷：当前是否处于「移动」模式（否则是「安装」模式） */
  mineMove: boolean;
}

export interface SideSetup {
  deck: DiceId[];
  /** 账号里所有骰子的阶级；缺省取稀有度起始阶级 */
  classes?: Record<string, number>;
}

export interface BattleOptions {
  seed: number;
  player: SideSetup;
  opponent: SideSetup;
  difficulty: Difficulty;
  /** 模拟用：玩家一侧也交给 AI */
  playerIsAi?: boolean;
  /** 模拟用：分别覆盖两侧 AI 的策略旋钮（下标 0 = 玩家，1 = 对手） */
  aiOverrides?: [Partial<AiProfile>?, Partial<AiProfile>?];
  /** 模拟用：覆盖 balance.ts 里的 TUNING */
  tuning?: Partial<typeof TUNING>;
  recordEvents?: boolean;
}

export type BattleEvent =
  /** why：'clone' 表示由克隆骰复制而来；from 为母体所在格 */
  | { t: 'summon'; side: Side; slot: number; die: DiceId; pips: number; why?: string; from?: number }
  | { t: 'merge'; side: Side; from: number; to: number; die: DiceId; pips: number }
  /** delta：破碎成长判定带来的点数变化（成功 +1、失败 −1），其余变形为 0 */
  | { t: 'transform'; side: Side; slot: number; die: DiceId; pips: number; why: string; delta: number }
  | { t: 'destroy'; side: Side; slot: number; why: string }
  | { t: 'pips'; side: Side; slot: number; pips: number; delta: number }
  | { t: 'power'; side: Side; die: DiceId; level: number }
  | { t: 'sp'; side: Side; amount: number; why: string }
  | { t: 'attack'; side: Side; slot: number; target: number; kind: DiceId }
  | { t: 'hit'; side: Side; target: number; amount: number; crit: boolean; heal: boolean }
  | { t: 'spawn'; id: number; side: Side; kind: EnemyKind; boss: BossId | null }
  /** insta：被即死（死亡骰、地狱的致命地带）击杀 */
  | { t: 'kill'; id: number; side: Side; by: Side; kind: EnemyKind; boss: BossId | null; homeRun: boolean; insta: boolean }
  | { t: 'leak'; side: Side; id: number; hearts: number; cost: number; kind: EnemyKind }
  | { t: 'wave'; side: Side; wave: number; phase: 'mob' | 'boss' }
  | { t: 'bossSkill'; side: Side; boss: BossId; skill: string; slots: number[] }
  /** 刺客的暗杀弹道：from 侧 fromSlot 格出发，delay 秒后打到 side 侧 slot 格 */
  | { t: 'assassinate'; from: Side; fromSlot: number; side: Side; slot: number; delay: number }
  /** 暗杀命中 */
  | { t: 'assassinHit'; side: Side; slot: number }
  /** 暗杀落空：目标骰子已不在 */
  | { t: 'assassinMiss'; side: Side; slot: number }
  /** 改造电力的弹射：电弧从 from 号敌人跳到 to 号敌人 */
  | { t: 'arc'; side: Side; from: number; to: number }
  /** 雪球满层爆炸 */
  | { t: 'snowBoom'; side: Side; id: number }
  /** 波浪增幅：level 为增幅次数 */
  | { t: 'amp'; side: Side; slot: number; level: number }
  /** 弹珠的一次弹射：from 为上一个目标（-1 表示从骰子出发），k 为第几跳 */
  | { t: 'pin'; side: Side; slot: number; from: number; to: number; k: number }
  /** 激光发射：光束从路径进度 from 扫到起点，历时 dur 秒 */
  | { t: 'laser'; side: Side; slot: number; from: number; dur: number }
  | { t: 'meteor'; side: Side; slot: number; delay: number }
  /** 换位：side 侧 from 与 to 两格的骰子交换位置 */
  | { t: 'swap'; side: Side; from: number; to: number }
  /** 传送：id 号敌人被收进 side 侧 slot 格的骰子，count 为收进去之后的数量 */
  | { t: 'teleport'; side: Side; slot: number; id: number; count: number }
  /** 传送：side 侧 slot 格的骰子把 count 只敌人放到 to 侧场地 */
  | { t: 'release'; side: Side; slot: number; to: Side; count: number; why: string }
  /** 耗尽：side 侧这些格子的骰子攻速降低，持续 dur 秒 */
  | { t: 'exhaust'; side: Side; slots: number[]; dur: number }
  /** 狂战士：side 侧 slot 格的骰子进入爆发 */
  | { t: 'berserk'; side: Side; slot: number; dur: number }
  /** 屏障：side 侧挡下了对手 Boss 的技能，left 为剩余层数之和 */
  | { t: 'barrier'; side: Side; boss: BossId; left: number }
  /** 赏金：side 侧给对手的 slots 这些格打上标记，每层 value 点 SP */
  | { t: 'bounty'; side: Side; slots: number[]; value: number }
  /** 赏金：side 侧 slot 格的骰子点数变化，兑现 value 点 SP */
  | { t: 'bountyCollect'; side: Side; slot: number; value: number }
  /** 烈焰：side 侧 slot 格的骰子熄灭 */
  | { t: 'extinguish'; side: Side; slot: number }
  /** 烈焰：side 侧 slot 格的熄灭骰子被 from 格的燃烧骰子重燃 */
  | { t: 'rekindle'; side: Side; slot: number; from: number }
  /** 滚石：side 侧 slot 格的骰子滚出一颗滚石 */
  | { t: 'boulder'; side: Side; slot: number; id: number }
  /** 治疗：side 侧合成治疗骰，对手 target 场上的 count 只怪物各回复最大生命的 pct */
  | { t: 'healField'; side: Side; target: Side; pct: number; count: number }
  /** 噤声：side 侧这些格子的骰子被 by 侧噤声，持续 dur 秒 */
  | { t: 'silence'; side: Side; by: Side; slots: number[]; dur: number }
  /** 王室：side 侧这些格子的骰子被 by 侧改造成随机类型 */
  | { t: 'royal'; side: Side; by: Side; slots: number[] }
  /** 连击：side 侧的连击数变为 count，delta 为本次变化 */
  | { t: 'combo'; side: Side; count: number; delta: number }
  /** 核弹：side 侧在路径进度 dist 处爆炸，radius 为半径（格），mini 表示小型核弹，kills 为即死数量 */
  | { t: 'nuke'; side: Side; dist: number; radius: number; mini: boolean; kills: number }
  /** 泡泡：side 侧这些格子的骰子各得一层泡泡；why 为 merge（合成效果）或 spread（两枚带泡泡的骰子合成后的扩散） */
  | { t: 'bubble'; side: Side; slots: number[]; why: 'merge' | 'spread' }
  /** 泡泡：side 侧 slot 格的骰子用一层泡泡抵消了一次负面效果 */
  | { t: 'bubbleBlock'; side: Side; slot: number }
  /** 地雷：side 侧路径进度 dist 处爆炸；factory 为 true 表示地雷工厂爆炸，count 为波及的怪物数 */
  | { t: 'mine'; side: Side; dist: number; factory: boolean; count: number }
  /** 地雷：side 侧把模式切换为 move（true = 移动，false = 安装） */
  | { t: 'mineMode'; side: Side; move: boolean }
  /** 台风：side 侧 slot 格的骰子进入 phase 阶段（0 基本 / 1 一阶段 / 2 二阶段） */
  | { t: 'typhoon'; side: Side; slot: number; phase: number }
  /** 护盾：side 侧在路径进度 dist 处立起护盾，持续 dur 秒 */
  | { t: 'shield'; side: Side; dist: number; dur: number }
  /** 电击护盾：side 侧路径进度 dist 处的护盾电击了 count 只怪物 */
  | { t: 'shieldShock'; side: Side; dist: number; count: number }
  /** 原子：side 侧 slot 格的第 k 枚原子命中 target 号敌人 */
  | { t: 'atomHit'; side: Side; slot: number; k: number; target: number }
  /** 狂怒：side 侧 slot 格的骰子狂怒层数变为 level */
  | { t: 'rage'; side: Side; slot: number; level: number }
  /** 美杜莎：side 侧石化了 count 只怪物，持续 dur 秒；dots 为场上美杜莎总点数，merge 表示由合成触发 */
  | { t: 'medusa'; side: Side; dur: number; count: number; dots: number; merge: boolean }
  /** 海啸：side 侧 slot 格的骰子卷出一道海啸 */
  | { t: 'tsunami'; side: Side; slot: number; id: number }
  /** 海啸：id 号海啸撞上 target 号敌人，left 为剩余碰撞次数 */
  | { t: 'tsunamiHit'; side: Side; id: number; target: number; left: number }
  | { t: 'toast'; side: Side; text: string }
  | { t: 'end'; winner: Side };

export interface SpawnSpec {
  kind: EnemyKind;
  side: Side;
  hp: number;
  speed: number;
  dist: number;
  boss?: BossId | null;
  sent?: boolean;
  mini?: boolean;
  berserk?: boolean;
  splitGen?: number;
  infect?: boolean;
  gasDmg?: number;
  maxHp?: number;
}

export class Battle {
  readonly rng: Rng;
  readonly difficulty: Difficulty;
  readonly sides: [SideState, SideState];
  enemies: Enemy[] = [];
  traps: Trap[] = [];
  toxins: Toxin[] = [];
  clouds: Cloud[] = [];
  meteors: Meteor[] = [];
  lasers: Laser[] = [];
  boulders: Boulder[] = [];
  sands: Sand[] = [];
  sandClouds: SandCloud[] = [];
  factories: Factory[] = [];
  mines: Mine[] = [];
  shields: Shield[] = [];
  tsunamis: Tsunami[] = [];
  events: BattleEvent[] = [];
  time = 0;
  winner: Side | null = null;
  /** 主动投降的一方；没有人投降时为 null */
  surrendered: Side | null = null;
  bossOrder: BossId[];
  recordEvents: boolean;

  private aiTimer: [number, number];
  private aiOn: [boolean, boolean];
  private aiProfile: [AiProfile, AiProfile];
  private suddenT = 0;
  private suddenOn = false;
  /** 飞行中的暗杀弹道 */
  private strikes: Strike[] = [];
  /** 小型化：等待发射的小型核弹 */
  private miniNukes: { side: Side; t: number; pips: number }[] = [];
  nextId = 1;

  constructor(opts: BattleOptions) {
    if (opts.tuning) Object.assign(TUNING, opts.tuning);
    this.rng = new Rng(opts.seed);
    this.difficulty = opts.difficulty;
    this.recordEvents = opts.recordEvents ?? true;
    const profile = AI_PROFILES[opts.difficulty];
    this.aiProfile = [0, 1].map((i) => ({ ...profile, ...(opts.aiOverrides?.[i] ?? {}) })) as [AiProfile, AiProfile];
    this.bossOrder = this.rng.shuffle([...BOSS_POOLS[opts.difficulty]]);
    this.sides = [this.makeSide(0, opts.player), this.makeSide(1, opts.opponent)];
    this.aiOn = [Boolean(opts.playerIsAi), true];
    this.aiTimer = [this.aiProfile[0].interval, this.aiProfile[1].interval];
  }

  // ———————————————————————— 初始化 ————————————————————————

  private makeSide(index: Side, setup: SideSetup): SideState {
    const classes: Record<string, number> = {};
    let crit = BASE_CRIT_DMG;
    for (const id of Object.keys(DICE) as DiceId[]) {
      const def = DICE[id];
      const cls = Math.max(def.startClass, Math.min(15, Math.round(setup.classes?.[id] ?? def.startClass)));
      classes[id] = cls;
      crit += critContribution(def.rarity, cls);
    }
    const levels: Record<string, number> = {};
    for (const id of setup.deck) levels[id] = 1;
    const duration = waveDuration(1);
    return {
      index,
      deck: [...setup.deck],
      classes,
      critDmg: crit,
      hearts: HEARTS,
      sp: START_SP,
      summonCount: 0,
      levels,
      board: new Array(SLOTS).fill(null),
      boardVersion: 1,
      wave: { wave: 1, phase: 'mob', t: 0, duration, spawnEnd: duration * SPAWN_WINDOW, spawnT: 1, extras: [], bossId: null },
      bossesDefeated: 0,
      kills: 0,
      merges: 0,
      combo: 0,
      summons: 0,
      powers: 0,
      damage: 0,
      leaks: 0,
      bestHit: 0,
      cacheVersion: 0,
      light: new Array(SLOTS).fill(0),
      hell: new Array(SLOTS).fill(0),
      gear: new Array(SLOTS).fill(0),
      crit: new Array(SLOTS).fill(0),
      deadly: 0,
      mineMove: false,
    };
  }

  // ———————————————————————— 查询 ————————————————————————

  emit(e: BattleEvent): void {
    if (this.recordEvents) this.events.push(e);
  }

  other(side: Side): Side {
    return side === 0 ? 1 : 0;
  }

  /** 某一侧路径上所有存活的敌人 */
  enemiesOn(side: Side): Enemy[] {
    const out: Enemy[] = [];
    for (const e of this.enemies) if (!e.dead && e.side === side) out.push(e);
    return out;
  }

  frontDist(side: Side): number {
    let best = 0;
    for (const e of this.enemies) if (!e.dead && e.side === side && e.dist > best) best = e.dist;
    return best;
  }

  emptySlots(side: Side): number {
    let n = 0;
    for (const d of this.sides[side].board) if (!d) n++;
    return n;
  }

  /** 某类型在某一侧的当前数值 */
  statOf(side: Side, type: DiceId, key: string): number {
    const s = this.sides[side];
    const def = DICE[type];
    const line = def.stats[key];
    if (!line) return 0;
    return line.base + (line.perClass ?? 0) * Math.max(0, s.classes[type] - def.startClass) + (line.perPower ?? 0) * ((s.levels[type] ?? 1) - 1);
  }

  critChance(): number {
    return BASE_CRIT;
  }

  /** 某一侧某个类型的特性是否已解锁 */
  traitOn(side: Side, type: DiceId): boolean {
    const t = TRAITS[type];
    return t !== undefined && this.sides[side].classes[type] >= t.unlockClass;
  }

  /** 安全第一：4 点以上的成长不会出现在盘面上，改为卡组里的其他骰子 */
  resolveType(side: Side, type: DiceId, pips: number): DiceId {
    if (type !== 'growth' || pips <= SAFETY_MAX_PIPS || !this.traitOn(side, 'growth')) return type;
    const list = this.sides[side].deck.filter((t) => t !== 'growth');
    return list.length ? this.rng.pick(list) : type;
  }

  /** 击杀一只小怪获得的 SP */
  spPerKill(side: Side): number {
    const s = this.sides[side];
    if (s.wave.wave >= BERSERK_WAVE) return SP_KILL_BERSERK;
    return Math.min(SP_KILL_MAX, SP_KILL_BASE + SP_KILL_STEP * s.bossesDefeated);
  }

  bossCooldown(side: Side, e: Enemy): number {
    const s = this.sides[side];
    let cd = 1;
    if (s.wave.wave >= DEATH_WAVE) cd *= DEATH_WAVE_BOSS_CD;
    if (e.berserk) cd *= BERSERK_CD;
    return cd;
  }

  mobSpeed(kind: EnemyKind, wave: number): number {
    const base = kind === 'speed' ? SPEED_FAST : kind === 'big' ? SPEED_BIG : kind === 'ghost' ? SPEED_GHOST : kind === 'boss' ? SPEED_BOSS : SPEED_COMMON;
    return base * (wave >= DEATH_WAVE ? DEATH_WAVE_SPEED : 1);
  }

  // ———————————————————————— 指令 ————————————————————————

  summonCost(side: Side): number {
    return summonCost(this.sides[side].summonCount);
  }

  canSummon(side: Side): boolean {
    const s = this.sides[side];
    return this.winner === null && s.sp >= this.summonCost(side) && this.emptySlots(side) > 0;
  }

  summon(side: Side): boolean {
    if (!this.canSummon(side)) return false;
    const s = this.sides[side];
    const empty: number[] = [];
    for (let i = 0; i < SLOTS; i++) if (!s.board[i]) empty.push(i);
    const slot = this.rng.pick(empty);
    const type = this.resolveType(side, this.rng.pick(s.deck), 1);
    s.sp -= this.summonCost(side);
    s.summonCount++;
    s.summons++;
    s.board[slot] = this.makeDie(side, type, 1, this.summonBubbles(side, type));
    this.boardChanged(side);
    this.emit({ t: 'summon', side, slot, die: type, pips: 1 });
    this.afterSummon(side, slot, type, 1);
    return true;
  }

  canMerge(side: Side, from: number, to: number): boolean {
    const board = this.sides[side].board;
    const a = board[from];
    const b = board[to];
    if (!a || !b || from === to) return false;
    if (a.silence > 0 || b.silence > 0) return false;
    if (a.pips !== b.pips) return false;
    // 换位：与任意同点数骰子交换位置，不受 7 点上限限制
    if (a.type === 'switch' || b.type === 'switch') return true;
    if (a.pips >= MAX_PIPS) return false;
    if (a.type === b.type) return true;
    // 形状记忆：刚变回的小丑在冷却结束前不能再复制
    const joker = a.type === 'joker' ? a : b.type === 'joker' ? b : null;
    if (joker && joker.copyLock > 0) return false;
    return a.type === 'joker' || b.type === 'joker' || a.type === 'mimic' || b.type === 'mimic';
  }

  merge(side: Side, from: number, to: number): boolean {
    if (this.winner !== null || !this.canMerge(side, from, to)) return false;
    const s = this.sides[side];
    const a = s.board[from] as Die;
    const b = s.board[to] as Die;
    // 换位：交换两枚骰子的位置，点数不变，不触发任何合成效果
    if (a.type === 'switch' || b.type === 'switch') {
      s.board[from] = b;
      s.board[to] = a;
      s.merges++;
      this.boardChanged(side);
      this.emit({ t: 'swap', side, from, to });
      return true;
    }
    // 赏金：参与合成的两枚骰子点数都变了，先兑现它们身上的标记
    this.collectBounty(side, from);
    this.collectBounty(side, to);
    const pips = a.pips + 1;
    let type: DiceId;
    let copied = false;
    if (a.type === 'joker' && b.type !== 'joker') {
      type = b.type;
      copied = true;
    } else if (b.type === 'joker' && a.type !== 'joker') {
      type = a.type;
      copied = true;
    } else type = this.rng.pick(s.deck);
    type = this.resolveType(side, type, pips);

    let sacPips = 0;
    let summon = false;
    let assassinate = false;
    let frostPips = 0;
    let exhaust = false;
    let bountyValue = 0;
    let heal = false;
    let silence = false;
    let royal = false;
    let comboMerge = false;
    let nuke = false;
    let bubble = false;
    let sandCloud = false;
    let medusa = false;
    let tsunami = false;
    for (const d of [a, b]) {
      if (d.type === 'sacrifice') sacPips += d.pips;
      if (d.type === 'summoner') summon = true;
      if (d.type === 'assassin') assassinate = true;
      if (d.type === 'blizzard' && this.traitOn(side, 'blizzard')) frostPips = Math.max(frostPips, d.pips);
      if (d.type === 'exhaust') exhaust = true;
      if (d.type === 'bounty') bountyValue = Math.max(bountyValue, d.bounty);
      if (d.type === 'healing') heal = true;
      if (d.type === 'silence') silence = true;
      if (d.type === 'royal') royal = true;
      if (d.type === 'combo') comboMerge = true;
      if (d.type === 'nuclear') nuke = true;
      if (d.type === 'bubble') bubble = true;
      if (d.type === 'medusa') medusa = true;
      if (d.type === 'tsunami') tsunami = true;
      if (d.type === 'sand' && this.traitOn(side, 'sand')) sandCloud = true;
      // 传送：存下的敌人在合成时送到对手场地
      if (d.stored.length) this.releaseStored(side, d, this.other(side), 'merge', to);
    }

    s.board[from] = null;
    const merged = this.makeDie(side, type, pips);
    // 形状记忆：复制体 15 秒后变回小丑；复制体再被合成时，剩余时间跟着走
    if (this.traitOn(side, 'joker')) {
      if (copied) merged.copyT = SHAPE_MEMORY_BACK;
      else merged.copyT = Math.max(a.copyT, b.copyT);
    }
    s.board[to] = merged;
    s.merges++;
    this.boardChanged(side);
    this.emit({ t: 'merge', side, from, to, die: type, pips });

    if (sacPips > 0) this.addSp(side, this.statOf(side, 'sacrifice', 'sacSp') * sacPips, 'sacrifice');
    if (summon) this.summonExtra(side, pips);
    if (assassinate) this.assassinate(side, to);
    if (frostPips > 0) this.earlyFrost(side, frostPips);
    if (exhaust) this.applyExhaust(side, pips);
    if (bountyValue > 0) this.markBounty(side, pips, bountyValue);
    if (heal) this.healField(side, pips);
    if (silence) this.applySilence(side, pips);
    if (royal) this.applyRoyal(side, pips);
    this.bumpCombo(side, comboMerge);
    if (nuke) this.launchNuke(side, pips, type === 'nuclear');
    if (bubble) this.bubbleMerge(side, pips, to, a.bubbles > 0 && b.bubbles > 0);
    if (sandCloud) this.sandCloudBurst(side, pips);
    if (medusa) this.castMedusa(side, true);
    if (tsunami) this.launchTsunami(side, to, pips);
    // 蝴蝶效应：己方任意两枚骰子合成时，己方所有台风骰进入二阶段
    if (this.traitOn(side, 'typhoon')) this.butterfly(side);
    return true;
  }

  /** 烈焰：把已熄灭的烈焰拖到另一枚仍在燃烧的烈焰上可以重燃（点数相同仍按合成处理） */
  canRekindle(side: Side, from: number, to: number): boolean {
    const board = this.sides[side].board;
    const a = board[from];
    const b = board[to];
    if (!a || !b || from === to) return false;
    if (a.silence > 0 || b.silence > 0) return false;
    if (a.type !== 'flame' || b.type !== 'flame') return false;
    if (a.ember > 0 || b.ember <= 0) return false;
    return !this.canMerge(side, from, to);
  }

  rekindle(side: Side, from: number, to: number): boolean {
    if (this.winner !== null || !this.canRekindle(side, from, to)) return false;
    const a = this.sides[side].board[from] as Die;
    a.ember = 1;
    this.boardChanged(side);
    this.emit({ t: 'rekindle', side, slot: from, from: to });
    return true;
  }

  /** 噤声：合成时让对手 N 枚（N = 合成结果点数 × 每点目标数）骰子停止行动 dur 秒；只挑尚未被噤声的骰子 */
  applySilence(side: Side, pips: number): number[] {
    const target = this.other(side);
    const s = this.sides[target];
    const pool: number[] = [];
    for (let i = 0; i < SLOTS; i++) {
      const d = s.board[i];
      if (d && d.silence <= 0) pool.push(i);
    }
    this.rng.shuffle(pool);
    const dur = this.statOf(side, 'silence', 'silenceDur');
    const wanted = pool.slice(0, Math.round(this.statOf(side, 'silence', 'silenceTargets')) * pips);
    const slots: number[] = [];
    for (const i of wanted) {
      // 泡泡：抵消一次噤声
      if (this.bubbleBlock(target, i)) continue;
      (s.board[i] as Die).silence = dur;
      slots.push(i);
    }
    if (slots.length) this.emit({ t: 'silence', side: target, by: side, slots, dur });
    return slots;
  }

  /** 王室：合成时把对手 2 × 点数 枚骰子改造成对手卡组里的随机骰子，点数不变 */
  applyRoyal(side: Side, pips: number): number[] {
    const target = this.other(side);
    const s = this.sides[target];
    const pool: number[] = [];
    for (let i = 0; i < SLOTS; i++) if (s.board[i]) pool.push(i);
    this.rng.shuffle(pool);
    const wanted = pool.slice(0, Math.round(this.statOf(side, 'royal', 'royalTargets')) * pips);
    const slots: number[] = [];
    for (const i of wanted) {
      // 泡泡：抵消一次改造
      if (this.bubbleBlock(target, i)) continue;
      this.transformDie(target, i, this.rng.pick(s.deck), 'royal');
      slots.push(i);
    }
    if (slots.length) this.emit({ t: 'royal', side: target, by: side, slots });
    return slots;
  }

  /** 连击：合成连击骰 +1；反转特性下合并非连击骰 +1、合成连击骰 −2。连击数不低于 0 */
  bumpCombo(side: Side, comboMerge: boolean): void {
    const s = this.sides[side];
    const delta = this.traitOn(side, 'combo') ? (comboMerge ? -2 : 1) : comboMerge ? 1 : 0;
    if (delta === 0) return;
    const next = Math.max(0, s.combo + delta);
    const real = next - s.combo;
    s.combo = next;
    if (real !== 0) this.emit({ t: 'combo', side, count: next, delta: real });
  }

  /** 时间：side 侧场上点数最高的时间骰点数；没有时间骰时为 0 */
  timeTop(side: Side): number {
    let top = 0;
    for (const d of this.sides[side].board) if (d && d.type === 'time' && d.pips > top) top = d.pips;
    return top;
  }

  /** 时间：对手场上的时间骰合计让 side 侧这枚点数的骰子降低多少攻速（0 = 不受影响，合计上限 95%） */
  timeDown(side: Side, pips: number): number {
    const opp = this.other(side);
    const top = this.timeTop(opp);
    if (top <= 0 || pips > top) return 0;
    // 时间偷取：点数相同的对手骰子不再被减速
    if (pips === top && this.traitOn(opp, 'time')) return 0;
    let count = 0;
    for (const d of this.sides[opp].board) if (d && d.type === 'time') count++;
    if (count === 0) return 0;
    return Math.min(TIME_MAX_DOWN, this.statOf(opp, 'time', 'atkDown') * count);
  }

  /** 时间偷取：side 侧同点数的时间骰偷到的攻速加成（比例 = 同点数对手骰子数 × 单枚降低比例） */
  timeStolen(side: Side, pips: number): number {
    if (!this.traitOn(side, 'time')) return 0;
    const top = this.timeTop(side);
    if (top <= 0 || pips !== top) return 0;
    let n = 0;
    for (const d of this.sides[this.other(side)].board) if (d && d.pips === top) n++;
    return n * this.statOf(side, 'time', 'atkDown');
  }

  /** 急流：side 侧场上的急流让对手怪物合计提高多少移速（比例，上限 +1000%） */
  flowUp(side: Side): number {
    const s = this.sides[side];
    const line = DICE.flow.stats.flowUp;
    const lv = (s.levels.flow ?? 1) - 1;
    const cls = line.base + (line.perClass ?? 0) * Math.max(0, s.classes.flow - DICE.flow.startClass);
    let sum = 0;
    for (const d of s.board) if (d && d.type === 'flow') sum += cls * d.pips + (line.perPower ?? 0) * lv;
    return Math.min(FLOW_MAX_UP, sum);
  }

  powerCost(side: Side, type: DiceId): number | null {
    // 地雷：强化按钮改为切换「安装 / 移动」模式，不消耗 SP
    if (type === 'landmine') return this.sides[side].deck.includes('landmine') ? 0 : null;
    const level = this.sides[side].levels[type];
    if (!level || level >= MAX_POWER) return null;
    return POWER_COSTS[level - 1];
  }

  canPower(side: Side, type: DiceId): boolean {
    const cost = this.powerCost(side, type);
    return this.winner === null && cost !== null && this.sides[side].sp >= cost;
  }

  powerUp(side: Side, type: DiceId): boolean {
    if (!this.canPower(side, type)) return false;
    if (type === 'landmine') return this.toggleMineMode(side);
    const s = this.sides[side];
    const cost = this.powerCost(side, type) as number;
    s.sp -= cost;
    s.levels[type]++;
    s.powers++;
    this.boardChanged(side);
    this.emit({ t: 'power', side, die: type, level: s.levels[type] });
    return true;
  }

  surrender(side: Side): void {
    if (this.winner !== null) return;
    this.surrendered = side;
    this.sides[side].hearts = 0;
    this.finish(this.other(side));
  }

  // ———————————————————————— 盘面辅助 ————————————————————————

  makeDie(side: Side, type: DiceId, pips: number, bubbles = 0): Die {
    return {
      id: this.nextId++,
      type,
      pips,
      cd: 0.25,
      cycle: this.startCycle(side, type),
      grow: type === 'growth' ? this.growTime(side) : type === 'randomgrowth' ? this.rgTime(side) : type === 'crackedgrowth' ? this.cgTime(side) : 0,
      shots: 0,
      gust: 0,
      gustCd: type === 'mightywind' ? 3 : 0,
      silence: 0,
      hacked: false,
      gravity: 0,
      copyT: 0,
      copyLock: 0,
      amp: 0,
      ampT: type === 'wave' ? this.statOf(side, 'wave', 'waveTime') : 0,
      clones: 0,
      stored: [],
      exhaust: 0,
      exhaustSlow: 0,
      berserk: 0,
      berserkCd: 0,
      barriers: type === 'barrier' ? pips : 0,
      bounty: type === 'bounty' ? this.statOf(side, 'bounty', 'bountySp') : 0,
      marks: [],
      ember: 1,
      bubbles,
      phase: 0,
      phaseT: type === 'typhoon' ? TYPHOON_BASIC : 0,
      factoryT: 0,
      atomT: 0,
      atomHits: new Map<number, number>(),
      rage: 0,
      rageCd: 0,
    };
  }

  /** 泡泡：召唤出来的泡泡骰自带一层泡泡（双重泡泡特性下不带） */
  private summonBubbles(side: Side, type: DiceId): number {
    return type === 'bubble' && !this.traitOn(side, 'bubble') ? 1 : 0;
  }

  /** 周期技能的首次计时：矿工、荆棘、暴风雪 2 秒后第一次触发；沙沼 1 秒；召唤仪式从 30 秒开始；滚石等满一个间隔 */
  startCycle(side: Side, type: DiceId): number {
    if (type === 'summoner') return this.traitOn(side, 'summoner') ? RITUAL_INTERVAL : 0;
    if (type === 'rock') return this.statOf(side, 'rock', 'rockCd');
    if (type === 'sand') return 1;
    return type === 'mine' || type === 'thorn' || type === 'blizzard' || type === 'shield' ? 2 : 0;
  }

  growTime(side: Side): number {
    const line = DICE.growth.stats.growDur;
    const cls = this.sides[side].classes.growth;
    return Math.max(3, line.base + (line.perClass ?? 0) * Math.max(0, cls - DICE.growth.startClass));
  }

  /** 随机成长的变形间隔：45 秒，每阶级与每次强化各 −1 秒 */
  rgTime(side: Side): number {
    return Math.max(5, this.statOf(side, 'randomgrowth', 'rgDur'));
  }

  /** 破碎成长的判定间隔：12 秒，每阶级 −0.5 秒 */
  cgTime(side: Side): number {
    return Math.max(3, this.statOf(side, 'crackedgrowth', 'growDur'));
  }

  /** 改变骰子类型（成长、随机骑士），点数不变；被篡改与引力标记随之解除 */
  transformDie(side: Side, slot: number, type: DiceId, why: string, delta = 0): void {
    const s = this.sides[side];
    const d = s.board[slot];
    if (!d) return;
    // 传送：骰子变形后存下的敌人放回己方场地
    if (d.stored.length) this.releaseStored(side, d, side, 'transform', slot);
    type = this.resolveType(side, type, d.pips);
    d.type = type;
    d.hacked = false;
    d.gravity = 0;
    if (type === 'growth') d.grow = this.growTime(side);
    else if (type === 'randomgrowth') d.grow = this.rgTime(side);
    else if (type === 'crackedgrowth') d.grow = this.cgTime(side);
    else if (type === 'summoner') d.cycle = this.startCycle(side, type);
    // 变形后出手计数、增幅与复制次数从头开始；烈焰的余烬也回满
    d.shots = 0;
    d.ember = 1;
    d.clones = 0;
    d.amp = 0;
    d.ampT = type === 'wave' ? this.statOf(side, 'wave', 'waveTime') : 0;
    d.berserk = 0;
    d.berserkCd = 0;
    d.barriers = type === 'barrier' ? d.pips : 0;
    d.bounty = type === 'bounty' ? this.statOf(side, 'bounty', 'bountySp') : 0;
    // 台风：变形后回到基本状态重新计时；地雷：变形后可以重新安装工厂
    d.phase = 0;
    d.phaseT = type === 'typhoon' ? TYPHOON_BASIC : 0;
    d.factoryT = 0;
    // 狂怒与原子的命中记录随变形清零
    d.rage = 0;
    d.rageCd = 0;
    d.atomHits.clear();
    this.boardChanged(side);
    this.emit({ t: 'transform', side, slot, die: type, pips: d.pips, why, delta });
  }

  boardChanged(side: Side): void {
    this.sides[side].boardVersion++;
  }

  /** 引力：把被标记的骰子与一枚可合成的骰子强制合成 */
  forceMerge(side: Side, slot: number): boolean {
    const options: number[] = [];
    for (let i = 0; i < SLOTS; i++) if (this.canMerge(side, slot, i)) options.push(i);
    if (!options.length) return false;
    return this.merge(side, slot, this.rng.pick(options));
  }

  /** 降低点数；点数不足时摧毁。牺牲骰按失去的点数返还 SP。 */
  reducePips(side: Side, slot: number, n: number, why: string): void {
    const s = this.sides[side];
    const d = s.board[slot];
    if (!d) return;
    const lost = Math.min(n, d.pips);
    if (d.type === 'sacrifice') this.addSp(side, this.statOf(side, 'sacrifice', 'sacSp') * lost, 'sacrifice');
    // 传送：点数变化时存下的敌人放回己方场地
    if (d.stored.length) this.releaseStored(side, d, side, 'pips', slot);
    if (d.pips <= n) {
      this.removeDie(side, slot, why);
    } else {
      // 赏金：点数变化时兑现标记；屏障层数不超过新点数
      this.collectBounty(side, slot);
      d.pips -= n;
      if (d.type === 'barrier') d.barriers = Math.min(d.barriers, d.pips);
      // 烈焰：点数变化时余烬回满
      if (d.type === 'flame') d.ember = 1;
      // 波浪：点数变化时增幅重置
      if (d.type === 'wave') {
        d.amp = 0;
        d.ampT = this.statOf(side, 'wave', 'waveTime');
      }
      this.boardChanged(side);
      this.emit({ t: 'pips', side, slot, pips: d.pips, delta: -n });
    }
  }

  removeDie(side: Side, slot: number, why: string): void {
    const s = this.sides[side];
    const d = s.board[slot];
    if (!d) return;
    if (d.type === 'sacrifice' && why !== 'merge') this.addSp(side, this.statOf(side, 'sacrifice', 'sacSp') * d.pips, 'sacrifice');
    // 赏金：被摧毁也是点数变化
    this.collectBounty(side, slot);
    // 传送：骰子被摧毁时存下的敌人放回己方场地
    if (d.stored.length) this.releaseStored(side, d, side, 'destroy', slot);
    s.board[slot] = null;
    this.boardChanged(side);
    this.emit({ t: 'destroy', side, slot, why });
  }

  private summonExtra(side: Side, pips: number): void {
    const s = this.sides[side];
    const empty: number[] = [];
    for (let i = 0; i < SLOTS; i++) if (!s.board[i]) empty.push(i);
    if (!empty.length) return;
    const slot = this.rng.pick(empty);
    const type = this.rng.pick(s.deck);
    const extraPips = 1 + this.rng.int(Math.max(1, pips - 1));
    this.placeDie(side, slot, type, extraPips);
  }

  /** 在指定格子上放一枚卡组骰子（安全第一生效时，4 点以上的成长会换成其他骰子） */
  private placeDie(side: Side, slot: number, type: DiceId, pips: number, why?: string, from?: number): void {
    const s = this.sides[side];
    const resolved = this.resolveType(side, type, pips);
    s.board[slot] = this.makeDie(side, resolved, pips, this.summonBubbles(side, resolved));
    this.boardChanged(side);
    this.emit({ t: 'summon', side, slot, die: resolved, pips, why, from });
    this.afterSummon(side, slot, resolved, pips);
  }

  /** 召唤后的触发：美杜莎石化己方全场、海啸卷出一道海啸 */
  private afterSummon(side: Side, slot: number, type: DiceId, pips: number): void {
    if (type === 'medusa') this.castMedusa(side, false);
    else if (type === 'tsunami') this.launchTsunami(side, slot, pips);
  }

  /** 克隆：向指定空格复制一枚 1 点克隆骰；from 为母体所在格（表现层画连线用） */
  cloneDie(side: Side, slot: number, from = -1): boolean {
    const s = this.sides[side];
    if (this.winner !== null || s.board[slot]) return false;
    this.placeDie(side, slot, 'clone', 1, 'clone', from);
    return true;
  }

  /** 传送：把目标移出路径并存进骰子；只拿击杀 SP 的 80%。首领不能被传送。 */
  teleport(side: Side, slot: number, e: Enemy): boolean {
    const d = this.sides[side].board[slot];
    if (!d || e.dead || e.kind === 'boss') return false;
    const cap = Math.round(this.statOf(side, 'teleport', 'teleportCap')) * d.pips;
    if (d.stored.length >= cap) return false;
    e.dead = true;
    d.stored.push({
      kind: e.kind, hp: e.hp, maxHp: e.maxHp, speed: e.speed, mini: e.mini,
      berserk: e.berserk, splitGen: e.splitGen, infect: e.infect, gasDmg: e.gasDmg,
    });
    this.emit({ t: 'teleport', side, slot, id: e.id, count: d.stored.length });
    const gain = e.kind === 'ghost' ? 0 : this.spPerKill(side) * 0.8;
    if (gain > 0) this.addSp(side, gain, 'teleport');
    return true;
  }

  /** 传送：把骰子里存下的敌人放到 to 侧场地（合成给对手，点数变化 / 被摧毁 / 变形给己方） */
  releaseStored(side: Side, d: Die, to: Side, why: string, slot: number): void {
    if (!d.stored.length) return;
    const count = d.stored.length;
    for (const s of d.stored) {
      this.spawnEnemy({
        kind: s.kind, side: to, hp: s.hp, maxHp: s.maxHp, speed: s.speed, dist: 0, sent: true,
        mini: s.mini, berserk: s.berserk, splitGen: s.splitGen, infect: s.infect, gasDmg: s.gasDmg,
      });
    }
    d.stored = [];
    this.emit({ t: 'release', side, slot, to, count, why });
  }

  /** 耗尽：合成时让对手 2 × 点数枚骰子攻速大减 */
  private applyExhaust(side: Side, pips: number): void {
    const target = this.other(side);
    const board = this.sides[target].board;
    const options: number[] = [];
    for (let i = 0; i < SLOTS; i++) if (board[i]) options.push(i);
    if (!options.length) return;
    const dur = this.statOf(side, 'exhaust', 'exhaustDur');
    const slow = Math.min(EXHAUST_MAX, this.statOf(side, 'exhaust', 'exhaustSlow'));
    const slots: number[] = [];
    for (let k = 0; k < 2 * pips && options.length; k++) {
      const slot = options.splice(this.rng.int(options.length), 1)[0];
      // 泡泡：抵消一次耗尽
      if (this.bubbleBlock(target, slot)) continue;
      const d = board[slot] as Die;
      d.exhaust = Math.max(d.exhaust, dur);
      d.exhaustSlow = Math.max(d.exhaustSlow, slow);
      slots.push(slot);
    }
    if (!slots.length) return;
    this.boardChanged(target);
    this.emit({ t: 'exhaust', side: target, slots, dur });
  }

  /** 孤独：只有点数最高的一枚出手（并列时取格号最小的） */
  solitudeActive(side: Side, slot: number): boolean {
    const board = this.sides[side].board;
    const d = board[slot];
    if (!d || d.type !== 'solitude') return false;
    for (let i = 0; i < SLOTS; i++) {
      const o = board[i];
      if (o && o.type === 'solitude' && (o.pips > d.pips || (o.pips === d.pips && i < slot))) return false;
    }
    return true;
  }

  /** 屏障：对手 Boss 施放技能前判定；挡下时己方所有屏障骰子各少 1 层 */
  tryBarrier(side: Side, boss: BossId): boolean {
    const board = this.sides[side].board;
    let total = 0;
    for (let i = 0; i < SLOTS; i++) {
      const d = board[i];
      if (d && d.type === 'barrier') total += d.barriers;
    }
    if (total <= 0) return false;
    if (!this.rng.chance(Math.min(1, this.statOf(side, 'barrier', 'barrierChance') * total))) return false;
    let left = 0;
    for (let i = 0; i < SLOTS; i++) {
      const d = board[i];
      if (d && d.type === 'barrier' && d.barriers > 0) {
        d.barriers -= 1;
        left += d.barriers;
      }
    }
    this.boardChanged(side);
    this.emit({ t: 'barrier', side, boss, left });
    return true;
  }

  /** 赏金：给对手的骰子打标记，每枚最多 BOUNTY_MAX_STACKS 层 */
  markBounty(side: Side, count: number, value: number): void {
    const target = this.other(side);
    const board = this.sides[target].board;
    const options: number[] = [];
    for (let i = 0; i < SLOTS; i++) {
      const d = board[i];
      if (d && d.marks.length < BOUNTY_MAX_STACKS) options.push(i);
    }
    if (!options.length || value <= 0) return;
    const slots: number[] = [];
    for (let k = 0; k < count && options.length; k++) {
      const slot = options.splice(this.rng.int(options.length), 1)[0];
      // 泡泡：抵消一次赏金标记
      if (this.bubbleBlock(target, slot)) continue;
      (board[slot] as Die).marks.push({ owner: side, value });
      slots.push(slot);
    }
    if (!slots.length) return;
    this.boardChanged(target);
    this.emit({ t: 'bounty', side, slots, value });
  }

  /** 赏金：骰子点数变化时兑现身上的全部标记，SP 归打标记的一方 */
  collectBounty(side: Side, slot: number): void {
    const d = this.sides[side].board[slot];
    if (!d || !d.marks.length) return;
    let sum = 0;
    for (const m of d.marks) sum += m.value;
    d.marks = [];
    this.boardChanged(side);
    this.addSp(this.other(side), sum, 'bounty');
    this.emit({ t: 'bountyCollect', side, slot, value: sum });
  }

  /** 召唤仪式：召唤师失去 1 点，随后召唤一枚随机的 1 点骰子 */
  ritual(side: Side, slot: number): void {
    const d = this.sides[side].board[slot];
    if (!d || d.type !== 'summoner') return;
    this.reducePips(side, slot, 1, 'ritual');
    const s = this.sides[side];
    const empty: number[] = [];
    for (let i = 0; i < SLOTS; i++) if (!s.board[i]) empty.push(i);
    if (!empty.length) return;
    this.placeDie(side, this.rng.pick(empty), this.rng.pick(s.deck), 1);
  }

  /**
   * 合成刺客时发出暗杀：出手时选定目标，弹道时间（wiki.gg：1.2 秒，每阶级 −0.1）后命中。
   * 目标锁定生效时改为打到对手场地的同一格，没有骰子也出发；否则随机挑一枚对手骰子并按骰子追踪。
   */
  private assassinate(side: Side, fromSlot: number): void {
    const target = this.other(side);
    const board = this.sides[target].board;
    let slot = fromSlot;
    let dieId: number | null = null;
    if (!this.traitOn(side, 'assassin')) {
      const options: number[] = [];
      for (let i = 0; i < SLOTS; i++) if (board[i]) options.push(i);
      if (!options.length) return;
      slot = this.rng.pick(options);
      dieId = (board[slot] as Die).id;
    }
    const delay = Math.max(MIN_STRIKE_DELAY, this.statOf(side, 'assassin', 'assassSpeed'));
    this.strikes.push({ side: target, slot, dieId, t: delay });
    this.emit({ t: 'assassinate', from: side, fromSlot, side: target, slot, delay });
  }

  /** 暗杀弹道：到时命中；目标骰子已不在（被合成或摧毁）则落空 */
  private updateStrikes(dt: number): void {
    if (!this.strikes.length) return;
    const left: Strike[] = [];
    for (const k of this.strikes) {
      k.t -= dt;
      if (k.t > 0) {
        left.push(k);
        continue;
      }
      const d = this.sides[k.side].board[k.slot];
      if (!d || (k.dieId !== null && d.id !== k.dieId)) {
        this.emit({ t: 'assassinMiss', side: k.side, slot: k.slot });
        continue;
      }
      this.emit({ t: 'assassinHit', side: k.side, slot: k.slot });
      // 泡泡：抵消一次降点
      if (this.bubbleBlock(k.side, k.slot)) continue;
      this.reducePips(k.side, k.slot, 1, 'assassin');
    }
    this.strikes = left;
  }

  /** 治疗：合成时对手场上的所有怪物回复最大生命的 healPct × 点数（不超过最大生命） */
  healField(side: Side, pips: number): void {
    const target = this.other(side);
    const pct = this.statOf(side, 'healing', 'healPct') * pips;
    let count = 0;
    for (const e of this.enemiesOn(target)) {
      const before = e.hp;
      this.heal(e, e.maxHp * pct, side);
      if (e.hp > before) count++;
    }
    this.emit({ t: 'healField', side, target, pct, count });
  }

  /** 滚石：从路径终点滚出一颗滚石，伤害按点数，碰到的敌人各受一次伤害与眩晕判定 */
  rollBoulder(side: Side, slot: number): void {
    const d = this.sides[side].board[slot];
    if (!d) return;
    const b: Boulder = {
      id: this.nextId++,
      side,
      slot,
      dist: PATH_LENGTH,
      dmg: this.statOf(side, 'rock', 'rockDmg') * d.pips,
      stunChance: this.statOf(side, 'rock', 'stunChance'),
      hit: [],
    };
    this.boulders.push(b);
    this.emit({ t: 'boulder', side, slot, id: b.id });
  }

  /** 早霜：合成暴风雪时冻结己方场地的所有怪物，点数越高越久（1 点 1 秒，7 点 3 秒） */
  private earlyFrost(side: Side, pips: number): void {
    const span = EARLY_FROST_MAX - EARLY_FROST_MIN;
    const dur = Math.min(EARLY_FROST_MAX, EARLY_FROST_MIN + (span * Math.max(0, pips - 1)) / (MAX_PIPS - 1));
    for (const e of this.enemiesOn(side)) e.frozen = Math.max(e.frozen, dur);
    this.emit({ t: 'toast', side, text: '早霜：冻结全场 ' + dur.toFixed(1) + ' 秒' });
  }

  // ———————————————————————— v1.5 传说骰子 ————————————————————————

  /** 泡泡：side 侧 slot 格的骰子用一层泡泡抵消一次负面效果；没有泡泡时返回 false */
  bubbleBlock(side: Side, slot: number): boolean {
    const d = this.sides[side].board[slot];
    if (!d || d.bubbles <= 0) return false;
    d.bubbles -= 1;
    this.boardChanged(side);
    this.emit({ t: 'bubbleBlock', side, slot });
    return true;
  }

  /** 泡泡：给这些格子各加一层泡泡（不超过层数上限），返回实际加层的格子 */
  addBubbles(side: Side, slots: number[], why: 'merge' | 'spread'): number[] {
    const max = this.traitOn(side, 'bubble') ? DOUBLE_BUBBLE_MAX : BUBBLE_MAX;
    const out: number[] = [];
    for (const i of slots) {
      const d = this.sides[side].board[i];
      if (!d || d.bubbles >= max) continue;
      d.bubbles += 1;
      out.push(i);
    }
    if (out.length) {
      this.boardChanged(side);
      this.emit({ t: 'bubble', side, slots: out, why });
    }
    return out;
  }

  /** 泡泡：合成时给己方随机 N 枚骰子（N = 合成结果点数）各罩一层；两枚都带泡泡时结果周围 4 格各再得一层 */
  private bubbleMerge(side: Side, pips: number, to: number, spread: boolean): void {
    const s = this.sides[side];
    const max = this.traitOn(side, 'bubble') ? DOUBLE_BUBBLE_MAX : BUBBLE_MAX;
    const pool: number[] = [];
    for (let i = 0; i < SLOTS; i++) {
      const d = s.board[i];
      // 扩散时合成结果本身不带泡泡
      if (d && d.bubbles < max && !(spread && i === to)) pool.push(i);
    }
    this.rng.shuffle(pool);
    this.addBubbles(side, pool.slice(0, pips), 'merge');
    if (spread) {
      const around: number[] = [];
      for (const n of NEIGHBORS[to]) if (s.board[n]) around.push(n);
      this.addBubbles(side, around, 'spread');
    }
  }

  /** 核弹：合成时向己方最前方的敌人投下核弹；合成结果也是核弹时（小型化）登记 3 发小型核弹 */
  private launchNuke(side: Side, pips: number, resultIsNuclear: boolean): void {
    this.nuke(side, pips, 1, false);
    if (resultIsNuclear && this.traitOn(side, 'nuclear')) {
      for (let k = 1; k <= MINIMIZE_COUNT; k++) this.miniNukes.push({ side, t: MINIMIZE_INTERVAL * k, pips });
    }
  }

  /**
   * 核弹爆炸：以己方最前方的敌人为中心，范围内的普通、快速、大型怪与幽灵即死（SP × 1.5，不送幽灵），
   * 首领按「最大生命 × 核弹伤害 × 点数」受伤；ratio 是威力与范围的比例（小型核弹取 50%，只即死普通与快速怪）。
   */
  nuke(side: Side, pips: number, ratio: number, mini: boolean): void {
    const list = this.enemiesOn(side);
    if (!list.length) return;
    let center = list[0];
    for (const e of list) if (e.dist > center.dist) center = e;
    const radius = ((NUKE_RADIUS * this.statOf(side, 'nuclear', 'nukeRange')) / 100) * ratio;
    const pct = (this.statOf(side, 'nuclear', 'nukeDmg') / 100) * ratio;
    let kills = 0;
    for (const e of list) {
      if (e.dead || pathDistance(e.dist, center.dist) > radius) continue;
      const insta = mini ? e.kind === 'common' || e.kind === 'speed' : e.kind !== 'boss';
      if (insta) {
        kills++;
        this.kill(e, side, false, false, NUKE_SP_MULT);
      } else {
        this.damage(e, e.maxHp * pct * pips, side);
      }
    }
    this.emit({ t: 'nuke', side, dist: center.dist, radius, mini, kills });
  }

  /** 小型化：到时发射一枚小型核弹（威力与范围都是正常核弹的 50%） */
  private updateMiniNukes(dt: number): void {
    if (!this.miniNukes.length) return;
    const left: { side: Side; t: number; pips: number }[] = [];
    for (const k of this.miniNukes) {
      k.t -= dt;
      if (k.t > 0) {
        left.push(k);
        continue;
      }
      this.nuke(k.side, k.pips, MINIMIZE_RATIO, true);
    }
    this.miniNukes = left;
  }

  /** 沙云骰参与合成：在对手最前面的怪物附近放 N 朵沙云（N = 合成结果点数） */
  private sandCloudBurst(side: Side, pips: number): void {
    const target = this.other(side);
    for (let k = 0; k < pips; k++) this.placeSandCloud(side, target, SAND_CLOUD_RADIUS_BIG);
  }

  /** 沙云：以 target 侧最前面的怪物为中心放一朵；该侧没有怪物时返回 false */
  placeSandCloud(side: Side, target: Side, radius: number): boolean {
    const list = this.enemiesOn(target);
    if (!list.length) return false;
    let front = list[0];
    for (const e of list) if (e.dist > front.dist) front = e;
    const s = this.sides[side];
    const reduce = SAND_CLOUD_REDUCE + SAND_CLOUD_PER_POWER * ((s.levels.sand ?? 1) - 1);
    this.sandClouds.push({
      id: this.nextId++,
      side: target,
      dist: wrapDist(front.dist + this.rng.range(-radius, radius)),
      t: this.statOf(side, 'sand', 'sandDur'),
      radius,
      reduce,
    });
    return true;
  }

  /** 流沙：在己方路径的随机位置铺一块 */
  placeSand(side: Side): void {
    this.sands.push({
      id: this.nextId++,
      side,
      dist: this.rng.range(0, PATH_LENGTH),
      t: this.statOf(side, 'sand', 'sandDur'),
      slow: this.statOf(side, 'sand', 'sandSlow'),
    });
  }

  /** 蝴蝶效应：己方任意两枚骰子合成时，己方场上所有台风骰进入二阶段 */
  private butterfly(side: Side): void {
    const s = this.sides[side];
    const dur = this.statOf(side, 'typhoon', 'phase2');
    for (let i = 0; i < SLOTS; i++) {
      const d = s.board[i];
      if (!d || d.type !== 'typhoon') continue;
      d.phase = 2;
      d.phaseT = dur;
      this.emit({ t: 'typhoon', side, slot: i, phase: 2 });
    }
  }

  /** 地雷：切换「安装 / 移动」模式（免费、即时，对本方所有地雷骰生效） */
  toggleMineMode(side: Side): boolean {
    if (this.winner !== null) return false;
    const s = this.sides[side];
    s.mineMove = !s.mineMove;
    this.emit({ t: 'mineMode', side, move: s.mineMove });
    return true;
  }

  /** 地雷：给一枚地雷骰安装工厂；落点上有怪物时不安装并立即爆炸 */
  private installFactory(side: Side, d: Die): void {
    const dist = this.rng.range(0, PATH_LENGTH);
    if (this.enemiesOn(side).some((e) => pathDistance(e.dist, dist) <= MINE_RADIUS)) {
      d.factoryT = this.statOf(side, 'landmine', 'layCd');
      this.explodeFactory(side, dist);
      return;
    }
    this.factories.push({ id: this.nextId++, side, dieId: d.id, dist, t: this.statOf(side, 'landmine', 'layCd') });
  }

  /** 地雷：工厂在 dist 处埋一颗地雷；落点上有怪物时立即爆炸 */
  private layMine(side: Side, dist: number): void {
    const pct = this.statOf(side, 'landmine', 'mineDmg') / 100;
    const hit = this.enemiesOn(side).find((e) => pathDistance(e.dist, dist) <= MINE_RADIUS);
    if (hit) {
      this.damage(hit, Math.max(MINE_MIN_DMG, hit.hp * pct), side);
      this.emit({ t: 'mine', side, dist, factory: false, count: 1 });
      return;
    }
    this.mines.push({ id: this.nextId++, side, dist, t: this.statOf(side, 'landmine', 'mineDur'), pct });
  }

  /** 地雷工厂爆炸：半径 2 格内的怪物各受「已损失生命 × 工厂伤害」的伤害，最低 800 */
  private explodeFactory(side: Side, dist: number): void {
    const pct = this.statOf(side, 'landmine', 'factoryDmg') / 100;
    let count = 0;
    for (const e of this.enemiesOn(side)) {
      if (pathDistance(e.dist, dist) > FACTORY_RADIUS) continue;
      count++;
      this.damage(e, Math.max(MINE_MIN_DMG, (e.maxHp - e.hp) * pct), side);
    }
    this.emit({ t: 'mine', side, dist, factory: true, count });
  }

  /**
   * 地雷工厂与地雷：工厂随地雷骰出现 / 消失；安装模式下工厂定期埋雷，
   * 移动模式下已有工厂向入口移动，碰到怪物即爆炸，到入口则消失。
   */
  private updateMines(dt: number): void {
    if (this.factories.length) {
      this.factories = this.factories.filter((f) =>
        this.sides[f.side].board.some((d) => d !== null && d.id === f.dieId && d.type === 'landmine'),
      );
    }
    for (const s of this.sides) {
      if (s.mineMove) continue;
      for (let i = 0; i < SLOTS; i++) {
        const d = s.board[i];
        if (!d || d.type !== 'landmine') continue;
        if (d.factoryT > 0) {
          d.factoryT = Math.max(0, d.factoryT - dt);
          continue;
        }
        if (!this.factories.some((f) => f.dieId === d.id)) this.installFactory(s.index, d);
      }
    }
    if (!this.factories.length) return;
    const keep: Factory[] = [];
    for (const f of this.factories) {
      if (this.sides[f.side].mineMove) {
        f.dist -= FACTORY_SPEED * dt;
        if (f.dist <= 0) continue;
        if (this.enemiesOn(f.side).some((e) => pathDistance(e.dist, f.dist) <= MINE_RADIUS)) {
          this.explodeFactory(f.side, f.dist);
          continue;
        }
      } else {
        f.t -= dt;
        if (f.t <= 0) {
          f.t += this.statOf(f.side, 'landmine', 'layCd');
          this.layMine(f.side, wrapDist(f.dist + this.rng.range(-MINE_SPREAD, MINE_SPREAD)));
        }
      }
      keep.push(f);
    }
    this.factories = keep;
  }

  // ———————————————————————— v1.6 传说骰子 ————————————————————————

  /** 护盾：怪物是否被前方的护盾挡住（护盾后方 SHIELD_STOP 格内不能前进） */
  private blockedByShield(e: Enemy): boolean {
    for (const sh of this.shields) {
      if (sh.side !== e.side) continue;
      const gap = sh.dist - e.dist;
      if (gap > 0 && gap <= SHIELD_STOP) return true;
    }
    return false;
  }

  /** 护盾：给一枚护盾骰在己方最前面的怪物前方立起护盾；己方路径上没有怪物时返回 false */
  installShield(side: Side, d: Die): boolean {
    const list = this.enemiesOn(side);
    if (!list.length) return false;
    let front = list[0];
    for (const e of list) if (e.dist > front.dist) front = e;
    const dur = this.statOf(side, 'shield', 'shieldDur') * (this.traitOn(side, 'shield') ? ELECTRIC_SHIELD_DURATION : 1);
    // 同一枚骰子只保留一面护盾
    this.shields = this.shields.filter((s) => s.dieId !== d.id);
    const sh: Shield = {
      id: this.nextId++,
      side,
      dieId: d.id,
      dist: Math.min(PATH_LENGTH, front.dist + SHIELD_AHEAD),
      t: dur,
      shockT: ELECTRIC_SHIELD_INTERVAL,
    };
    this.shields.push(sh);
    this.emit({ t: 'shield', side, dist: sh.dist, dur });
    return true;
  }

  /** 护盾：随骰子消失而消失；电击护盾特性下每秒电击相邻的怪物 */
  private updateShields(dt: number): void {
    if (!this.shields.length) return;
    const alive = (sh: Shield): boolean =>
      this.sides[sh.side].board.some((d) => d !== null && d.id === sh.dieId && d.type === 'shield');
    if (this.shields.some((sh) => !alive(sh))) this.shields = this.shields.filter(alive);
    for (const sh of this.shields) {
      sh.t -= dt;
      if (!this.traitOn(sh.side, 'shield')) continue;
      sh.shockT -= dt;
      if (sh.shockT > 0) continue;
      sh.shockT += ELECTRIC_SHIELD_INTERVAL;
      let count = 0;
      for (const e of this.enemiesOn(sh.side)) {
        if (pathDistance(e.dist, sh.dist) > SHIELD_SHOCK_RANGE) continue;
        const lost = e.maxHp - e.hp;
        if (lost <= 0) continue;
        count++;
        this.damage(e, lost * ELECTRIC_SHIELD_PCT, sh.side);
      }
      if (count > 0) this.emit({ t: 'shieldShock', side: sh.side, dist: sh.dist, count });
    }
    if (this.shields.some((sh) => sh.t <= 0)) this.shields = this.shields.filter((sh) => sh.t > 0);
  }

  /** 美杜莎：石化己方场上的所有怪物并按其当前生命造成伤害；两项都随场上美杜莎总点数提高，合成触发时石化时间翻倍 */
  castMedusa(side: Side, merge: boolean): void {
    let dots = 0;
    for (const d of this.sides[side].board) if (d && d.type === 'medusa') dots += d.pips;
    if (dots <= 0) return;
    const dur = this.statOf(side, 'medusa', 'medusaDur') * dots * (merge ? MEDUSA_MERGE_MULT : 1);
    const pct = (this.statOf(side, 'medusa', 'medusaDmg') / 100) * dots;
    let count = 0;
    for (const e of this.enemiesOn(side)) {
      count++;
      e.frozen = Math.max(e.frozen, dur);
      e.stone = Math.max(e.stone, dur);
      this.damage(e, e.hp * pct, side);
    }
    this.emit({ t: 'medusa', side, dur, count, dots, merge });
  }

  /** 海啸：召唤或合成时从路径终点卷出一道海啸，速度与碰撞次数随点数与强化提高 */
  launchTsunami(side: Side, slot: number, pips: number): void {
    const w: Tsunami = {
      id: this.nextId++,
      side,
      slot,
      dist: PATH_LENGTH,
      speed: TSUNAMI_SPEED * (1 + TSUNAMI_SPEED_PER_PIP * Math.max(0, pips - 1)),
      hits: Math.round(this.statOf(side, 'tsunami', 'tsunamiHits')),
      pushed: [],
    };
    this.tsunamis.push(w);
    this.emit({ t: 'tsunami', side, slot, id: w.id });
  }

  /** 海啸：向入口移动；碰到的怪物各受一次伤害并被推回，碰撞次数用完或到达入口后消失 */
  private updateTsunamis(dt: number): void {
    if (!this.tsunamis.length) return;
    const keep: Tsunami[] = [];
    for (const w of this.tsunamis) {
      const from = w.dist;
      w.dist = Math.max(0, w.dist - w.speed * dt);
      const pctLost = this.statOf(w.side, 'tsunami', 'tsunamiLost') / 100;
      const pctCur = this.statOf(w.side, 'tsunami', 'tsunamiCur') / 100;
      for (const e of this.enemiesOn(w.side)) {
        if (w.hits <= 0) break;
        if (e.dist > from + TSUNAMI_REACH || e.dist < w.dist - TSUNAMI_REACH) continue;
        let times = 0;
        for (const id of w.pushed) if (id === e.id) times++;
        if (times >= TSUNAMI_MAX_PUSH) continue;
        w.pushed.push(e.id);
        w.hits -= 1;
        this.damage(e, Math.max((e.maxHp - e.hp) * pctLost, e.hp * pctCur), w.side);
        if (!e.dead) e.dist = Math.max(0, e.dist - TSUNAMI_PUSH);
        this.emit({ t: 'tsunamiHit', side: w.side, id: w.id, target: e.id, left: w.hits });
      }
      if (w.hits > 0 && w.dist > 0) keep.push(w);
    }
    this.tsunamis = keep;
  }

  // ———————————————————————— 经济与生命 ————————————————————————

  addSp(side: Side, amount: number, why: string): void {
    if (amount <= 0) return;
    const s = this.sides[side];
    s.sp += Math.round(amount);
    this.emit({ t: 'sp', side, amount: Math.round(amount), why });
  }

  loseHearts(side: Side, n: number): void {
    const s = this.sides[side];
    s.hearts = Math.max(0, s.hearts - n);
    if (s.hearts <= 0 && this.winner === null) this.finish(this.other(side));
  }

  private finish(winner: Side): void {
    this.winner = winner;
    this.emit({ t: 'end', winner });
  }

  // ———————————————————————— 敌人 ————————————————————————

  spawnEnemy(spec: SpawnSpec): Enemy {
    const e: Enemy = {
      id: this.nextId++,
      kind: spec.kind,
      boss: spec.boss ?? null,
      side: spec.side,
      dist: spec.dist,
      hp: Math.max(1, Math.round(spec.hp)),
      maxHp: Math.max(1, Math.round(spec.maxHp ?? spec.hp)),
      speed: spec.speed,
      sent: spec.sent ?? false,
      mini: spec.mini ?? false,
      berserk: spec.berserk ?? false,
      splitGen: spec.splitGen ?? 0,
      frost: 0,
      frostVal: 0,
      frostT: 0,
      bliz: 0,
      blizVal: 0,
      blizVuln: 0,
      blizT: 0,
      snow: 0,
      snowVal: 0,
      poison: 0,
      poisonT: 0,
      poisonTick: 1,
      crack: 0,
      crackVal: 0,
      locked: 0,
      lockImmune: false,
      frozen: 0,
      infect: spec.infect ?? false,
      gasDmg: spec.gasDmg ?? 0,
      absorb: 0,
      absorbT: 0,
      absorbCd: 0,
      absorbTotal: 0,
      shieldT: 0,
      cloud: false,
      sand: 0,
      sandCloud: 0,
      stone: 0,
      castT: 2,
      castIndex: 0,
      dead: false,
    };
    this.enemies.push(e);
    this.emit({ t: 'spawn', id: e.id, side: e.side, kind: e.kind, boss: e.boss });
    return e;
  }

  /** 对敌人造成伤害；返回实际扣血量。homeRun 表示这一击来自重击 */
  damage(e: Enemy, amount: number, by: Side, crit = false, homeRun = false): number {
    if (e.dead || amount <= 0) return 0;
    let a = amount;
    if (e.cloud) a *= 0.5;
    if (e.sandCloud > 0) a *= 1 - e.sandCloud;
    if (e.crack > 0) a *= 1 + e.crackVal * e.crack;
    if (e.bliz > 0) a *= 1 + e.blizVuln * e.bliz;
    if (e.shieldT > 0) a *= 0.5;
    const dealt = Math.max(1, Math.round(a));
    e.hp -= dealt;
    const s = this.sides[by];
    s.damage += dealt;
    if (dealt > s.bestHit) s.bestHit = dealt;
    this.emit({ t: 'hit', side: by, target: e.id, amount: dealt, crit, heal: false });
    if (e.hp <= 0) this.kill(e, by, false, homeRun);
    else this.deadlyGround(e, by);
    return dealt;
  }

  /** 致命地带：地带内的怪物受伤时按概率即死（对首领与大型怪无效） */
  private deadlyGround(e: Enemy, by: Side): void {
    const chance = this.sides[by].deadly;
    if (chance <= 0 || e.kind === 'boss' || e.kind === 'big') return;
    if (e.dist < PATH_LENGTH * DEADLY_ZONE_FROM || e.dist > PATH_LENGTH * DEADLY_ZONE_TO) return;
    if (this.rng.chance(Math.min(1, chance))) this.kill(e, by, true);
  }

  /** 雪球：满 4 层时爆炸，冻结自身与周围敌人；被冻结且未满层的敌人 +1 层，可连锁爆炸 */
  snowExplode(side: Side, center: Enemy): void {
    const queue: Enemy[] = [center];
    const seen = new Set<number>();
    while (queue.length) {
      const e = queue.shift() as Enemy;
      if (e.dead || seen.has(e.id)) continue;
      seen.add(e.id);
      this.emit({ t: 'snowBoom', side, id: e.id });
      e.snow = 0;
      e.frozen = Math.max(e.frozen, SNOW_FREEZE);
      for (const o of this.enemiesOn(side)) {
        if (o === e || o.dead) continue;
        if (pathDistance(o.dist, e.dist) > SPLASH_RADIUS) continue;
        o.frozen = Math.max(o.frozen, SNOW_FREEZE);
        if (o.snow < MAX_SNOW_STACKS) {
          o.snow += 1;
          o.snowVal = Math.max(o.snowVal, e.snowVal);
          if (o.snow >= MAX_SNOW_STACKS) queue.push(o);
        }
      }
    }
  }

  heal(e: Enemy, amount: number, by: Side): void {
    if (e.dead || amount <= 0) return;
    const healed = Math.min(e.maxHp - e.hp, Math.round(amount));
    if (healed <= 0) return;
    e.hp += healed;
    this.emit({ t: 'hit', side: by, target: e.id, amount: healed, crit: false, heal: true });
  }

  /** insta：即死击杀；homeRun：被重击击飞（纯表现，不改规则）；spMult：击杀 SP 的额外倍率（核弹 1.5） */
  kill(e: Enemy, by: Side, insta = false, homeRun = false, spMult = 1): void {
    if (e.dead) return;
    e.dead = true;
    e.hp = 0;
    const s = this.sides[by];
    s.kills++;
    let gain = this.spPerKill(by);
    if (e.kind === 'boss') gain *= BOSS_SP_MULT * (e.mini ? 0.5 : 1);
    if (e.kind === 'ghost') {
      // 幽灵不给 SP；双方卡组都含死亡且被即死击杀时给普通敌人的 30%
      const both = this.sides[0].deck.includes('death') && this.sides[1].deck.includes('death');
      gain = insta && both ? gain * 0.3 : 0;
    } else if (insta) gain *= 1.5;
    else gain *= spMult;
    this.emit({ t: 'kill', id: e.id, side: e.side, by, kind: e.kind, boss: e.boss, homeRun, insta });
    this.addSp(by, gain, 'kill');

    // 击杀的怪出现在对手场地（只传送一次）
    if (e.kind !== 'boss' && !e.sent) {
      const other = this.other(e.side);
      this.spawnEnemy({
        kind: e.kind,
        side: other,
        hp: e.maxHp,
        speed: e.speed,
        dist: 0,
        sent: true,
        infect: e.infect,
        gasDmg: e.gasDmg,
      });
    }
    // 即死：向对手额外送出一只幽灵
    if (insta) {
      this.spawnEnemy({
        kind: 'ghost',
        side: this.other(e.side),
        hp: e.maxHp * HP_GHOST,
        speed: this.mobSpeed('ghost', s.wave.wave),
        dist: 0,
        sent: true,
      });
    }
    if (e.infect && e.gasDmg > 0) {
      this.toxins.push({ id: this.nextId++, side: e.side, dist: e.dist, t: TOXIN_DURATION, dps: e.gasDmg, tick: 0.2 });
    }
    if (e.absorbTotal > 0) this.addSp(by, e.absorbTotal * 0.5, 'absorb');
    if (e.kind === 'boss') {
      s.bossesDefeated++;
      onBossDeath(this, e, by);
    }
  }

  // ———————————————————————— 波次 ————————————————————————

  private startWave(s: SideState, wave: number): void {
    const duration = waveDuration(wave);
    const extras: WaveState['extras'] = [];
    if (wave >= 3) {
      const bigs = wave >= BERSERK_WAVE ? Math.min(5, 1 + Math.floor((wave - BERSERK_WAVE) / 2)) : 1;
      for (let i = 0; i < bigs; i++) extras.push({ at: duration * this.rng.range(0.25, 0.8), kind: 'big' });
      if (wave >= BERSERK_WAVE) extras.push({ at: duration * this.rng.range(0.3, 0.7), kind: 'speed' });
    }
    extras.sort((a, b) => a.at - b.at);
    s.wave = { wave, phase: 'mob', t: 0, duration, spawnEnd: duration * SPAWN_WINDOW, spawnT: 1, extras, bossId: null };
    this.emit({ t: 'wave', side: s.index, wave, phase: 'mob' });
  }

  private spawnMob(s: SideState, kind?: EnemyKind): void {
    const wave = s.wave.wave;
    if (!kind) kind = this.rng.chance(Math.min(0.35, 0.08 + 0.03 * wave)) ? 'speed' : 'common';
    const mult = kind === 'speed' ? HP_FAST : kind === 'big' ? HP_BIG : 1;
    this.spawnEnemy({ kind, side: s.index, hp: mobHp(wave) * mult, speed: this.mobSpeed(kind, wave), dist: 0 });
  }

  private updateWave(s: SideState, dt: number): void {
    const w = s.wave;
    w.t += dt;
    if (w.phase === 'mob') {
      if (w.t < w.spawnEnd) {
        w.spawnT -= dt;
        while (w.spawnT <= 0) {
          this.spawnMob(s);
          w.spawnT += spawnInterval(w.wave);
        }
      }
      while (w.extras.length && w.t >= w.extras[0].at) {
        const extra = w.extras.shift() as { at: number; kind: EnemyKind };
        this.spawnMob(s, extra.kind);
      }
      let mobs = 0;
      for (const e of this.enemies) if (!e.dead && e.side === s.index && e.kind !== 'boss') mobs++;
      const cleared = w.t >= w.spawnEnd && mobs === 0;
      if (w.t >= w.duration || cleared) {
        w.phase = 'boss';
        w.t = 0;
        this.emit({ t: 'wave', side: s.index, wave: w.wave, phase: 'boss' });
      }
      return;
    }
    if (w.bossId === null) {
      if (w.t >= BOSS_ENTER_DELAY) {
        w.bossId = spawnBoss(this, s);
      }
      return;
    }
    let alive = false;
    for (const e of this.enemies) if (e.id === w.bossId && !e.dead) alive = true;
    if (!alive) {
      // 本波结束：解除沉默，进入下一波
      for (const d of s.board) if (d && d.silence > 0) d.silence = 0;
      this.startWave(s, w.wave + 1);
    }
  }

  // ———————————————————————— 每步更新 ————————————————————————

  step(dt: number = SIM_DT): void {
    if (this.winner !== null) return;
    this.time += dt;
    for (const s of this.sides) this.updateWave(s, dt);
    for (const s of this.sides) updateBoard(this, s, dt);
    this.updateStrikes(dt);
    this.updateEnemies(dt);
    this.updateMiniNukes(dt);
    this.updateMines(dt);
    this.updateShields(dt);
    this.updateTsunamis(dt);
    this.updateFields(dt);
    for (const s of this.sides) updateBosses(this, s, dt);
    this.updateSuddenDeath(dt);
    this.updateAi(dt);
    let dead = false;
    for (const e of this.enemies) if (e.dead) dead = true;
    if (dead) this.enemies = this.enemies.filter((e) => !e.dead);
  }

  /** 敌人当前的移动速度（格/秒），已计入冰霜、暴风雪、流沙减速与定身 */
  enemySpeed(e: Enemy): number {
    const ice = Math.min(MAX_SLOW, e.frost * e.frostVal);
    const snow = Math.min(MAX_SLOW, e.snow * e.snowVal);
    const bliz = Math.min(MAX_BLIZZARD_SLOW, e.bliz * e.blizVal);
    // 流沙：流沙之间相加后再与冰霜、暴风雪相加；有流沙参与时合计上限 80%，否则仍是 90%
    let slow = Math.min(e.sand > 0 ? MAX_SAND_SLOW : MAX_BLIZZARD_SLOW, ice + snow + bliz + e.sand);
    if (e.kind === 'speed') slow *= 0.5;
    if (e.locked > 0 || e.frozen > 0) return 0;
    // 护盾：护盾后方的怪物不能前进
    if (this.blockedByShield(e)) return 0;
    // 急流：对手场上的急流让这只怪物移速提高（合计上限 +1000%）
    return e.speed * (1 - slow) * (1 + this.flowUp(this.other(e.side)));
  }

  private updateEnemies(dt: number): void {
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.frostT > 0) {
        e.frostT -= dt;
        if (e.frostT <= 0) e.frost = 0;
      }
      if (e.blizT > 0) {
        e.blizT -= dt;
        if (e.blizT <= 0) e.bliz = 0;
      }
      if (e.locked > 0) e.locked -= dt;
      if (e.frozen > 0) e.frozen -= dt;
      if (e.stone > 0) e.stone -= dt;
      if (e.shieldT > 0) e.shieldT -= dt;
      if (e.poisonT > 0) {
        e.poisonT -= dt;
        e.poisonTick -= dt;
        if (e.poisonTick <= 0) {
          e.poisonTick += 1;
          this.damage(e, e.poison, e.side);
          if (e.dead) continue;
        }
        if (e.poisonT <= 0) e.poison = 0;
      }
      if (e.absorb > 0.5) {
        e.absorbT -= dt;
        if (e.absorbT <= 0) {
          e.absorbT += e.absorbCd;
          this.addSp(e.side, e.absorb, 'absorb');
          e.absorbTotal += e.absorb;
          e.absorb *= 0.7;
        }
      }
      e.dist += this.enemySpeed(e) * dt;
      if (e.dist >= PATH_LENGTH) this.leak(e);
    }
  }

  private leak(e: Enemy): void {
    e.dead = true;
    const cost = e.kind === 'boss' || e.kind === 'big' ? 2 : 1;
    const s = this.sides[e.side];
    s.leaks++;
    this.emit({ t: 'leak', side: e.side, id: e.id, hearts: Math.max(0, s.hearts - cost), cost, kind: e.kind });
    this.loseHearts(e.side, cost);
  }

  private updateFields(dt: number): void {
    // 云：标记云下的敌人
    for (const e of this.enemies) e.cloud = false;
    for (const c of this.clouds) {
      c.t -= dt;
      for (const e of this.enemies) {
        if (!e.dead && e.side === c.side && Math.abs(e.dist - c.dist) <= CLOUD_RADIUS) e.cloud = true;
      }
    }
    if (this.clouds.some((c) => c.t <= 0)) this.clouds = this.clouds.filter((c) => c.t > 0);

    // 流沙与沙云：每步重新统计每只怪物脚下的减速与减伤
    for (const e of this.enemies) {
      e.sand = 0;
      e.sandCloud = 0;
    }
    for (const s of this.sands) {
      s.t -= dt;
      for (const e of this.enemies) {
        if (!e.dead && e.side === s.side && pathDistance(e.dist, s.dist) <= SAND_RADIUS) e.sand += s.slow;
      }
    }
    if (this.sands.some((s) => s.t <= 0)) this.sands = this.sands.filter((s) => s.t > 0);
    for (const c of this.sandClouds) {
      c.t -= dt;
      for (const e of this.enemies) {
        if (!e.dead && e.side === c.side && pathDistance(e.dist, c.dist) <= c.radius) {
          e.sandCloud = Math.min(SAND_CLOUD_MAX, e.sandCloud + c.reduce);
        }
      }
    }
    if (this.sandClouds.some((c) => c.t <= 0)) this.sandClouds = this.sandClouds.filter((c) => c.t > 0);

    // 荆棘陷阱：每个敌人经过时只受一次伤害
    for (const t of this.traps) {
      t.t -= dt;
      for (const e of this.enemies) {
        if (e.dead || e.side !== t.side || t.hit.indexOf(e.id) >= 0) continue;
        if (Math.abs(e.dist - t.dist) <= TRAP_RADIUS) {
          t.hit.push(e.id);
          this.damage(e, t.dmg, t.side);
        }
      }
    }
    if (this.traps.some((t) => t.t <= 0)) this.traps = this.traps.filter((t) => t.t > 0);

    // 毒雾：每秒结算一次
    for (const x of this.toxins) {
      x.t -= dt;
      x.tick -= dt;
      if (x.tick <= 0) {
        x.tick += 1;
        for (const e of this.enemies) {
          if (e.dead || e.side !== x.side) continue;
          if (Math.abs(e.dist - x.dist) <= TOXIN_RADIUS) this.damage(e, x.dps, x.side);
        }
      }
    }
    if (this.toxins.some((x) => x.t <= 0)) this.toxins = this.toxins.filter((x) => x.t > 0);

    // 滚石：从终点滚向起点，扫过的敌人各受一次伤害与眩晕判定（首领不会被眩晕）
    for (const r of this.boulders) {
      const from = r.dist;
      r.dist = Math.max(0, r.dist - ROCK_SPEED * dt);
      for (const e of this.enemies) {
        if (e.dead || e.side !== r.side || r.hit.indexOf(e.id) >= 0) continue;
        if (e.dist <= from && e.dist >= r.dist) {
          r.hit.push(e.id);
          this.damage(e, r.dmg, r.side);
          if (!e.dead && e.kind !== 'boss' && this.rng.chance(r.stunChance)) e.frozen = Math.max(e.frozen, ROCK_STUN);
        }
      }
    }
    if (this.boulders.some((r) => r.dist <= 0)) this.boulders = this.boulders.filter((r) => r.dist > 0);

    // 地雷：踩中（半径 0.5 格）即爆炸，对该怪物造成「当前生命 × 地雷伤害」的伤害，最低 800；每颗只触发一次
    for (const m of this.mines) {
      m.t -= dt;
      for (const e of this.enemies) {
        if (e.dead || e.side !== m.side || pathDistance(e.dist, m.dist) > MINE_RADIUS) continue;
        m.t = 0;
        this.damage(e, Math.max(MINE_MIN_DMG, e.hp * m.pct), m.side);
        this.emit({ t: 'mine', side: m.side, dist: m.dist, factory: false, count: 1 });
        break;
      }
    }
    if (this.mines.some((m) => m.t <= 0)) this.mines = this.mines.filter((m) => m.t > 0);

    // 陨石：锁定期间骰子被合成或变形则落空；落地时泡泡可以抵消
    for (const m of this.meteors) {
      m.t -= dt;
      if (m.t > 0) continue;
      const d = this.sides[m.side].board[m.slot];
      if (d && d.id === m.dieId && !this.bubbleBlock(m.side, m.slot)) this.removeDie(m.side, m.slot, 'meteor');
    }
    if (this.meteors.some((m) => m.t <= 0)) this.meteors = this.meteors.filter((m) => m.t > 0);

    // 激光：光束从 from 匀速扫到路径起点，扫到的敌人各受一次伤害
    for (const l of this.lasers) {
      l.t += dt;
      const head = l.from * (1 - Math.min(1, l.t / l.dur));
      for (const e of this.enemies) {
        if (e.dead || e.side !== l.side || l.hit.indexOf(e.id) >= 0) continue;
        if (e.dist <= l.from && e.dist >= head) {
          l.hit.push(e.id);
          this.damage(e, l.dmg, l.side);
        }
      }
    }
    if (this.lasers.some((l) => l.t >= l.dur)) this.lasers = this.lasers.filter((l) => l.t < l.dur);
  }

  private updateSuddenDeath(dt: number): void {
    if (this.winner !== null) return;
    if (!this.suddenOn) {
      if (this.sides[0].wave.wave > SUDDEN_DEATH_AFTER || this.sides[1].wave.wave > SUDDEN_DEATH_AFTER) {
        this.suddenOn = true;
        this.suddenT = SUDDEN_DEATH_INTERVAL;
        this.emit({ t: 'toast', side: 0, text: '终局：双方每 30 秒各失去 1 心' });
      }
      return;
    }
    this.suddenT -= dt;
    if (this.suddenT <= 0) {
      this.suddenT += SUDDEN_DEATH_INTERVAL;
      for (const s of this.sides) {
        this.emit({ t: 'leak', side: s.index, id: -1, hearts: Math.max(0, s.hearts - 1), cost: 1, kind: 'common' });
        this.loseHearts(s.index, 1);
        if (this.winner !== null) return;
      }
    }
  }

  private updateAi(dt: number): void {
    for (let i = 0; i < 2; i++) {
      if (!this.aiOn[i] || this.winner !== null) continue;
      this.aiTimer[i] -= dt;
      if (this.aiTimer[i] > 0) continue;
      this.aiTimer[i] += this.aiProfile[i].interval * this.rng.range(0.85, 1.15);
      aiThink(this, i as Side, this.aiProfile[i]);
    }
  }
}

