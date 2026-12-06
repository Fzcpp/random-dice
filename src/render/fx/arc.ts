// 积木三：弧。折线或曲线光束——弹道、电弧、激光、引力线、换位连线。
// 四种形态共用一套几何：两点直线（beam）、抖动折线（bolt）、沿弧线飞行的弹体（travel）、
// 沿路径铺开的光带（ribbon）。
import * as THREE from 'three';
import type { Side } from '../../core/types';
import { pathWorld, type WorldXZ } from '../layout';
import { levelGain, type GlowLevel } from './level';

export interface ArcHooks {
  /** 把目标 id 解析成世界坐标 */
  resolve: (id: number, out: THREE.Vector3) => boolean;
  /** 弹道命中落点 */
  onShotArrive: (x: number, y: number, z: number, color: THREE.Color) => void;
  /** 弹珠落点 */
  onPinArrive: (x: number, y: number, z: number, color: THREE.Color) => void;
  /** 弹道 / 弹珠的拖尾 */
  trail: (x: number, y: number, z: number, color: THREE.Color) => void;
  /** 暗杀弧线的拖尾 */
  trailPlain: (x: number, y: number, z: number, color: THREE.Color) => void;
}

// ———————————————————————— 直线光束 ————————————————————————

interface BeamItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  base: THREE.Color;
  active: boolean;
  t: number;
  ttl: number;
  width: number;
  level: GlowLevel;
}

/** 两点之间的一条发光直线（换位连线、克隆连线、激光首发） */
class Beams {
  readonly group = new THREE.Group();
  private readonly items: BeamItem[] = [];
  private cursor = 0;

  constructor(count: number) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 8;
      this.group.add(mesh);
      this.items.push({ mesh, mat, base: new THREE.Color(), active: false, t: 0, ttl: 0.2, width: 0.1, level: 2 });
    }
  }

  fire(sx: number, sy: number, sz: number, tx: number, ty: number, tz: number, color: THREE.Color, ttl = 0.22, width = 0.1, level: GlowLevel = 2): void {
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    it.active = true;
    it.t = 0;
    it.ttl = ttl;
    it.width = width;
    it.level = level;
    it.base.copy(color);
    it.mat.color.copy(color);
    it.mat.opacity = 0.9;
    it.mesh.position.set((sx + tx) / 2, (sy + ty) / 2, (sz + tz) / 2);
    it.mesh.scale.set(width, width * 0.6, Math.max(0.01, Math.hypot(tx - sx, ty - sy, tz - sz)));
    it.mesh.lookAt(tx, ty, tz);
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
      const f = 1 - it.t;
      const gain = levelGain(it.level, it.t * it.ttl, it.ttl);
      it.mat.color.copy(it.base).multiplyScalar(gain);
      it.mat.opacity = 0.9 * f * Math.min(1, gain);
      it.mesh.scale.x = it.width * (0.35 + 0.65 * f);
    }
  }

  clear(): void {
    for (const it of this.items) {
      it.active = false;
      it.mesh.visible = false;
    }
  }
}

// ———————————————————————— 抖动折线（电弧） ————————————————————————

const BOLT_SEGMENTS = 6;
/** 折线重排间隔（秒） */
const BOLT_RESHAPE = 0.045;

interface BoltItem {
  glow: THREE.Mesh;
  core: THREE.Mesh;
  glowMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  glowPos: Float32Array;
  corePos: Float32Array;
  glowGeo: THREE.BufferGeometry;
  coreGeo: THREE.BufferGeometry;
  base: THREE.Color;
  fx: number;
  fy: number;
  fz: number;
  tx: number;
  ty: number;
  tz: number;
  width: number;
  t: number;
  ttl: number;
  shaped: number;
  level: GlowLevel;
  active: boolean;
}

function boltGeometry(pos: Float32Array): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const index: number[] = [];
  for (let s = 0; s < BOLT_SEGMENTS; s++) {
    const a = s * 2;
    index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  geo.setIndex(index);
  return geo;
}

