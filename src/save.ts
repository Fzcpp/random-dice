// 本地存档：金币、碎片、阶级、解锁、卡组、宝箱、成就与设置。全部放在 localStorage 的一个键里。
import { MAX_CLASS, UNLOCK_COST, nextClassCost } from './core/classData';
import { DICE, DICE_ORDER } from './core/diceData';
import { PRESET_DECKS } from './core/enemyData';
import type { DiceId } from './core/types';

export const SAVE_KEY = 'lowpoly.random-dice.save.v1';
export const SAVE_VERSION = 1;
export const CHEST_WINS = 3;
export const DECK_SIZE = 5;

export interface Settings {
  /** 音效音量 0..1 */
  sfx: number;
  /** 音乐音量 0..1 */
  music: number;
  shake: boolean;
  particles: boolean;
  speed: 1 | 2;
}

export interface SaveData {
  version: number;
  gold: number;
  /** 按骰子类型累计的碎片 */
  cards: Record<string, number>;
  classes: Record<string, number>;
  unlocked: string[];
  deck: string[];
  wins: number;
  losses: number;
  streak: number;
  bestStreak: number;
  bestWave: number;
  /** 宝箱进度：每场胜利 +1，满 CHEST_WINS 开一箱 */
  chest: number;
  achievements: Record<string, boolean>;
  settings: Settings;
  totals: { games: number; kills: number; merges: number; summons: number };
}

export type LoadStatus = 'ok' | 'new' | 'corrupt' | 'unavailable';

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first-win', name: '首次胜利', desc: '赢得第一场对战' },
  { id: 'merge-30', name: '合成大师', desc: '单局合成 30 次' },
  { id: 'summon-20', name: '铺场高手', desc: '单局召唤 20 次' },
  { id: 'kill-500', name: '清场专家', desc: '单局击杀 500 只敌人' },
  { id: 'wave-10', name: '第十波', desc: '到达第 10 波' },
  { id: 'wave-20', name: '第二十波', desc: '到达第 20 波' },
  { id: 'unlock-all', name: '全图鉴', desc: '解锁全部普通以外的骰子' },
  { id: 'streak-10', name: '十连胜', desc: '达成 10 连胜' },
];

export interface BattleOutcome {
  win: boolean;
  wave: number;
  kills: number;
  merges: number;
  summons: number;
}

export interface CardGain {
  id: DiceId;
  count: number;
}

export interface ChestReward {
  gold: number;
  cards: CardGain[];
  /** 1% 概率开出的传说骰 */
  legendary: DiceId | null;
}

export interface Reward {
  gold: number;
  cards: CardGain[];
  chest: ChestReward | null;
  achievements: string[];
  newBestWave: boolean;
}

function rand(n: number): number {
  return Math.floor(Math.random() * n);
}

function defaultSettings(): Settings {
  return { sfx: 0.8, music: 0.5, shake: true, particles: true, speed: 1 };
}

export function defaultData(): SaveData {
  const cards: Record<string, number> = {};
  const classes: Record<string, number> = {};
  const unlocked: string[] = [];
  for (const id of DICE_ORDER) {
    const def = DICE[id];
    cards[id] = 0;
    classes[id] = def.startClass;
    if (def.rarity === 'common') unlocked.push(id);
  }
  return {
    version: SAVE_VERSION,
    gold: 0,
    cards,
    classes,
    unlocked,
    deck: [...PRESET_DECKS[0].dice],
    wins: 0,
    losses: 0,
    streak: 0,
    bestStreak: 0,
    bestWave: 0,
    chest: 0,
    achievements: {},
    settings: defaultSettings(),
    totals: { games: 0, kills: 0, merges: 0, summons: 0 },
  };
}

function num(v: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

function isDiceId(v: unknown): v is DiceId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(DICE, v);
}

