// 对局状态机与固定步长模拟。规则核心不依赖 DOM 与 three.js，可以在 Node 里直接跑。
import {
  BASE_CRIT, BASE_CRIT_DMG, BERSERK_CD, BERSERK_HP, BERSERK_WAVE, BOSS_ENTER_DELAY,
  BOSS_HP_REMAIN, BOSS_SP_MULT, CLOUD_DURATION, CLOUD_RADIUS, DEATH_WAVE, DEATH_WAVE_BOSS_CD, DEATH_WAVE_SPEED,
  HEARTS, HP_BIG, HP_FAST, HP_GHOST, MAX_CRACK_STACKS, MAX_PIPS, MAX_POWER, PATH_LENGTH, POWER_COSTS,
  SIM_DT, SLOTS, SPAWN_WINDOW, SPEED_BIG, SPEED_BOSS, SPEED_COMMON, SPEED_FAST, SPEED_GHOST, SP_KILL_BASE,
  SP_KILL_BERSERK, SP_KILL_MAX, SP_KILL_STEP, START_SP, SUDDEN_DEATH_AFTER, SUDDEN_DEATH_INTERVAL, TOXIN_DURATION,
  TOXIN_RADIUS, TRAP_RADIUS, TUNING, mobHp, spawnInterval, summonCost, waveDuration,
} from '../core/balance';
import { critContribution } from '../core/classData';
import { DICE, START_CLASS } from '../core/diceData';
import { AI_PROFILES, BOSS_POOLS } from '../core/enemyData';
import type { AiProfile } from '../core/enemyData';
import { Rng } from '../core/rng';
import { BossId, DiceId, Difficulty, EnemyKind, Side } from '../core/types';
import { aiThink } from './ai';
import { onBossDeath, spawnBoss, updateBosses } from './bosses';
import { updateBoard } from './combat';