/**
 * 外层彩色辉光 + 白色内核，沿折线在两个敌人之间拉一条发光带。
 * 关闭深度测试，电弧始终画在敌人身上；前半段保持全亮、后半段淡出。
 */
class Bolts {
  readonly group = new THREE.Group();
  private readonly items: BoltItem[] = [];
  private cursor = 0;

  constructor(count: number) {
    for (let i = 0; i < count; i++) {
      const glowPos = new Float32Array((BOLT_SEGMENTS + 1) * 2 * 3);
      const corePos = new Float32Array((BOLT_SEGMENTS + 1) * 2 * 3);
      const glowGeo = boltGeometry(glowPos);
      const coreGeo = boltGeometry(corePos);
      const glowMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const coreMat = glowMat.clone();
      const glow = new THREE.Mesh(glowGeo, glowMat);
      const core = new THREE.Mesh(coreGeo, coreMat);
      glow.frustumCulled = false;
      core.frustumCulled = false;
      glow.visible = false;
      core.visible = false;
      glow.renderOrder = 8;
      core.renderOrder = 9;
      this.group.add(glow, core);
      this.items.push({
        glow,
        core,
        glowMat,
        coreMat,
        glowPos,
        corePos,
        glowGeo,
        coreGeo,
        base: new THREE.Color(),
        fx: 0,
        fy: 0,
        fz: 0,
        tx: 0,
        ty: 0,
        tz: 0,
        width: 0.11,
        t: 0,
        ttl: 0.3,
        shaped: 0,
        level: 2,
        active: false,
      });
    }
  }

  fire(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color, ttl = 0.15, width = 0.17, level: GlowLevel = 2): void {
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    it.fx = from.x;
    it.fy = from.y;
    it.fz = from.z;
    it.tx = to.x;
    it.ty = to.y;
    it.tz = to.z;
    it.width = width;
    it.t = 0;
    it.ttl = ttl;
    it.shaped = 0;
    it.level = level;
    it.active = true;
    it.base.copy(color);
    it.glowMat.color.copy(color);
    it.glow.visible = true;
    this.shape(it);
    this.fade(it);
  }

  /** 按当前端点重排折线：中间节点左右、上下抖动，两端收窄 */
  private shape(it: BoltItem): void {
    const dx = it.tx - it.fx;
    const dz = it.tz - it.fz;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const jitter = Math.min(0.34, len * 0.22);
    for (let s = 0; s <= BOLT_SEGMENTS; s++) {
      const k = s / BOLT_SEGMENTS;
      const edge = s === 0 || s === BOLT_SEGMENTS;
      const off = edge ? 0 : (Math.random() * 2 - 1) * jitter;
      const x = it.fx + dx * k + nx * off;
      const z = it.fz + dz * k + nz * off;
      const y = it.fy + (it.ty - it.fy) * k + (edge ? 0 : (Math.random() - 0.5) * 0.22);
      const w = it.width * (1 - Math.abs(k - 0.5) * 0.6);
      const p = s * 6;
      it.glowPos[p] = x + nx * w;
      it.glowPos[p + 1] = y;
      it.glowPos[p + 2] = z + nz * w;
      it.glowPos[p + 3] = x - nx * w;
      it.glowPos[p + 4] = y;
      it.glowPos[p + 5] = z - nz * w;
      const c = w * 0.3;
      it.corePos[p] = x + nx * c;
      it.corePos[p + 1] = y;
      it.corePos[p + 2] = z + nz * c;
      it.corePos[p + 3] = x - nx * c;
      it.corePos[p + 4] = y;
      it.corePos[p + 5] = z - nz * c;
    }
    it.glowGeo.attributes.position.needsUpdate = true;
    it.coreGeo.attributes.position.needsUpdate = true;
    it.shaped = it.t;
  }

