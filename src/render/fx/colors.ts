// 特效颜色的唯一来源是 core/palette.ts，这里只做包装，不新造颜色。
// 规则（ART.md 第 5 节）：骰子出手用该骰子的发光色（DICE[id].color），
// 状态用 STATUS_HEX，敌方事件用 STATUS_HEX.danger。
import * as THREE from 'three';
import { DICE } from '../../core/diceData';
import { BASE_HEX, GLOW_LEVEL, RARITY_HEX, STATUS_HEX } from '../../core/palette';
import type { DiceId } from '../../core/types';

export { GLOW_LEVEL };

/** 敌方事件红。battleView 也用它给 Boss 的尸体上色，就地修改会污染那里，请复制后使用。 */
export const FX_RED = new THREE.Color(STATUS_HEX.danger);

/** 金：暴击、赏金、本垒打一类的奖励色 */
export const GOLD = new THREE.Color(RARITY_HEX.legendary);

/** 中性白（伤害数字、内核） */
export const TEXT = new THREE.Color(BASE_HEX.text);

/** 中性灰（落空、平息一类） */
export const MUTED = new THREE.Color(BASE_HEX.muted);

export const STATUS_COLOR = {
  frost: new THREE.Color(STATUS_HEX.frost),
  freeze: new THREE.Color(STATUS_HEX.freeze),
  poison: new THREE.Color(STATUS_HEX.poison),
  stone: new THREE.Color(STATUS_HEX.stone),
  burn: new THREE.Color(STATUS_HEX.burn),
  hacked: new THREE.Color(STATUS_HEX.hacked),
  silence: new THREE.Color(STATUS_HEX.silence),
  gravity: new THREE.Color(STATUS_HEX.gravity),
  shield: new THREE.Color(STATUS_HEX.shield),
  danger: new THREE.Color(STATUS_HEX.danger),
  crack: new THREE.Color(STATUS_HEX.crack),
  lock: new THREE.Color(STATUS_HEX.lock),
  infect: new THREE.Color(STATUS_HEX.infect),
  absorb: new THREE.Color(STATUS_HEX.absorb),
  cloud: new THREE.Color(STATUS_HEX.cloud),
  heal: new THREE.Color(STATUS_HEX.heal),
} as const;

export type StatusKey = keyof typeof STATUS_COLOR;

/** 取一个状态色（返回的是共享实例，改动前请 copy） */
export function statusColor(key: StatusKey): THREE.Color {
  return STATUS_COLOR[key];
}

/** 骰子的元素发光色缓存：同一枚骰子返回同一个 Color 实例 */
const diceColors = new Map<DiceId, THREE.Color>();

export function diceColor(id: DiceId): THREE.Color {
  let c = diceColors.get(id);
  if (!c) {
    c = new THREE.Color(DICE[id].color);
    diceColors.set(id, c);
  }
  return c;
}
