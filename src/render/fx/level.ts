// 发光四层（ART.md 4.3）：L0 环境 / L1 状态 / L2 事件 / L3 警报。
// L2、L3 是一次性亮度，必须在 0.5 秒内衰减回 L0 / L1，常亮会破坏层次。
import { GLOW_LEVEL } from '../../core/palette';

export type GlowLevel = 0 | 1 | 2 | 3;

/** 衰减到 L1 所需的时间上限（秒） */
export const DECAY_TIME = 0.5;

/**
 * 当前时刻的亮度倍率。
 * L0 常驻 0.45、L1 常驻 1.0；L2 从 2.0、L3 从 2.7 衰减回 1.0，
 * 衰减在 min(0.5 秒, 本效果寿命) 内走完——短效果在消失前刚好退回 L1。
 * L3 另外带闪烁：ACES 下超过 2.5 会发白，区分靠形状和闪烁而不是更亮。
 */
export function levelGain(level: GlowLevel, age: number, ttl: number): number {
  if (level <= 1) return level === 0 ? GLOW_LEVEL.L0 : GLOW_LEVEL.L1;
  const span = Math.min(DECAY_TIME, Math.max(0.05, ttl));
  const k = Math.min(1, age / span);
  const from = level === 3 ? GLOW_LEVEL.L3 : GLOW_LEVEL.L2;
  const to = GLOW_LEVEL.L1;
  const v = from + (to - from) * k;
  return level === 3 ? v * (0.86 + 0.14 * Math.sin(age * 42)) : v;
}
