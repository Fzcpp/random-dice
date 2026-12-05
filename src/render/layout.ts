// 两块棋盘在世界中的摆放：我方在近处（+Z），对手在远处（-Z）并沿 Z 轴镜像，
// 这样两块盘面的出生门都在左侧、路径走向互为倒影，骰子正面都朝向镜头。
import type { Side } from '../core/types';
import { pathPoint, slotPos } from '../game/path';

/** 每块棋盘中心到世界原点的 Z 距离 */
export const SIDE_Z = 4.2;

export interface WorldXZ {
  x: number;
  z: number;
  /** 朝向（绕 Y 轴的弧度），模型 +Z 为正面 */
  angle: number;
}

export function slotWorld(side: Side, slot: number, out: WorldXZ): WorldXZ {
  const p = slotPos(slot);
  out.x = p.x;
  out.z = side === 0 ? SIDE_Z + p.z : -SIDE_Z - p.z;
  out.angle = 0;
  return out;
}

/** 路径上距离起点 dist 处的世界坐标与朝向 */
export function pathWorld(side: Side, dist: number, out: WorldXZ): WorldXZ {
  const p = pathPoint(dist);
  out.x = p.x;
  if (side === 0) {
    out.z = SIDE_Z + p.z;
    out.angle = p.angle;
  } else {
    out.z = -SIDE_Z - p.z;
    out.angle = Math.atan2(Math.sin(p.angle), -Math.cos(p.angle));
  }
  return out;
}

/** 我方盘面：世界坐标 → 格编号；不在盘面上返回 -1 */
export function slotAt(x: number, z: number): number {
  const lz = z - SIDE_Z;
  if (x < -2.5 || x > 2.5 || lz < -1.5 || lz > 1.5) return -1;
  const col = Math.round(x + 2);
  const row = Math.round(lz + 1);
  return row * 5 + col;
}
