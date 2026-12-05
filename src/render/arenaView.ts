// 单侧场地：forma 导出的棋盘模型 + 格位高亮 + 出生门光斑。
import * as THREE from 'three';
import type { Side } from '../core/types';
import { Assets } from './assets';
import { SIDE_Z } from './layout';

export type MarkState = 'none' | 'selected' | 'valid' | 'invalid' | 'hover';

const MARK_COLOR: Record<MarkState, number> = {
  none: 0x000000,
  selected: 0xffffff,
  valid: 0x4dff9a,
  invalid: 0xff5d6c,
  hover: 0xfff2a8,
};

const MARK_OPACITY: Record<MarkState, number> = {
  none: 0,
  selected: 0.5,
  valid: 0.42,
  invalid: 0.4,
  hover: 0.85,
};

let glowTex: THREE.CanvasTexture | null = null;

export function glowTexture(): THREE.CanvasTexture {
  if (glowTex) return glowTex;
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  const g = c.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(cv);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

export class ArenaView {
  readonly group = new THREE.Group();
  readonly side: Side;

  private readonly marks: THREE.Mesh[] = [];
  private readonly markMats: THREE.MeshBasicMaterial[] = [];
  private readonly markState: MarkState[] = [];
  private readonly gateGlow: THREE.Mesh;
  private readonly gateMat: THREE.MeshBasicMaterial;
  private readonly gateColor: THREE.Color;
  private gatePulse = 0;

  constructor(side: Side, assets: Assets) {
    this.side = side;
    const model = assets.instance('arena', true);

    // 外圈的符文石会落到另一块棋盘的路径上，只保留近侧与内侧的装饰
    const outer = model.getObjectByName('decor_outer');
    if (outer) outer.visible = false;
    // 地面只画一份，由我方场地拉伸覆盖两块棋盘
    const ground = model.getObjectByName('ground');
    if (ground) {
      if (side === 0) {
        ground.scale.set(1.25, 1, 1.7);
        ground.position.z = -SIDE_Z;
      } else {
        ground.visible = false;
      }
    }

    // 对手场地用暖色发光，和我方的青色路径区分
    this.gateColor = new THREE.Color(side === 0 ? 0x4fe3ff : 0xff6a4d);
    if (side === 1) {
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mat = m.material as THREE.MeshStandardMaterial;
        if (m.name === 'track_glow') {
          mat.color.set(0xff8a6c);
          mat.emissive.set(0xd2402a);
        } else if (m.name === 'gate') {
          mat.color.set(0x5a3a40);
        }
      });
    }

    this.group.add(model);
    this.group.position.z = side === 0 ? SIDE_Z : -SIDE_Z;
    if (side === 1) this.group.scale.z = -1;

    // 出生门光斑：贴在路径上，随出怪与漏怪脉动
    this.gateMat = new THREE.MeshBasicMaterial({
      map: glowTexture(),
      color: this.gateColor,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.gateGlow = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.9).rotateX(-Math.PI / 2), this.gateMat);
    this.gateGlow.position.set(-1.5, 0.045, 2.5);
    this.group.add(this.gateGlow);

    if (side === 0) {
      const geo = new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2);
      for (let i = 0; i < 15; i++) {
        const mat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const mark = new THREE.Mesh(geo, mat);
        mark.position.set((i % 5) - 2, 0.032, Math.floor(i / 5) - 1);
        mark.visible = false;
        this.group.add(mark);
        this.marks.push(mark);
        this.markMats.push(mat);
        this.markState.push('none');
      }
    }
  }

  setMark(slot: number, state: MarkState): void {
    if (this.side !== 0 || slot < 0 || slot >= this.markState.length) return;
    if (this.markState[slot] === state) return;
    this.markState[slot] = state;
    this.markMats[slot].color.setHex(MARK_COLOR[state]);
    this.marks[slot].visible = state !== 'none';
  }

  clearMarks(): void {
    for (let i = 0; i < this.markState.length; i++) this.setMark(i, 'none');
  }

  /** 出生门闪一下；color 为空时用本侧颜色 */
  pulseGate(color?: number): void {
    this.gatePulse = 1;
    this.gateMat.color.setHex(color ?? this.gateColor.getHex());
  }

  update(dt: number, time: number): void {
    const k = 1 - Math.exp(-dt * 16);
    for (let i = 0; i < this.markState.length; i++) {
      const st = this.markState[i];
      const mat = this.markMats[i];
      let target = MARK_OPACITY[st];
      if (st === 'valid') target += Math.sin(time * 7) * 0.14;
      else if (st === 'invalid') target += Math.sin(time * 22) * 0.1;
      mat.opacity += (target - mat.opacity) * k;
    }
    this.gatePulse = Math.max(0, this.gatePulse - dt * 2.2);
    const breathe = 0.34 + Math.sin(time * 2.4) * 0.1;
    this.gateMat.opacity = breathe + this.gatePulse * 0.6;
    const s = 1 + this.gatePulse * 0.35;
    this.gateGlow.scale.set(s, 1, s);
    if (this.gatePulse <= 0) this.gateMat.color.copy(this.gateColor);
  }
}
