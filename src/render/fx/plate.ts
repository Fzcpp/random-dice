// 积木四：片。贴地或贴面平片——地面范围、路径扫光、落点、流沙、云。
// 持续发光的部件（L0 / L1）在这里叠加假泛光：加色混合的径向渐变平片，不写深度。
import * as THREE from 'three';
import { glowTexture } from '../arenaView';
import { levelGain, type GlowLevel } from './level';

export interface PlateOpts {
  x: number;
  z: number;
  y?: number;
  color: THREE.Color;
  /** 平片直径（世界单位） */
  size: number;
  /** 存活时间（秒） */
  ttl: number;
  /** 基础不透明度 */
  alpha?: number;
  /** 发光层级，默认 L2 */
  level?: GlowLevel;
  /** 竖直贴面而不是贴地 */
  upright?: boolean;
}

/** 持续平片的参数 */
export interface HeldPlateOpts {
  x: number;
  z: number;
  y?: number;
  color: THREE.Color;
  /** 直径（世界单位） */
  size: number;
  /** 圆盘还是渐变光斑 */
  shape?: 'disc' | 'glow';
  /** 是否加色混合 */
  additive?: boolean;
}

/** 持续平片的句柄：不透明度与颜色由持有者每帧设置 */
export interface HeldPlate {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  setOpacity(o: number): void;
  setColor(c: THREE.Color): void;
  setSize(s: number): void;
  dispose(): void;
}

interface PlateItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  base: THREE.Color;
  t: number;
  ttl: number;
  size: number;
  alpha: number;
  level: GlowLevel;
  active: boolean;
}

/** 假泛光的倍率与不透明度区间（ART.md 4.4） */
export const BLOOM_SCALE = 1.9;
export const BLOOM_OPACITY = 0.32;

/**
 * 给持续发光的部件挂一层假泛光：径向渐变的面向相机平片，1.6–2.2 倍，透明度 0.25–0.45，不写深度。
 * 一次性特效（L2 / L3）不叠假泛光，靠 emissive 强度和加色混合。
 */
export function fakeBloom(parent: THREE.Object3D, size: number, color: THREE.Color): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: glowTexture(),
    color: color.clone(),
    transparent: true,
    opacity: BLOOM_OPACITY,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(size * BLOOM_SCALE, size * BLOOM_SCALE, 1);
  sprite.renderOrder = 7;
  parent.add(sprite);
  return sprite;
}

export class PlateBlock {
  readonly group = new THREE.Group();
  private readonly items: PlateItem[] = [];
  /** 持续平片：由持有者驱动，不参与本块的淡出 */
  private readonly held = new Map<string, HeldPlate>();
  private cursor = 0;
  /** 关掉后不再产生一次性平片（降级模式）；持续平片属于场地表现，不受影响 */
  enabled = true;

  constructor(count: number) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: glowTexture(),
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.items.push({ mesh, mat, base: new THREE.Color(), t: 0, ttl: 1, size: 1, alpha: 1, level: 2, active: false });
    }
  }

  /** 一次性的贴地平片：地面范围、落点 */
  spawn(o: PlateOpts): void {
    if (!this.enabled) return;
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    it.active = true;
    it.t = 0;
    it.ttl = Math.max(0.05, o.ttl);
    it.size = o.size;
    it.alpha = o.alpha ?? 1;
    it.level = o.level ?? 2;
    it.base.copy(o.color);
    it.mat.color.copy(o.color);
    it.mesh.position.set(o.x, o.y ?? 0.04, o.z);
    it.mesh.rotation.set(o.upright ? 0 : -Math.PI / 2, 0, 0);
    it.mesh.scale.set(it.size, it.size, 1);
    it.mesh.visible = true;
  }

  /** 持续平片：流沙之类的长驻场地效果 */
  hold(key: string, o: HeldPlateOpts): HeldPlate {
    const existing = this.held.get(key);
    if (existing) {
      existing.setColor(o.color);
      existing.setSize(o.size);
      existing.mesh.position.set(o.x, o.y ?? 0.02, o.z);
      return existing;
    }
    const additive = o.additive ?? true;
    const mat = new THREE.MeshBasicMaterial({
      map: o.shape === 'disc' ? undefined : glowTexture(),
      color: o.color.clone(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const geo =
      o.shape === 'disc'
        ? new THREE.CircleGeometry(0.5, 9).rotateX(-Math.PI / 2)
        : new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(o.x, o.y ?? 0.02, o.z);
    mesh.renderOrder = 2;
    this.group.add(mesh);
    const plate: HeldPlate = {
      mesh,
      mat,
      setOpacity: (v: number): void => {
        mat.opacity = v;
      },
      setColor: (c: THREE.Color): void => {
        mat.color.copy(c);
      },
      setSize: (s: number): void => {
        mesh.scale.set(s, s, 1);
      },
      dispose: (): void => {
        mesh.removeFromParent();
        mat.dispose();
      },
    };
    plate.setSize(o.size);
    this.held.set(key, plate);
    return plate;
  }

  release(key: string): void {
    const it = this.held.get(key);
    if (!it) return;
    it.dispose();
    this.held.delete(key);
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
      const gain = levelGain(it.level, it.t * it.ttl, it.ttl);
      it.mat.color.copy(it.base).multiplyScalar(gain);
      it.mat.opacity = it.alpha * (1 - it.t) * Math.min(1, gain);
    }
  }

  clear(): void {
    for (const it of this.items) {
      it.active = false;
      it.mesh.visible = false;
    }
    for (const it of this.held.values()) it.dispose();
    this.held.clear();
    this.cursor = 0;
  }
}