/** 校验并补全一份存档；结构不对时抛出，由调用方决定如何提示 */
function sanitize(raw: unknown): SaveData {
  if (!raw || typeof raw !== 'object') throw new Error('存档不是对象');
  const src = raw as Record<string, unknown>;
  if (typeof src.version !== 'number') throw new Error('存档缺少版本号');
  if (src.version > SAVE_VERSION) throw new Error('存档来自更新的版本');
  const data = defaultData();

  data.gold = Math.floor(num(src.gold, 0));
  data.wins = Math.floor(num(src.wins, 0));
  data.losses = Math.floor(num(src.losses, 0));
  data.streak = Math.floor(num(src.streak, 0));
  data.bestStreak = Math.floor(num(src.bestStreak, 0));
  data.bestWave = Math.floor(num(src.bestWave, 0));
  data.chest = Math.floor(num(src.chest, 0, 0, CHEST_WINS - 1));

  const cards = (src.cards ?? {}) as Record<string, unknown>;
  const classes = (src.classes ?? {}) as Record<string, unknown>;
  for (const id of DICE_ORDER) {
    data.cards[id] = Math.floor(num(cards[id], 0));
    data.classes[id] = Math.floor(num(classes[id], DICE[id].startClass, DICE[id].startClass, MAX_CLASS));
  }

  if (Array.isArray(src.unlocked)) {
    const set = new Set(data.unlocked);
    for (const id of src.unlocked) if (isDiceId(id)) set.add(id);
    data.unlocked = DICE_ORDER.filter((id) => set.has(id));
  }

  if (Array.isArray(src.deck) && src.deck.length === DECK_SIZE && src.deck.every(isDiceId) && new Set(src.deck).size === DECK_SIZE) {
    const deck = src.deck as DiceId[];
    if (deck.every((id) => data.unlocked.includes(id))) data.deck = [...deck];
  }

  const ach = (src.achievements ?? {}) as Record<string, unknown>;
  for (const a of ACHIEVEMENTS) if (ach[a.id] === true) data.achievements[a.id] = true;

  const st = (src.settings ?? {}) as Record<string, unknown>;
  data.settings = {
    sfx: num(st.sfx, 0.8, 0, 1),
    music: num(st.music, 0.5, 0, 1),
    shake: st.shake !== false,
    particles: st.particles !== false,
    speed: st.speed === 2 ? 2 : 1,
  };

  const totals = (src.totals ?? {}) as Record<string, unknown>;
  data.totals = {
    games: Math.floor(num(totals.games, 0)),
    kills: Math.floor(num(totals.kills, 0)),
    merges: Math.floor(num(totals.merges, 0)),
    summons: Math.floor(num(totals.summons, 0)),
  };
  return data;
}

function probeStorage(): Storage | null {
  try {
    const s = window.localStorage;
    const k = '__random_dice_probe__';
    s.setItem(k, '1');
    s.removeItem(k);
    return s;
  } catch {
    return null;
  }
}

export class SaveStore {
  data: SaveData = defaultData();
  status: LoadStatus = 'new';
  /** 存档损坏且用户选择保留时为 true：之后不写回，避免静默覆盖 */
  readOnly = false;
  private store: Storage | null;

  constructor() {
    this.store = probeStorage();
    this.load();
  }

  private load(): void {
    if (!this.store) {
      this.status = 'unavailable';
      return;
    }
    let text: string | null = null;
    try {
      text = this.store.getItem(SAVE_KEY);
    } catch {
      this.status = 'unavailable';
      return;
    }
    if (text === null) {
      this.status = 'new';
      return;
    }
    try {
      this.data = sanitize(JSON.parse(text));
      this.status = 'ok';
    } catch {
      this.status = 'corrupt';
      this.data = defaultData();
    }
  }

  /** 写回存档；只读模式或存储不可用时什么也不做 */
  persist(): boolean {
    if (this.readOnly || !this.store) return false;
    try {
      this.store.setItem(SAVE_KEY, JSON.stringify(this.data));
      return true;
    } catch {
      return false;
    }
  }

  /** 丢弃损坏的存档并写入默认值 */
  reset(): void {
    this.data = defaultData();
    this.readOnly = false;
    this.status = 'new';
    if (this.store) {
      try {
        this.store.removeItem(SAVE_KEY);
      } catch {
        // 忽略：下一步 persist 仍会尝试写入
      }
    }
    this.persist();
  }

  // ———————————————————————— 查询 ————————————————————————

  isUnlocked(id: DiceId): boolean {
    return this.data.unlocked.includes(id);
  }

  classOf(id: DiceId): number {
    return this.data.classes[id] ?? DICE[id].startClass;
  }

  cardsOf(id: DiceId): number {
    return this.data.cards[id] ?? 0;
  }

  deck(): DiceId[] {
    return this.data.deck.filter(isDiceId);
  }

  /** 所有骰子的阶级表，传给 Battle */
  classes(): Record<string, number> {
    return { ...this.data.classes };
  }

  unlockedCount(): number {
    return this.data.unlocked.length;
  }

  // ———————————————————————— 操作 ————————————————————————

  isValidDeck(deck: DiceId[]): boolean {
    return deck.length === DECK_SIZE && new Set(deck).size === DECK_SIZE && deck.every((id) => this.isUnlocked(id));
  }

  setDeck(deck: DiceId[]): boolean {
    if (!this.isValidDeck(deck)) return false;
    this.data.deck = [...deck];
    this.persist();
    return true;
  }

  unlockCost(id: DiceId): number {
    return UNLOCK_COST[DICE[id].rarity];
  }

  canUnlock(id: DiceId): boolean {
    return !this.isUnlocked(id) && this.cardsOf(id) >= this.unlockCost(id);
  }