  /** 前半段保持全亮，后半段线性淡出 */
  private fade(it: BoltItem): void {
    const f = it.t < 0.5 ? 1 : 1 - (it.t - 0.5) * 2;
    const gain = levelGain(it.level, it.t * it.ttl, it.ttl);
    it.glowMat.color.copy(it.base).multiplyScalar(gain);
    it.coreMat.opacity = f;
    it.glowMat.opacity = 0.85 * f * Math.min(1, gain);
  }

  update(dt: number): void {
    for (const it of this.items) {
      if (!it.active) continue;
      it.t += dt / it.ttl;
      if (it.t >= 1) {
        it.active = false;
        it.glow.visible = false;
        it.core.visible = false;
        continue;
      }
      if (it.t - it.shaped >= BOLT_RESHAPE / it.ttl) this.shape(it);
      this.fade(it);
    }
  }

  clear(): void {
    for (const it of this.items) {
      it.active = false;
      it.glow.visible = false;
      it.core.visible = false;
    }
  }
}

// ———————————————————————— 沿弧线飞行的弹体 ————————————————————————

interface TravelItem {
  mesh: THREE.Mesh;
  active: boolean;
  t: number;
  dur: number;
  delay: number;
  arc: number;
  sx: number;
  sy: number;
  sz: number;
  tx: number;
  ty: number;
  tz: number;
  target: number;
  spin: number;
  look: boolean;
  color: THREE.Color;
}

/**
 * 弹道 / 暗杀弧线 / 弹珠共用：一颗弹体沿抛物线从起点飞到终点。
 * delay 大于 0 时先等待（弹珠的逐跳、暗杀的延迟出手）。
 */
class Travels {
  readonly group = new THREE.Group();
  private readonly items: TravelItem[] = [];
  private readonly mats = new Map<number, THREE.MeshBasicMaterial>();
  private cursor = 0;

  constructor(count: number, geo: THREE.BufferGeometry) {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
      mesh.visible = false;
      this.group.add(mesh);
      this.items.push({
        mesh,
        active: false,
        t: 0,
        dur: 0.1,
        delay: 0,
        arc: 0.3,
        sx: 0,
        sy: 0,
        sz: 0,
        tx: 0,
        ty: 0,
        tz: 0,
        target: -1,
        spin: 0,
        look: false,
        color: new THREE.Color(),
      });
    }
  }

  private material(c: THREE.Color): THREE.MeshBasicMaterial {
    const hex = c.getHex();
    let m = this.mats.get(hex);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color: hex });
      this.mats.set(hex, m);
    }
    return m;
  }

  fire(o: {
    sx: number; sy: number; sz: number;
    tx: number; ty: number; tz: number;
    color: THREE.Color;
    dur: number;
    arc: number;
    delay?: number;
    target?: number;
    spin?: number;
    look?: boolean;
  }): void {
    const s = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    s.active = true;
    s.t = 0;
    s.dur = Math.max(0.05, o.dur);
    s.delay = o.delay ?? 0;
    s.arc = o.arc;
    s.sx = o.sx;
    s.sy = o.sy;
    s.sz = o.sz;
    s.tx = o.tx;
    s.ty = o.ty;
    s.tz = o.tz;
    s.target = o.target ?? -1;
    s.spin = o.spin ?? 0;
    s.look = o.look ?? false;
    s.color.copy(o.color);
    s.mesh.material = this.material(o.color);
    s.mesh.rotation.set(0, 0, 0);
    s.mesh.position.set(o.sx, o.sy, o.sz);
    s.mesh.visible = o.delay ? false : true;
  }

  update(
    dt: number,
    resolve: (id: number, out: THREE.Vector3) => boolean,
    onArrive: (x: number, y: number, z: number, color: THREE.Color) => void,
    trail: (x: number, y: number, z: number, color: THREE.Color) => void,
    tmp: THREE.Vector3,
  ): void {
    for (const s of this.items) {
      if (!s.active) continue;
      if (s.delay > 0) {
        s.delay -= dt;
        if (s.delay > 0) continue;
        s.mesh.visible = true;
      }
      if (s.target >= 0 && resolve(s.target, tmp)) {
        s.tx = tmp.x;
        s.ty = tmp.y;
        s.tz = tmp.z;
      }
      s.t += dt / s.dur;
      if (s.t >= 1) {
        s.active = false;
        s.mesh.visible = false;
        onArrive(s.tx, s.ty, s.tz, s.color);
        continue;
      }
      const k = s.t;
      const x = s.sx + (s.tx - s.sx) * k;
      const y = s.sy + (s.ty - s.sy) * k + Math.sin(k * Math.PI) * s.arc;
      const z = s.sz + (s.tz - s.sz) * k;
      s.mesh.position.set(x, y, z);
      if (s.look) s.mesh.lookAt(s.tx, s.ty, s.tz);
      if (s.spin) s.mesh.rotation.y += dt * s.spin;
      trail(x, y, z, s.color);
    }
  }

  clear(): void {
    for (const s of this.items) {
      s.active = false;
      s.mesh.visible = false;
    }
  }
}