export interface Die {
  id: number;
  type: DiceId;
  pips: number;
  /** 距离下一次出手的剩余时间 */
  cd: number;
  /** 周期技能计时（矿工、荆棘、暴风雪、阵风、成长） */
  cycle: number;
  grow: number;
  gust: number;
  gustCd: number;
  /** 剩余沉默时间 */
  silence: number;
  hacked: boolean;
  /** 引力标记倒计时；0 表示没有 */
  gravity: number;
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
  blizT: number;
  poison: number;
  poisonT: number;
  poisonTick: number;
  crack: number;
  crackVal: number;
  locked: number;
  lockImmune: boolean;
  infect: boolean;
  gasDmg: number;
  absorb: number;
  absorbT: number;
  absorbCd: number;
  absorbTotal: number;
  shieldT: number;
  cloud: boolean;
  castT: number;
  castIndex: number;
  dead: boolean;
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
  | { t: 'summon'; side: Side; slot: number; die: DiceId; pips: number }
  | { t: 'merge'; side: Side; from: number; to: number; die: DiceId; pips: number }
  | { t: 'transform'; side: Side; slot: number; die: DiceId; pips: number; why: string }
  | { t: 'destroy'; side: Side; slot: number; why: string }
  | { t: 'pips'; side: Side; slot: number; pips: number; delta: number }
  | { t: 'power'; side: Side; die: DiceId; level: number }
  | { t: 'sp'; side: Side; amount: number; why: string }
  | { t: 'attack'; side: Side; slot: number; target: number; kind: DiceId }
  | { t: 'hit'; side: Side; target: number; amount: number; crit: boolean; heal: boolean }
  | { t: 'spawn'; id: number; side: Side; kind: EnemyKind; boss: BossId | null }
  | { t: 'kill'; id: number; side: Side; by: Side; kind: EnemyKind; boss: BossId | null }
  | { t: 'leak'; side: Side; id: number; hearts: number; cost: number; kind: EnemyKind }
  | { t: 'wave'; side: Side; wave: number; phase: 'mob' | 'boss' }
  | { t: 'bossSkill'; side: Side; boss: BossId | 'assassin'; skill: string; slots: number[] }
  | { t: 'meteor'; side: Side; slot: number; delay: number }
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
      summons: 0,
      powers: 0,
      damage: 0,
      leaks: 0,
      bestHit: 0,
      cacheVersion: 0,
      light: new Array(SLOTS).fill(0),
      hell: new Array(SLOTS).fill(0),
      gear: new Array(SLOTS).fill(0),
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
    const type = this.rng.pick(s.deck);
    s.sp -= this.summonCost(side);
    s.summonCount++;
    s.summons++;
    s.board[slot] = this.makeDie(side, type, 1);
    this.boardChanged(side);
    this.emit({ t: 'summon', side, slot, die: type, pips: 1 });
    return true;
  }

  canMerge(side: Side, from: number, to: number): boolean {
    const board = this.sides[side].board;
    const a = board[from];
    const b = board[to];
    if (!a || !b || from === to) return false;
    if (a.silence > 0 || b.silence > 0) return false;
    if (a.pips !== b.pips || a.pips >= MAX_PIPS) return false;
    if (a.type === b.type) return true;
    return a.type === 'joker' || b.type === 'joker' || a.type === 'mimic' || b.type === 'mimic';
  }

  merge(side: Side, from: number, to: number): boolean {
    if (this.winner !== null || !this.canMerge(side, from, to)) return false;
    const s = this.sides[side];
    const a = s.board[from] as Die;
    const b = s.board[to] as Die;
    const pips = a.pips + 1;
    let type: DiceId;
    if (a.type === 'joker' && b.type !== 'joker') type = b.type;
    else if (b.type === 'joker' && a.type !== 'joker') type = a.type;
    else type = this.rng.pick(s.deck);

    let sacPips = 0;
    let summon = false;
    let assassinate = false;
    for (const d of [a, b]) {
      if (d.type === 'sacrifice') sacPips += d.pips;
      if (d.type === 'summoner') summon = true;
      if (d.type === 'assassin') assassinate = true;
    }

    s.board[from] = null;
    s.board[to] = this.makeDie(side, type, pips);
    s.merges++;
    this.boardChanged(side);
    this.emit({ t: 'merge', side, from, to, die: type, pips });

    if (sacPips > 0) this.addSp(side, this.statOf(side, 'sacrifice', 'sacSp') * sacPips, 'sacrifice');
    if (summon) this.summonExtra(side, pips);
    if (assassinate) this.assassinate(side);
    return true;
  }

  powerCost(side: Side, type: DiceId): number | null {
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

  makeDie(side: Side, type: DiceId, pips: number): Die {
    return {
      id: this.nextId++,
      type,
      pips,
      cd: 0.25,
      cycle: type === 'mine' || type === 'thorn' || type === 'blizzard' ? 2 : 0,
      grow: type === 'growth' ? this.growTime(side) : 0,
      gust: 0,
      gustCd: type === 'mightywind' ? 3 : 0,
      silence: 0,
      hacked: false,
      gravity: 0,
    };
  }

  growTime(side: Side): number {
    const line = DICE.growth.stats.growDur;
    const cls = this.sides[side].classes.growth;
    return Math.max(3, line.base + (line.perClass ?? 0) * Math.max(0, cls - DICE.growth.startClass));
  }

  /** 改变骰子类型（成长、随机骑士），点数不变；被篡改与引力标记随之解除 */
  transformDie(side: Side, slot: number, type: DiceId, why: string): void {
    const s = this.sides[side];
    const d = s.board[slot];
    if (!d) return;
    d.type = type;
    d.hacked = false;
    d.gravity = 0;
    if (type === 'growth') d.grow = this.growTime(side);
    this.boardChanged(side);
    this.emit({ t: 'transform', side, slot, die: type, pips: d.pips, why });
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
    if (d.pips <= n) {
      this.removeDie(side, slot, why);
    } else {
      d.pips -= n;
      this.boardChanged(side);
      this.emit({ t: 'pips', side, slot, pips: d.pips, delta: -n });
    }
  }

  removeDie(side: Side, slot: number, why: string): void {
    const s = this.sides[side];
    const d = s.board[slot];
    if (!d) return;
    if (d.type === 'sacrifice' && why !== 'merge') this.addSp(side, this.statOf(side, 'sacrifice', 'sacSp') * d.pips, 'sacrifice');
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
    s.board[slot] = this.makeDie(side, type, extraPips);
    this.boardChanged(side);
    this.emit({ t: 'summon', side, slot, die: type, pips: extraPips });
  }

  private assassinate(side: Side): void {
    const target = this.other(side);
    const options: number[] = [];
    const board = this.sides[target].board;
    for (let i = 0; i < SLOTS; i++) if (board[i]) options.push(i);
    if (!options.length) return;
    const slot = this.rng.pick(options);
    this.reducePips(target, slot, 1, 'assassin');
    this.emit({ t: 'bossSkill', side: target, boss: 'assassin', skill: 'assassinate', slots: [slot] });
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
      maxHp: Math.max(1, Math.round(spec.hp)),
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
      blizT: 0,
      poison: 0,
      poisonT: 0,
      poisonTick: 1,
      crack: 0,
      crackVal: 0,
      locked: 0,
      lockImmune: false,
      infect: spec.infect ?? false,
      gasDmg: spec.gasDmg ?? 0,
      absorb: 0,
      absorbT: 0,
      absorbCd: 0,
      absorbTotal: 0,
      shieldT: 0,
      cloud: false,
      castT: 2,
      castIndex: 0,
      dead: false,
    };
    this.enemies.push(e);
    this.emit({ t: 'spawn', id: e.id, side: e.side, kind: e.kind, boss: e.boss });
    return e;
  }

  /** 对敌人造成伤害；返回实际扣血量 */
  damage(e: Enemy, amount: number, by: Side, crit = false): number {
    if (e.dead || amount <= 0) return 0;
    let a = amount;
    if (e.cloud) a *= 0.5;
    if (e.crack > 0) a *= 1 + e.crackVal * e.crack;
    if (e.shieldT > 0) a *= 0.5;
    const dealt = Math.max(1, Math.round(a));
    e.hp -= dealt;
    const s = this.sides[by];
    s.damage += dealt;
    if (dealt > s.bestHit) s.bestHit = dealt;
    this.emit({ t: 'hit', side: by, target: e.id, amount: dealt, crit, heal: false });
    if (e.hp <= 0) this.kill(e, by);
    return dealt;
  }

  heal(e: Enemy, amount: number, by: Side): void {
    if (e.dead || amount <= 0) return;
    const healed = Math.min(e.maxHp - e.hp, Math.round(amount));
    if (healed <= 0) return;
    e.hp += healed;
    this.emit({ t: 'hit', side: by, target: e.id, amount: healed, crit: false, heal: true });
  }

  kill(e: Enemy, by: Side, insta = false): void {
    if (e.dead) return;
    e.dead = true;
    e.hp = 0;
    const s = this.sides[by];
    s.kills++;
    let gain = this.spPerKill(by);
    if (e.kind === 'boss') gain *= BOSS_SP_MULT * (e.mini ? 0.5 : 1);
    if (insta) gain *= 1.5;
    this.emit({ t: 'kill', id: e.id, side: e.side, by, kind: e.kind, boss: e.boss });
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
    this.updateEnemies(dt);
    this.updateFields(dt);
    for (const s of this.sides) updateBosses(this, s, dt);
    this.updateSuddenDeath(dt);
    this.updateAi(dt);
    let dead = false;
    for (const e of this.enemies) if (e.dead) dead = true;
    if (dead) this.enemies = this.enemies.filter((e) => !e.dead);
  }

  /** 敌人当前的移动速度（格/秒），已计入冰霜、暴风雪减速与定身 */
  enemySpeed(e: Enemy): number {
    let slow = Math.min(0.5, e.frost * e.frostVal + e.bliz * e.blizVal);
    if (e.kind === 'speed') slow *= 0.5;
    return e.locked > 0 ? 0 : e.speed * (1 - slow);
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

    // 陨石：锁定期间骰子被合成或变形则落空
    for (const m of this.meteors) {
      m.t -= dt;
      if (m.t > 0) continue;
      const d = this.sides[m.side].board[m.slot];
      if (d && d.id === m.dieId) this.removeDie(m.side, m.slot, 'meteor');
    }
    if (this.meteors.some((m) => m.t <= 0)) this.meteors = this.meteors.filter((m) => m.t > 0);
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