  /** 解锁骰子；返回本次新达成的成就 id（没有则为空数组） */
  unlock(id: DiceId): string[] {
    if (!this.canUnlock(id)) return [];
    this.data.cards[id] -= this.unlockCost(id);
    this.data.unlocked = DICE_ORDER.filter((d) => d === id || this.data.unlocked.includes(d));
    const got = this.grant('unlock-all', this.unlockedCount() >= DICE_ORDER.length);
    this.persist();
    return got;
  }

  upgradeCost(id: DiceId): { cards: number; gold: number; crit: number } | null {
    return nextClassCost(DICE[id].rarity, this.classOf(id));
  }

  canUpgrade(id: DiceId): boolean {
    if (!this.isUnlocked(id)) return false;
    const cost = this.upgradeCost(id);
    return cost !== null && this.cardsOf(id) >= cost.cards && this.data.gold >= cost.gold;
  }

  upgrade(id: DiceId): boolean {
    if (!this.canUpgrade(id)) return false;
    const cost = this.upgradeCost(id);
    if (!cost) return false;
    this.data.cards[id] -= cost.cards;
    this.data.gold -= cost.gold;
    this.data.classes[id] = this.classOf(id) + 1;
    this.persist();
    return true;
  }

  setSettings(patch: Partial<Settings>): void {
    this.data.settings = { ...this.data.settings, ...patch };
    this.persist();
  }

  private grant(id: string, condition: boolean): string[] {
    if (!condition || this.data.achievements[id]) return [];
    this.data.achievements[id] = true;
    return [id];
  }

  private addCards(count: number): CardGain[] {
    const map = new Map<DiceId, number>();
    for (let i = 0; i < count; i++) {
      const id = DICE_ORDER[rand(DICE_ORDER.length)];
      map.set(id, (map.get(id) ?? 0) + 1);
    }
    const out: CardGain[] = [];
    for (const [id, n] of map) {
      this.data.cards[id] = (this.data.cards[id] ?? 0) + n;
      out.push({ id, count: n });
    }
    return out.sort((a, b) => DICE_ORDER.indexOf(a.id) - DICE_ORDER.indexOf(b.id));
  }

  private openChest(): ChestReward {
    const gold = 150 + rand(16) * 10;
    this.data.gold += gold;
    const gained: CardGain[] = [];
    for (let i = 0; i < 3; i++) gained.push(...this.addCards(5 + rand(8)));
    let legendary: DiceId | null = null;
    if (Math.random() < 0.01) {
      const locked = DICE_ORDER.filter((id) => DICE[id].rarity === 'legendary' && !this.isUnlocked(id));
      if (locked.length) {
        legendary = locked[rand(locked.length)];
        this.data.unlocked = DICE_ORDER.filter((d) => d === legendary || this.data.unlocked.includes(d));
      }
    }
    const merged = new Map<DiceId, number>();
    for (const c of gained) merged.set(c.id, (merged.get(c.id) ?? 0) + c.count);
    return {
      gold,
      cards: [...merged].map(([id, count]) => ({ id, count })),
      legendary,
    };
  }

  /** 结算一局：发奖励、记战绩、推进宝箱与成就 */
  applyResult(outcome: BattleOutcome): Reward {
    const d = this.data;
    const wave = Math.max(1, Math.floor(outcome.wave));
    const gold = 20 + 6 * wave + (outcome.win ? 80 : 0);
    d.gold += gold;
    const cards = this.addCards(2 + Math.floor(wave / 3) + (outcome.win ? 2 : 0));

    d.totals.games += 1;
    d.totals.kills += outcome.kills;
    d.totals.merges += outcome.merges;
    d.totals.summons += outcome.summons;
    if (outcome.win) {
      d.wins += 1;
      d.streak += 1;
      if (d.streak > d.bestStreak) d.bestStreak = d.streak;
    } else {
      d.losses += 1;
      d.streak = 0;
    }
    const newBestWave = wave > d.bestWave;
    if (newBestWave) d.bestWave = wave;

    const achievements: string[] = [];
    const got = (id: string, ok: boolean): void => {
      achievements.push(...this.grant(id, ok));
    };
    got('first-win', outcome.win);
    got('merge-30', outcome.merges >= 30);
    got('summon-20', outcome.summons >= 20);
    got('kill-500', outcome.kills >= 500);
    got('wave-10', wave >= 10);
    got('wave-20', wave >= 20);
    got('streak-10', d.streak >= 10);
    got('unlock-all', this.unlockedCount() >= DICE_ORDER.length);

    let chest: ChestReward | null = null;
    if (outcome.win) {
      d.chest += 1;
      if (d.chest >= CHEST_WINS) {
        d.chest = 0;
        chest = this.openChest();
      }
    }
    this.persist();
    return { gold, cards, chest, achievements, newBestWave };
  }
}