// ———————————————————————— 沿路径铺开的光带 ————————————————————————

/** 激光光带最多采样点数 */
export const LASER_SAMPLES = 48;

export interface PathRibbon {
  glow: THREE.Mesh;
  core: THREE.Mesh;
  glowMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  glowPos: Float32Array;
  corePos: Float32Array;
  glowGeo: THREE.BufferGeometry;
  coreGeo: THREE.BufferGeometry;
  side: Side;
  from: number;
  head: number;
  hx: number;
  hz: number;
  seen: number;
  fade: number;
  color: THREE.Color;
}

function ribbonGeometry(pos: Float32Array): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const index: number[] = [];
  for (let s = 0; s < LASER_SAMPLES - 1; s++) {
    const a = s * 2;
    index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  geo.setIndex(index);
  return geo;
}

/**
 * 激光光带：沿路径从发射点（最前敌人）向后延伸到光带头部。
 * 外层彩色辉光 + 白色内核，关闭深度测试始终画在敌人之上；光束结束后 0.25 秒淡出。
 */
class Ribbons {
  readonly group = new THREE.Group();
  private readonly items = new Map<number, PathRibbon>();
  private readonly free: PathRibbon[] = [];
  private readonly a: WorldXZ = { x: 0, z: 0, angle: 0 };
  private readonly b: WorldXZ = { x: 0, z: 0, angle: 0 };

  private create(): PathRibbon {
    const glowPos = new Float32Array(LASER_SAMPLES * 2 * 3);
    const corePos = new Float32Array(LASER_SAMPLES * 2 * 3);
    const glowGeo = ribbonGeometry(glowPos);
    const coreGeo = ribbonGeometry(corePos);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const coreMat = glowMat.clone();
    const glow = new THREE.Mesh(glowGeo, glowMat);
    const core = new THREE.Mesh(coreGeo, coreMat);
    glow.frustumCulled = false;
    core.frustumCulled = false;
    glow.renderOrder = 8;
    core.renderOrder = 9;
    this.group.add(glow, core);
    return {
      glow,
      core,
      glowMat,
      coreMat,
      glowPos,
      corePos,
      glowGeo,
      coreGeo,
      side: 0,
      from: 0,
      head: 0,
      hx: 0,
      hz: 0,
      seen: 0,
      fade: 0,
      color: new THREE.Color(),
    };
  }

  get(id: number): PathRibbon | undefined {
    return this.items.get(id);
  }

  acquire(id: number, side: Side, from: number, frame: number, color: THREE.Color): PathRibbon {
    const it = this.free.pop() ?? this.create();
    it.side = side;
    it.from = from;
    it.head = from;
    it.fade = 0;
    it.seen = frame;
    it.color.copy(color);
    it.glowMat.color.copy(color);
    it.glow.visible = true;
    it.core.visible = true;
    this.items.set(id, it);
    return it;
  }

