// 美术总纲 ART.md 第 2 节的唯一色源。纯数据，不依赖 DOM 与 three.js。
import type { BossId, DiceId, Rarity, Side } from './types';

/** HSL → #rrggbb；h 为度，s / l 为 0–1 */
export function hsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) {
    r = c;
    g = x;
  } else if (hp < 2) {
    r = x;
    g = c;
  } else if (hp < 3) {
    g = c;
    b = x;
  } else if (hp < 4) {
    g = x;
    b = c;
  } else if (hp < 5) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const to = (v: number): string =>
    Math.round(Math.min(1, Math.max(0, v + m)) * 255)
      .toString(16)
      .padStart(2, '0');
  return '#' + to(r) + to(g) + to(b);
}

/** 基础色：背景、盘面、凹槽、路基、骰面底板、界面 */
export const BASE_HEX = {
  bg: '#0a0e26',
  board: '#161d44',
  step: '#141b40',
  ground: '#101638',
  slot: '#222b5e',
  gate: '#46508a',
  track: '#1c2552',
  rail: '#3f487c',
  floor: '#0b1030',
  pylon: '#2c3672',
  plate: '#141a33',
  panel: 'rgba(14,19,48,0.86)',
  text: '#eaf0ff',
  muted: '#8e9ac0',
} as const;

/** 双方主色：0 = 玩家（近侧），1 = 对手（远侧） */
export const SIDE_HEX: Record<Side, string> = { 0: '#2ee6ff', 1: '#ff3d9a' };

/** 稀有度：只作用在边框和底光上 */
export const RARITY_HEX: Record<Rarity, string> = {
  common: '#c9d4ea',
  rare: '#3d8bff',
  unique: '#b45cff',
  legendary: '#ffc53d',
};

export interface TwoTone {
  /** 胚体色：哑光 */
  body: string;
  /** 发光色：点数、徽记、出手特效 */
  glow: string;
}

function tone(h: number, glow: [number, number], body: [number, number]): TwoTone {
  return { body: hsl(h, body[0], body[1]), glow: hsl(h, glow[0], glow[1]) };
}

export type Family =
  | 'fire'
  | 'electric'
  | 'wind'
  | 'ice'
  | 'poison'
  | 'steel'
  | 'shadow'
  | 'light'
  | 'mech'
  | 'life'
  | 'economy'
  | 'special';

type MainFamily = Exclude<Family, 'special'>;
type SpecialId = 'joker' | 'time' | 'flow' | 'combo' | 'wave' | 'sand' | 'landmine' | 'bubble' | 'tsunami';

/** 11 个元素色族：同一色相两档。色相按色环错开，相邻色族至少差 15° 或明度差 0.12 以上 */
export const FAMILY_HEX: Record<MainFamily, TwoTone> = {
  fire: tone(19, [1, 0.62], [0.58, 0.44]),
  economy: tone(38, [1, 0.64], [0.58, 0.45]),
  electric: tone(55, [1, 0.64], [0.58, 0.45]),
  light: tone(50, [1, 0.85], [0.45, 0.5]),
  poison: tone(96, [1, 0.62], [0.5, 0.41]),
  life: tone(113, [0.62, 0.62], [0.42, 0.42]),
  wind: tone(152, [1, 0.65], [0.55, 0.38]),
  mech: tone(181, [1, 0.65], [0.55, 0.41]),
  ice: tone(205, [1, 0.68], [0.55, 0.44]),
  steel: tone(217, [0.32, 0.82], [0.15, 0.47]),
  shadow: tone(272, [1, 0.68], [0.47, 0.45]),
};

/** 特殊色族：沿用原色相，按两档重新取值 */
const SPECIAL_HEX: Record<SpecialId, TwoTone> = {
  joker: tone(342, [1, 0.68], [0.58, 0.45]),
  time: tone(210, [1, 0.92], [0.45, 0.48]),
  flow: tone(166, [0.72, 0.63], [0.5, 0.4]),
  combo: tone(13, [1, 0.67], [0.58, 0.45]),
  wave: tone(224, [1, 0.62], [0.58, 0.45]),
  sand: tone(39, [0.55, 0.7], [0.45, 0.45]),
  landmine: tone(32, [0.28, 0.55], [0.25, 0.36]),
  bubble: tone(313, [1, 0.82], [0.5, 0.48]),
  tsunami: tone(240, [1, 0.68], [0.55, 0.44]),
};

