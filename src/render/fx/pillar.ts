// 积木二：柱。竖直光柱，可升可降——升点、召唤、传送、Boss 入场都用它。
import * as THREE from 'three';
import { levelGain, type GlowLevel } from './level';

export interface PillarOpts {
  x: number;
  z: number;
  color: THREE.Color;
  /** 柱高（世界单位） */
  height: number;
  /** 存活时间（秒） */
  ttl: number;
  /** 基础不透明度 */
  alpha?: number;
  /** 发光层级，默认 L2 */
  level?: GlowLevel;
}

interface PillarItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  base: THREE.Color;
  t: number;
  ttl: number;
  height: number;
  alpha: number;
  level: GlowLevel;
  active: boolean;
}

let pillarTex: THREE.CanvasTexture | null = null;

function pillarTexture(): THREE.CanvasTexture {
  if (pillarTex) return pillarTex;
  const cv = document.createElement('canvas');
  cv.width = 8;
  cv.height = 64;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  const g = c.createLinearGradient(0, 64, 0, 0);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 8, 64);
  pillarTex = new THREE.CanvasTexture(cv);
  return pillarTex;
}

export class PillarBlock {
  readonly group = new THREE.Group();
  private readonly items: PillarItem[] = [];
  private cursor = 0;

  constructor(count: number) {
    const geo = new THREE.CylinderGeometry(0.3, 0.42, 1, 20, 1, true).translate(0, 0.5, 0);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: pillarTexture(),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.items.push({ mesh, mat, base: new THREE.Color(), t: 0, ttl: 0.5, height: 2.6, alpha: 1, level: 2, active: false });
    }
  }

  spawn(o: PillarOpts): void {
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    it.active = true;
    it.t = 0;
    it.ttl = Math.max(0.05, o.ttl);
    it.height = o.height;
    it.alpha = o.alpha ?? 1;
    it.level = o.level ?? 2;
    it.base.copy(o.color);
    it.mat.color.copy(o.color);
    it.mesh.position.set(o.x, 0.03, o.z);
    it.mesh.scale.set(1, 0.001, 1);
    it.mesh.visible = true;
  }

  update(dt: number): void {
    for (const it of this.items) {
      if (!it.active) continue;
      it.t += dt / it.ttl;
      if (it.t >= 1) {
        it.active = false;
        it.mesh.visible = false;
        continue;
      }
      // 先升后降：前 30% 升起，末 25% 落下
      const rise = Math.min(1, it.t / 0.3);
      const fall = it.t > 0.75 ? 1 - (it.t - 0.75) / 0.25 : 1;
      const h = it.height * rise * fall;
      it.mesh.scale.set(1, Math.max(0.001, h), 1);
      const gain = levelGain(it.level, it.t * it.ttl, it.ttl);
      it.mat.color.copy(it.base).multiplyScalar(gain);
      it.mat.opacity = it.alpha * (1 - it.t * 0.85) * Math.min(1, gain);
    }
  }

  clear(): void {
    for (const it of this.items) {
      it.active = false;
      it.mesh.visible = false;
    }
    this.cursor = 0;
  }
}