  /** 按当前光带头部重排光带：头部收窄成尖，起点一端最宽 */
  shape(it: PathRibbon, head: number, time: number): void {
    it.head = head;
    const span = Math.max(0, it.from - head);
    const n = Math.max(2, Math.min(LASER_SAMPLES, Math.ceil(span / 0.3) + 1));
    const pulse = 1 + Math.sin(time * 46) * 0.14;
    for (let i = 0; i < n; i++) {
      const dist = head + (span * i) / (n - 1);
      pathWorld(it.side, dist - 0.03, this.a);
      pathWorld(it.side, dist + 0.03, this.b);
      let dx = this.b.x - this.a.x;
      let dz = this.b.z - this.a.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      const nx = -dz;
      const nz = dx;
      const x = (this.a.x + this.b.x) / 2;
      const z = (this.a.z + this.b.z) / 2;
      if (i === 0) {
        it.hx = x;
        it.hz = z;
      }
      const w = (0.05 + 0.17 * (i / (n - 1))) * pulse;
      const c = w * 0.32;
      const p = i * 6;
      it.glowPos[p] = x + nx * w;
      it.glowPos[p + 1] = 0.44;
      it.glowPos[p + 2] = z + nz * w;
      it.glowPos[p + 3] = x - nx * w;
      it.glowPos[p + 4] = 0.44;
      it.glowPos[p + 5] = z - nz * w;
      it.corePos[p] = x + nx * c;
      it.corePos[p + 1] = 0.45;
      it.corePos[p + 2] = z + nz * c;
      it.corePos[p + 3] = x - nx * c;
      it.corePos[p + 4] = 0.45;
      it.corePos[p + 5] = z - nz * c;
    }
    it.glowGeo.setDrawRange(0, (n - 1) * 6);
    it.coreGeo.setDrawRange(0, (n - 1) * 6);
    it.glowGeo.attributes.position.needsUpdate = true;
    it.coreGeo.attributes.position.needsUpdate = true;
    it.glowMat.opacity = 0.8;
    it.coreMat.opacity = 1;
  }

  /** 本帧仍在场的激光在头部迸火花；已经结束的保持最后一段光带，0.25 秒内淡出后回收 */
  sweep(frame: number, dt: number, spark: (x: number, z: number, color: THREE.Color) => void): void {
    for (const [id, it] of this.items) {
      if (it.seen === frame) {
        spark(it.hx, it.hz, it.color);
        continue;
      }
      it.fade += dt / 0.25;
      if (it.fade >= 1) {
        it.glow.visible = false;
        it.core.visible = false;
        this.items.delete(id);
        this.free.push(it);
        continue;
      }
      const f = 1 - it.fade;
      it.glowMat.opacity = 0.8 * f;
      it.coreMat.opacity = f;
    }
  }

  clear(): void {
    for (const it of this.items.values()) {
      it.glow.visible = false;
      it.core.visible = false;
      this.free.push(it);
    }
    this.items.clear();
  }
}

export class ArcBlock {
  readonly group = new THREE.Group();
  /** 关掉后不再画弧线（降级模式） */
  enabled = true;
  private readonly beams: Beams;
  private readonly bolts: Bolts;
  private readonly shots: Travels;
  private readonly strikes: Travels;
  private readonly pins: Travels;
  private readonly ribbons: Ribbons;
  private readonly tmp = new THREE.Vector3();

  constructor() {
    const shotGeo = new THREE.OctahedronGeometry(0.085);
    shotGeo.scale(1, 1, 2.6);
    const strikeGeo = new THREE.OctahedronGeometry(0.2);
    strikeGeo.scale(1, 0.3, 1);
    const pinGeo = new THREE.IcosahedronGeometry(0.13, 1);
    this.beams = new Beams(12);
    this.bolts = new Bolts(24);
    this.shots = new Travels(140, shotGeo);
    this.strikes = new Travels(6, strikeGeo);
    this.pins = new Travels(48, pinGeo);
    this.ribbons = new Ribbons();
    this.group.add(this.beams.group, this.bolts.group, this.shots.group, this.strikes.group, this.pins.group, this.ribbons.group);
  }