/** 66 枚骰子 → 色族 */
export const DICE_FAMILY: Record<DiceId, MainFamily | SpecialId> = {
  fire: 'fire',
  flame: 'fire',
  nuclear: 'fire',
  rage: 'fire',
  electric: 'electric',
  modifiedelectric: 'electric',
  energy: 'electric',
  atomic: 'electric',
  wind: 'wind',
  mightywind: 'wind',
  typhoon: 'wind',
  ice: 'ice',
  snowball: 'ice',
  blizzard: 'ice',
  poison: 'poison',
  infect: 'poison',
  thorn: 'poison',
  medusa: 'poison',
  iron: 'steel',
  broken: 'steel',
  gear: 'steel',
  rock: 'steel',
  sword: 'steel',
  smite: 'steel',
  pinball: 'steel',
  slingshot: 'steel',
  arrow: 'steel',
  berserker: 'steel',
  solitude: 'steel',
  death: 'shadow',
  assassin: 'shadow',
  hell: 'shadow',
  silence: 'shadow',
  crack: 'shadow',
  light: 'light',
  critical: 'light',
  healing: 'light',
  royal: 'light',
  lock: 'mech',
  barrier: 'mech',
  shield: 'mech',
  teleport: 'mech',
  switch: 'mech',
  speedgun: 'mech',
  exhaust: 'mech',
  laser: 'mech',
  growth: 'life',
  randomgrowth: 'life',
  crackedgrowth: 'life',
  summoner: 'life',
  mimic: 'life',
  clone: 'life',
  mine: 'economy',
  sacrifice: 'economy',
  absorb: 'economy',
  bounty: 'economy',
  gamble: 'economy',
  joker: 'joker',
  time: 'time',
  flow: 'flow',
  combo: 'combo',
  wave: 'wave',
  sand: 'sand',
  landmine: 'landmine',
  bubble: 'bubble',
  tsunami: 'tsunami',
};

/** 66 枚骰子的两档色 */
export const DICE_HEX: Record<DiceId, TwoTone> = Object.fromEntries(
  (Object.entries(DICE_FAMILY) as [DiceId, MainFamily | SpecialId][]).map(([id, f]) => [
    id,
    f in FAMILY_HEX ? FAMILY_HEX[f as MainFamily] : SPECIAL_HEX[f as SpecialId],
  ]),
) as Record<DiceId, TwoTone>;

/** 状态色：只出现在状态点、状态环、图标和飘字上 */
export const STATUS_HEX = {
  frost: '#7fe3ff',
  freeze: '#b8f2ff',
  poison: '#8cff3d',
  stone: '#8f9c92',
  burn: '#ff5a3c',
  hacked: '#ff3d9a',
  silence: '#9aa0c8',
  gravity: '#b45cff',
  shield: '#b8d4ff',
  danger: '#ff2e4d',
  crack: '#d6a3ff',
  lock: '#6fd3ff',
  infect: '#7be0a0',
  absorb: '#c77dff',
  cloud: '#e6ecf8',
  heal: '#7ddc6a',
} as const;

/** Boss 技能色：a 是主技能色，b 是第二技能色（魔术师的自愈） */
export const BOSS_SKILL_HEX: Record<BossId, { a: string; b?: string }> = {
  snake: { a: STATUS_HEX.danger },
  silence: { a: STATUS_HEX.silence },
  knight: { a: FAMILY_HEX.steel.glow },
  magician: { a: FAMILY_HEX.fire.glow, b: FAMILY_HEX.life.glow },
  leon: { a: STATUS_HEX.danger },
  ix10: { a: SIDE_HEX[1] },
  basilisk: { a: STATUS_HEX.stone },
  slime: { a: STATUS_HEX.poison },
  gravitor: { a: STATUS_HEX.gravity },
  nimbus: { a: STATUS_HEX.cloud },
};

/** 敌人：哑光身体 + 发光核心 */
export const ENEMY_HEX = {
  body: '#5b6196',
  dark: '#3a3f6b',
  core: '#ff2e4d',
  berserkCore: '#fff1d6',
} as const;

/** 发光四层的代表强度（emissiveIntensity）：L0 环境、L1 状态、L2 事件、L3 警报 */
export const GLOW_LEVEL = { L0: 0.45, L1: 1.0, L2: 2.0, L3: 2.7 } as const;
