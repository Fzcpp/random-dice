// 积木一：环。贴地圆环，可扩可收——召唤、合成、冲击、范围预警都用它。
import * as THREE from 'three';
import { levelGain, type GlowLevel } from './level';

export interface RingOpts {
  x: number;
  z: number;
  /** 贴地高度，默认 0.08 */
  y?: number;
  color: THREE.Color;
  /** 起始半径（世界单位） */
  r0: number;
  /** 结束半径 */
  r1: number;
  /** 存活时间（秒） */
  ttl: number;
  /** 基础不透明度 */
  alpha?: number;
  /** 发光层级，默认 L2（一次性事件） */
  level?: GlowLevel;
}

interface RingItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  base: THREE.Color;
  t: number;
  ttl: number;
  r0: number;
  r1: number;
  alpha: number;
  level: GlowLevel;
  cell: string;
  active: boolean;
}

/** 同一格同时出现的环上限（ART.md 第 5 节） */
export const CELL_RING_LIMIT = 3;

/** 格子量化：一格（1 世界单位）内的环算同一格 */
function cellKey(x: number, z: number): string {
  return Math.round(x) + ':' + Math.round(z);
}

export class RingBlock {
  readonly group = new THREE.Group();
  private readonly items: RingItem[] = [];
  /** 每格在场的环，用于「同一格同时出现的环 ≤ 3」的硬上限 */
  private readonly cells = new Map<string, RingItem[]>();
  private cursor = 0;

  constructor(count: number) {
    const geo = new THREE.RingGeometry(0.78, 1, 48).rotateX(-Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.items.push({
        mesh,
        mat,
        base: new THREE.Color(),
        t: 0,
        ttl: 1,
        r0: 1,
        r1: 1,
        alpha: 1,
        level: 2,
        cell: '',
        active: false,
      });
    }
  }

  spawn(o: RingOpts): void {
    const cell = cellKey(o.x, o.z);
    const list = this.cells.get(cell);
    let it: RingItem;
    if (list && list.length >= CELL_RING_LIMIT) {
      // 这一格已经 3 个环：把最旧的那个收回来重用，保证同格不超过 3 个
      it = list.shift() as RingItem;
      list.push(it);
    } else {
      it = this.take();
      if (list) list.push(it);
      else this.cells.set(cell, [it]);
    }
    it.active = true;
    it.t = 0;
    it.ttl = Math.max(0.05, o.ttl);
    it.r0 = o.r0;
    it.r1 = o.r1;
    it.alpha = o.alpha ?? 1;
    it.level = o.level ?? 2;
    it.cell = cell;
    it.base.copy(o.color);
    it.mat.color.copy(o.color);
    it.mesh.position.set(o.x, o.y ?? 0.08, o.z);
    it.mesh.visible = true;
  }

  /** 取一个空闲的环；池满时回收最旧的那个 */
  private take(): RingItem {
    for (let n = 0; n < this.items.length; n++) {
      const it = this.items[this.cursor];
      this.cursor = (this.cursor + 1) % this.items.length;
      if (!it.active) return it;
    }
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    this.detach(it);
    return it;
  }

  /** 把环从它所属的格子里摘掉 */
  private detach(it: RingItem): void {
    const list = this.cells.get(it.cell);
    if (list) {
      const i = list.indexOf(it);
      if (i >= 0) list.splice(i, 1);
      if (list.length === 0) this.cells.delete(it.cell);
    }
    it.active = false;
  }

  update(dt: number): void {
    for (const it of this.items) {
      if (!it.active) continue;
      it.t += dt / it.ttl;
      if (it.t >= 1) {
        it.mesh.visible = false;
        this.detach(it);
        continue;
      }
      const e = 1 - (1 - it.t) * (1 - it.t);
      const r = it.r0 + (it.r1 - it.r0) * e;
      it.mesh.scale.set(r, 1, r);
      const gain = levelGain(it.level, it.t * it.ttl, it.ttl);
      it.mat.color.copy(it.base).multiplyScalar(gain);
      it.mat.opacity = it.alpha * (1 - it.t) * Math.min(1, gain);
    }
  }

  clear(): void {
    for (const it of this.items) {
      it.mesh.visible = false;
      it.active = false;
    }
    this.cells.clear();
    this.cursor = 0;
  }
}