  /** 降级模式：只留环、柱、字，弧线不再出现 */
  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      this.beams.clear();
      this.bolts.clear();
      this.shots.clear();
      this.strikes.clear();
      this.pins.clear();
      this.ribbons.clear();
    }
  }

  /** 两点直线光束 */
  beam(sx: number, sy: number, sz: number, tx: number, ty: number, tz: number, color: THREE.Color, ttl = 0.22, width = 0.1, level: GlowLevel = 2): void {
    if (!this.enabled) return;
    this.beams.fire(sx, sy, sz, tx, ty, tz, color, ttl, width, level);
  }

  /** 抖动折线电弧 */
  bolt(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color, ttl = 0.15, width = 0.17, level: GlowLevel = 2): void {
    if (!this.enabled) return;
    this.bolts.fire(from, to, color, ttl, width, level);
  }

  /** 弹道：飞向目标 id 的位置 */
  shot(from: THREE.Vector3, target: number, to: THREE.Vector3, color: THREE.Color, speed: number): void {
    if (!this.enabled) return;
    const dur = Math.min(0.34, Math.max(0.07, from.distanceTo(to) / speed));
    this.shots.fire({
      sx: from.x, sy: from.y, sz: from.z,
      tx: to.x, ty: to.y, tz: to.z,
      color, dur, arc: 0.3, target, look: true,
    });
  }

  /** 暗杀弧线：沿高弧线飞到对手格子 */
  strike(sx: number, sy: number, sz: number, tx: number, ty: number, tz: number, dur: number, color: THREE.Color): void {
    if (!this.enabled) return;
    this.strikes.fire({
      sx, sy, sz, tx, ty, tz,
      color, dur: Math.max(0.1, dur), arc: 1.8, spin: 20,
    });
  }

  /** 弹珠的一跳 */
  pin(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color, delay: number): void {
    if (!this.enabled) return;
    const dur = Math.min(0.24, Math.max(0.09, from.distanceTo(to) / 15));
    this.pins.fire({
      sx: from.x, sy: from.y, sz: from.z,
      tx: to.x, ty: to.y, tz: to.z,
      color, dur, arc: 0.42, delay,
    });
  }

  /** 沿路径的光带（激光） */
  ribbon(id: number): PathRibbon | undefined {
    if (!this.enabled) return undefined;
    return this.ribbons.get(id);
  }

  ribbonAcquire(id: number, side: Side, from: number, frame: number, color: THREE.Color): PathRibbon | undefined {
    if (!this.enabled) return undefined;
    const existing = this.ribbons.get(id);
    if (existing) {
      existing.seen = frame;
      existing.color.copy(color);
      existing.glowMat.color.copy(color);
      return existing;
    }
    return this.ribbons.acquire(id, side, from, frame, color);
  }

  ribbonShape(it: PathRibbon, head: number, time: number): void {
    if (!this.enabled) return;
    this.ribbons.shape(it, head, time);
  }

  ribbonSweep(frame: number, dt: number, spark: (x: number, z: number, color: THREE.Color) => void): void {
    this.ribbons.sweep(frame, dt, spark);
  }

  update(dt: number, hooks: ArcHooks): void {
    this.beams.update(dt);
    this.bolts.update(dt);
    this.shots.update(dt, hooks.resolve, hooks.onShotArrive, hooks.trail, this.tmp);
    this.strikes.update(dt, hooks.resolve, () => undefined, hooks.trailPlain, this.tmp);
    this.pins.update(dt, hooks.resolve, hooks.onPinArrive, hooks.trail, this.tmp);
  }

  clear(): void {
    this.beams.clear();
    this.bolts.clear();
    this.shots.clear();
    this.strikes.clear();
    this.pins.clear();
    this.ribbons.clear();
  }
}
