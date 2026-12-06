// 棋盘格位与环形路径。1 单位 = 1 格；Y 向上；相机在 +Z 一侧。
import { BOARD_COLS, PATH_LENGTH } from '../core/balance';

/** 骰子格中心：5 列 × 3 行，格编号按行优先 */
export function slotPos(slot: number): { x: number; z: number } {
  const col = slot % BOARD_COLS;
  const row = Math.floor(slot / BOARD_COLS);
  return { x: col - 2, z: row - 1 };
}

export interface PathPoint {
  x: number;
  z: number;
  /** 朝向（绕 Y 轴的弧度），模型 +Z 为正面 */
  angle: number;
}

/**
 * 路径中心线是一个 7 × 5 的矩形环，起点（也是终点）在底边 (-1.5, 2.5)：
 * 先向左，再向上绕过盘面顶部，向下回到起点。全长 24 格。
 */
const WAYPOINTS: ReadonlyArray<readonly [number, number]> = [
  [-1.5, 2.5],
  [-3.5, 2.5],
  [-3.5, -2.5],
  [3.5, -2.5],
  [3.5, 2.5],
];

const SEGMENTS = WAYPOINTS.map((p, i) => {
  const q = WAYPOINTS[(i + 1) % WAYPOINTS.length];
  const dx = q[0] - p[0];
  const dz = q[1] - p[1];
  const len = Math.hypot(dx, dz);
  return { x: p[0], z: p[1], dx: dx / len, dz: dz / len, len };
});

/** 路径拐角所在的距离（格）：起点 → 左下角 → 左上角 → 右上角 → 右下角 */
export const PATH_CORNERS: readonly number[] = SEGMENTS.slice(0, -1).map((_, i) =>
  SEGMENTS.slice(0, i + 1).reduce((sum, seg) => sum + seg.len, 0),
);

/** 路径上距离起点 dist（格）处的位置；超出全长时停在终点 */
export function pathPoint(dist: number): PathPoint {
  let d = Math.max(0, Math.min(PATH_LENGTH, dist));
  for (const seg of SEGMENTS) {
    if (d <= seg.len) {
      return {
        x: seg.x + seg.dx * d,
        z: seg.z + seg.dz * d,
        angle: Math.atan2(seg.dx, seg.dz),
      };
    }
    d -= seg.len;
  }
  const last = SEGMENTS[SEGMENTS.length - 1];
  return { x: last.x + last.dx * last.len, z: last.z + last.dz * last.len, angle: Math.atan2(last.dx, last.dz) };
}

/** 格位中心到路径上 dist 处的直线距离（格） */
export function slotPathDistance(slot: number, dist: number): number {
  const p = slotPos(slot);
  const q = pathPoint(dist);
  return Math.hypot(p.x - q.x, p.z - q.z);
}

/**
 * 格位中心到路径的最近距离（格）。外圈 12 格是 1.5，中间三格是 2.5；
 * 剑刃的近战范围取两者之间，所以外圈能打到路径、中间打不到。
 */
export function slotPathReach(slot: number): number {
  const p = slotPos(slot);
  return Math.min(Math.abs(WAYPOINTS[1][0]) - Math.abs(p.x), Math.abs(WAYPOINTS[1][1]) - Math.abs(p.z));
}

/** 两条路径位置之间的最短距离（环形路径） */
export function pathDistance(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, PATH_LENGTH - d);
}
