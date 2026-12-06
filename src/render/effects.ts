// 特效：粒子、冲击环、光柱、弹道、伤害数字，以及陷阱 / 毒雾 / 云 / 陨石的场景表现。
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ATOM_RADIUS, CLOUD_RADIUS, FACTORY_RADIUS, METEOR_DELAY, PATH_LENGTH, SAND_RADIUS, SPLASH_RADIUS, TOXIN_RADIUS } from '../core/balance';
import { BIG_ATOM_RADIUS } from '../core/traitData';
import type { Side } from '../core/types';
import type { Battle } from '../game/Battle';
import { glowTexture } from './arenaView';
import { Assets } from './assets';
import { WorldXZ, pathWorld, slotWorld } from './layout';
import type { Stage } from './stage';

const TAU = Math.PI * 2;
const SIDES: readonly Side[] = [0, 1];

export const FX_GOLD = new THREE.Color(0xffb648);
export const FX_RED = new THREE.Color(0xff5d6c);
export const FX_PURPLE = new THREE.Color(0xb18cff);
export const FX_ICE = new THREE.Color(0x9ccfff);
export const FX_GREEN = new THREE.Color(0x8ee34b);
export const FX_WHITE = new THREE.Color(0xffffff);
export const FX_FIRE = new THREE.Color(0xff8a3c);
/** 屏障：护盾蓝 */
export const FX_SHIELD = new THREE.Color(0x6fd3ff);
/** 治疗：薄荷绿 */
export const FX_HEAL = new THREE.Color(0x7dffb0);
/** 噤声：灰紫 */
export const FX_SILENCE = new THREE.Color(0x9aa0c8);
/** 连击：橙红 */
export const FX_COMBO = new THREE.Color(0xff7a59);
const FX_STEEL = new THREE.Color(0xcfd8ea);
/** 核弹：荧光黄绿 */
export const FX_NUKE = new THREE.Color(0xe6ff4d);
/** 泡泡：粉 */
export const FX_BUBBLE = new THREE.Color(0xffc4f0);
/** 沙：沙黄 */
export const FX_SAND = new THREE.Color(0xdcc08a);
/** 台风：淡蓝 */
export const FX_TYPHOON = new THREE.Color(0xa8c0ff);
/** 护盾骰的光幕：钢蓝 */
export const FX_WALL = new THREE.Color(0xb8d4ff);
/** 原子：亮青 */
export const FX_ATOM = new THREE.Color(0x7afcff);
/** 狂怒：猩红 */
export const FX_RAGE = new THREE.Color(0xff2e4d);
/** 美杜莎：蛇绿 */
export const FX_MEDUSA = new THREE.Color(0x6fe39a);
/** 海啸：浪花蓝 */
export const FX_TSUNAMI = new THREE.Color(0x5b8cff);

/** 弹珠每一跳的出发间隔（秒）：规则核心一次结算完所有弹射，表现层按跳数依次播放 */
const PIN_HOP = 0.07;
/** 激光光带最多采样点数 */
const LASER_SAMPLES = 48;
/** 滚石模型半径（与 assets/models/src/boulder.forma 一致） */
const BOULDER_RADIUS = 0.42;

// ———————————————————————— 粒子 ————————————————————————

class Particles {
  readonly points: THREE.Points;
  enabled = true;
  private readonly max: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly base: Float32Array;
  private readonly life: Float32Array;
  private readonly ttl: Float32Array;
  private readonly grav: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private cursor = 0;

  constructor(max: number) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.base = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.ttl = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.28,
      map: glowTexture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, c: THREE.Color, ttl: number, grav = 0): void {
    if (!this.enabled) return;
    const i = this.cursor;
    this.cursor = (i + 1) % this.max;
    const k = i * 3;
    this.pos[k] = x;
    this.pos[k + 1] = y;
    this.pos[k + 2] = z;
    this.vel[k] = vx;
    this.vel[k + 1] = vy;
    this.vel[k + 2] = vz;
    this.base[k] = c.r;
    this.base[k + 1] = c.g;
    this.base[k + 2] = c.b;
    this.life[i] = ttl;
    this.ttl[i] = ttl;
    this.grav[i] = grav;
  }

  /** 朝四周迸发；up 越大越向上 */
  burst(x: number, y: number, z: number, color: THREE.Color, count: number, speed: number, ttl: number, grav = 0, up = 0.5): void {
    if (!this.enabled) return;
    for (let n = 0; n < count; n++) {
      const a = Math.random() * TAU;
      const phi = 0.15 + Math.random() * 1.2;
      const s = speed * (0.35 + Math.random() * 0.65);
      this.emit(
        x,
        y,
        z,
        Math.cos(a) * Math.cos(phi) * s,
        Math.sin(phi) * s + up * speed * 0.5,
        Math.sin(a) * Math.cos(phi) * s,
        color,
        ttl * (0.6 + Math.random() * 0.4),
        grav,
      );
    }
  }

  update(dt: number): void {
    const { pos, vel, col, base, life, ttl, grav, max } = this;
    const damp = 1 - Math.min(1, dt * 2.2);
    for (let i = 0; i < max; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      const k = i * 3;
      if (life[i] <= 0) {
        col[k] = 0;
        col[k + 1] = 0;
        col[k + 2] = 0;
        continue;
      }
      vel[k + 1] -= grav[i] * dt;
      vel[k] *= damp;
      vel[k + 1] *= damp;
      vel[k + 2] *= damp;
      pos[k] += vel[k] * dt;
      pos[k + 1] += vel[k + 1] * dt;
      pos[k + 2] += vel[k + 2] * dt;
      if (pos[k + 1] < 0.03) {
        pos[k + 1] = 0.03;
        vel[k + 1] *= -0.35;
      }
      const f = life[i] / ttl[i];
      col[k] = base[k] * f;
      col[k + 1] = base[k + 1] * f;
      col[k + 2] = base[k + 2] * f;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    this.col.fill(0);
    this.geo.attributes.color.needsUpdate = true;
  }
}

// ———————————————————————— 冲击环 ————————————————————————

interface RingItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  t: number;
  ttl: number;
  s0: number;
  s1: number;
  alpha: number;
  active: boolean;
}

class Rings {
  readonly group = new THREE.Group();
  private readonly items: RingItem[] = [];
  private cursor = 0;

  constructor(count: number) {
    const geo = new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);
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
      this.items.push({ mesh, mat, t: 0, ttl: 1, s0: 1, s1: 1, alpha: 1, active: false });
    }
  }

  spawn(x: number, y: number, z: number, color: THREE.Color, s0: number, s1: number, ttl: number, alpha = 1): void {
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    it.active = true;
    it.t = 0;
    it.ttl = ttl;
    it.s0 = s0;
    it.s1 = s1;
    it.alpha = alpha;
    it.mat.color.copy(color);
    it.mesh.position.set(x, y, z);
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
      const e = 1 - (1 - it.t) * (1 - it.t);
      const s = it.s0 + (it.s1 - it.s0) * e;
      it.mesh.scale.set(s, 1, s);
      it.mat.opacity = it.alpha * (1 - it.t);
    }
  }

  clear(): void {
    for (const it of this.items) {
      it.active = false;
      it.mesh.visible = false;
    }
  }
}

// ———————————————————————— 光柱 ————————————————————————

interface PillarItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  t: number;
  ttl: number;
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

class Pillars {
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
      this.items.push({ mesh, mat, t: 0, ttl: 0.5, active: false });
    }
  }

  spawn(x: number, z: number, color: THREE.Color, ttl = 0.5, height = 2.6): void {
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    it.active = true;
    it.t = 0;
    it.ttl = ttl;
    it.mat.color.copy(color);
    it.mesh.position.set(x, 0.03, z);
    it.mesh.scale.set(1, height, 1);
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
      it.mat.opacity = (1 - it.t) * 0.9;
      const w = 1 - it.t * 0.45;
      it.mesh.scale.x = w;
      it.mesh.scale.z = w;
    }
  }

  clear(): void {
    for (const it of this.items) {
      it.active = false;
      it.mesh.visible = false;
    }
  }
}

// ———————————————————————— 弹道 ————————————————————————

interface Shot {
  mesh: THREE.Mesh;
  active: boolean;
  t: number;
  dur: number;
  sx: number;
  sy: number;
  sz: number;
  target: number;
  tx: number;
  ty: number;
  tz: number;
  color: THREE.Color;
}

class Shots {
  readonly group = new THREE.Group();
  private readonly items: Shot[] = [];
  private readonly mats = new Map<number, THREE.MeshBasicMaterial>();
  private readonly tmp = new THREE.Vector3();
  private cursor = 0;

  constructor(count: number) {
    const geo = new THREE.OctahedronGeometry(0.085);
    geo.scale(1, 1, 2.6);
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geo, this.material(FX_WHITE));
      mesh.visible = false;
      this.group.add(mesh);
      this.items.push({ mesh, active: false, t: 0, dur: 0.1, sx: 0, sy: 0, sz: 0, target: -1, tx: 0, ty: 0, tz: 0, color: new THREE.Color() });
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

  fire(from: THREE.Vector3, target: number, to: THREE.Vector3, color: THREE.Color, speed: number): void {
    const s = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    s.active = true;
    s.t = 0;
    s.sx = from.x;
    s.sy = from.y;
    s.sz = from.z;
    s.target = target;
    s.tx = to.x;
    s.ty = to.y;
    s.tz = to.z;
    s.color.copy(color);
    s.dur = Math.min(0.34, Math.max(0.07, from.distanceTo(to) / speed));
    s.mesh.material = this.material(color);
    s.mesh.position.copy(from);
    s.mesh.visible = true;
  }

  update(
    dt: number,
    resolve: (id: number, out: THREE.Vector3) => boolean,
    onArrive: (x: number, y: number, z: number, color: THREE.Color) => void,
    trail: (x: number, y: number, z: number, color: THREE.Color) => void,
  ): void {
    for (const s of this.items) {
      if (!s.active) continue;
      if (s.target >= 0 && resolve(s.target, this.tmp)) {
        s.tx = this.tmp.x;
        s.ty = this.tmp.y;
        s.tz = this.tmp.z;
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
      const y = s.sy + (s.ty - s.sy) * k + Math.sin(k * Math.PI) * 0.3;
      const z = s.sz + (s.tz - s.sz) * k;
      s.mesh.position.set(x, y, z);
      s.mesh.lookAt(s.tx, s.ty, s.tz);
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

// ———————————————————————— 暗杀弹道 ————————————————————————

interface StrikeShot {
  mesh: THREE.Mesh;
  active: boolean;
  t: number;
  dur: number;
  sx: number;
  sy: number;
  sz: number;
  tx: number;
  ty: number;
  tz: number;
}

/** 刺客的暗杀弹道：沿高弧线从己方格子飞到对手格子，历时固定 */
class Strikes {
  readonly group = new THREE.Group();
  private readonly items: StrikeShot[] = [];
  private cursor = 0;

  constructor(count: number) {
    const geo = new THREE.OctahedronGeometry(0.2);
    geo.scale(1, 0.3, 1);
    const mat = new THREE.MeshBasicMaterial({ color: FX_STEEL });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.items.push({ mesh, active: false, t: 0, dur: 1, sx: 0, sy: 0, sz: 0, tx: 0, ty: 0, tz: 0 });
    }
  }

  fire(sx: number, sy: number, sz: number, tx: number, ty: number, tz: number, dur: number): void {
    const s = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    s.active = true;
    s.t = 0;
    s.dur = dur;
    s.sx = sx;
    s.sy = sy;
    s.sz = sz;
    s.tx = tx;
    s.ty = ty;
    s.tz = tz;
    s.mesh.position.set(sx, sy, sz);
    s.mesh.visible = true;
  }

  update(dt: number, trail: (x: number, y: number, z: number) => void): void {
    for (const s of this.items) {
      if (!s.active) continue;
      s.t += dt / s.dur;
      if (s.t >= 1) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const k = s.t;
      const x = s.sx + (s.tx - s.sx) * k;
      const y = s.sy + (s.ty - s.sy) * k + Math.sin(k * Math.PI) * 1.8;
      const z = s.sz + (s.tz - s.sz) * k;
      s.mesh.position.set(x, y, z);
      s.mesh.rotation.y += dt * 20;
      trail(x, y, z);
    }
  }

  clear(): void {
    for (const s of this.items) {
      s.active = false;
      s.mesh.visible = false;
    }
  }
}

// ———————————————————————— 电弧 ————————————————————————

const BOLT_SEGMENTS = 6;
/** 折线重排间隔（秒）：每隔这么久换一次抖动形状，看起来像闪烁的电弧 */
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
 * 改造电力的弹射电弧：外层彩色辉光 + 白色内核，沿折线在两个敌人之间拉一条发光带。
 * 关闭深度测试，电弧始终画在敌人身上；0.4 秒内每 45 毫秒重排一次折线，前半段保持全亮、后半段淡出。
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
        active: false,
      });
    }
  }

  fire(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color, ttl = 0.4, width = 0.17): void {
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
    it.active = true;
    it.glowMat.color.copy(color);
    it.glow.visible = true;
    it.core.visible = true;
    this.shape(it);
    this.fade(it);
  }

  /** 按当前端点重排折线：中间节点左右、上下抖动，两端收窄 */
  private shape(it: BoltItem): void {
    const dx = it.tx - it.fx;
    const dz = it.tz - it.fz;
    const len = Math.hypot(dx, dz) || 1;
    // 垂直于连线的水平方向：给折线加宽，并让中间节点左右抖动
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
    it.glowMat.opacity = 0.85 * f;
    it.coreMat.opacity = f;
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

// ———————————————————————— 弹珠 ————————————————————————

interface PinItem {
  mesh: THREE.Mesh;
  active: boolean;
  delay: number;
  t: number;
  dur: number;
  sx: number;
  sy: number;
  sz: number;
  tx: number;
  ty: number;
  tz: number;
  color: THREE.Color;
}

/** 弹珠：一颗小球沿高弧线在敌人之间弹跳；每一跳延后 PIN_HOP 秒出发，依次播放 */
class Pinballs {
  readonly group = new THREE.Group();
  private readonly items: PinItem[] = [];
  private cursor = 0;

  constructor(count: number) {
    const geo = new THREE.IcosahedronGeometry(0.13, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffe3f2 });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.items.push({
        mesh,
        active: false,
        delay: 0,
        t: 0,
        dur: 0.1,
        sx: 0,
        sy: 0,
        sz: 0,
        tx: 0,
        ty: 0,
        tz: 0,
        color: new THREE.Color(),
      });
    }
  }

  fire(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color, delay: number): void {
    const s = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    s.active = true;
    s.delay = delay;
    s.t = 0;
    s.sx = from.x;
    s.sy = from.y;
    s.sz = from.z;
    s.tx = to.x;
    s.ty = to.y;
    s.tz = to.z;
    s.color.copy(color);
    s.dur = Math.min(0.24, Math.max(0.09, from.distanceTo(to) / 15));
    s.mesh.position.copy(from);
    s.mesh.visible = false;
  }

  update(
    dt: number,
    onArrive: (x: number, y: number, z: number, color: THREE.Color) => void,
    trail: (x: number, y: number, z: number, color: THREE.Color) => void,
  ): void {
    for (const s of this.items) {
      if (!s.active) continue;
      if (s.delay > 0) {
        s.delay -= dt;
        if (s.delay > 0) continue;
        s.mesh.visible = true;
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
      const y = s.sy + (s.ty - s.sy) * k + Math.sin(k * Math.PI) * 0.42;
      const z = s.sz + (s.tz - s.sz) * k;
      s.mesh.position.set(x, y, z);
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

// ———————————————————————— 直线光束 ————————————————————————

interface BeamItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  t: number;
  ttl: number;
  width: number;
}

/** 两点之间的一条发光直线（激光的发射瞬间、克隆的连线），在 ttl 秒内淡出 */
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
      this.items.push({ mesh, mat, active: false, t: 0, ttl: 0.2, width: 0.1 });
    }
  }

  fire(sx: number, sy: number, sz: number, tx: number, ty: number, tz: number, color: THREE.Color, ttl = 0.22, width = 0.1): void {
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    it.active = true;
    it.t = 0;
    it.ttl = ttl;
    it.width = width;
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
      it.mat.opacity = 0.9 * f;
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

// ———————————————————————— 沿路径的激光光带 ————————————————————————

interface PathBeam {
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
class PathBeams {
  readonly group = new THREE.Group();
  private readonly items = new Map<number, PathBeam>();
  private readonly free: PathBeam[] = [];
  private readonly a: WorldXZ = { x: 0, z: 0, angle: 0 };
  private readonly b: WorldXZ = { x: 0, z: 0, angle: 0 };

  private create(): PathBeam {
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
    };
  }

  get(id: number): PathBeam | undefined {
    return this.items.get(id);
  }

  acquire(id: number, side: Side, from: number, frame: number): PathBeam {
    const it = this.free.pop() ?? this.create();
    it.side = side;
    it.from = from;
    it.head = from;
    it.fade = 0;
    it.seen = frame;
    it.glow.visible = true;
    it.core.visible = true;
    this.items.set(id, it);
    return it;
  }

  /** 按当前光带头部重排光带：头部收窄成尖，起点一端最宽 */
  shape(it: PathBeam, head: number, time: number): void {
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
  sweep(frame: number, dt: number, spark: (x: number, z: number) => void): void {
    for (const [id, it] of this.items) {
      if (it.seen === frame) {
        spark(it.hx, it.hz);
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

// ———————————————————————— 飘字 ————————————————————————

class Floaters {
  private readonly pool: HTMLElement[] = [];
  private cursor = 0;

  constructor(root: HTMLElement, count: number) {
    for (let i = 0; i < count; i++) {
      const el = document.createElement('div');
      el.className = 'floater';
      el.style.display = 'none';
      root.appendChild(el);
      this.pool.push(el);
    }
  }

  spawn(x: number, y: number, text: string, cls: string): void {
    const el = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.pool.length;
    el.className = 'floater ' + cls;
    el.textContent = text;
    el.style.left = x.toFixed(1) + 'px';
    el.style.top = y.toFixed(1) + 'px';
    el.style.display = 'block';
    for (const a of el.getAnimations()) a.cancel();
    const anim = el.animate(
      [
        { transform: 'translate(-50%, -50%) translateY(0) scale(0.6)', opacity: 0 },
        { transform: 'translate(-50%, -50%) translateY(-12px) scale(1.12)', opacity: 1, offset: 0.16 },
        { transform: 'translate(-50%, -50%) translateY(-30px) scale(1)', opacity: 1, offset: 0.7 },
        { transform: 'translate(-50%, -50%) translateY(-40px) scale(0.95)', opacity: 0 },
      ],
      { duration: 780, easing: 'ease-out', fill: 'forwards' },
    );
    anim.onfinish = (): void => {
      el.style.display = 'none';
    };
  }

  clear(): void {
    for (const el of this.pool) {
      for (const a of el.getAnimations()) a.cancel();
      el.style.display = 'none';
    }
  }
}

// ———————————————————————— 场地效果 ————————————————————————

interface FieldItem {
  obj: THREE.Object3D;
  mat: THREE.Material | null;
  seen: number;
  age: number;
}

/** 受光的小物件（地雷、工厂）：自带材质，颜色随点数变化 */
interface LitItem {
  obj: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  seen: number;
  age: number;
}

/** 护盾光幕：半透明发光体，透明度随剩余时间变化 */
interface WallItem {
  obj: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  seen: number;
  age: number;
}

/** 原子：绕骰子旋转的小球，数量随点数变化 */
interface AtomItem {
  group: THREE.Group;
  meshes: THREE.Mesh[];
  seen: number;
}

function trapGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [new THREE.ConeGeometry(0.075, 0.36, 5).translate(0, 0.18, 0)];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU;
    parts.push(
      new THREE.ConeGeometry(0.055, 0.26, 5)
        .rotateZ(-0.6)
        .rotateY(-a)
        .translate(Math.cos(a) * 0.15, 0.1, Math.sin(a) * 0.15),
    );
  }
  return mergeGeometries(parts) as THREE.BufferGeometry;
}

/** 流沙：贴地的低面数圆盘（单位半径，按流沙半径缩放） */
function sandGeometry(): THREE.BufferGeometry {
  return new THREE.CircleGeometry(1, 9).rotateX(-Math.PI / 2);
}

/** 地雷：扁圆盘 + 引信 */
function mineGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    new THREE.CylinderGeometry(0.16, 0.2, 0.07, 8).translate(0, 0.035, 0),
    new THREE.CylinderGeometry(0.05, 0.05, 0.05, 6).translate(0, 0.095, 0),
  ]) as THREE.BufferGeometry;
}

/** 地雷工厂：厂房 + 料仓 + 烟囱 */
function factoryGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    new THREE.BoxGeometry(0.34, 0.24, 0.34).translate(0, 0.12, 0),
    new THREE.BoxGeometry(0.14, 0.1, 0.14).translate(-0.08, 0.29, -0.08),
    new THREE.CylinderGeometry(0.06, 0.08, 0.26, 6).translate(0.09, 0.36, 0.09),
  ]) as THREE.BufferGeometry;
}

/** 护盾：横在路径上的一面光幕（宽沿路径的法线方向） */
function wallGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    new THREE.BoxGeometry(0.96, 0.5, 0.05).translate(0, 0.3, 0),
    new THREE.BoxGeometry(0.7, 0.22, 0.05).translate(0, 0.64, 0),
  ]) as THREE.BufferGeometry;
}

/** 海啸：三层浪头，浪尖朝向路径起点（-Z） */
function waveGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    new THREE.BoxGeometry(1.0, 0.3, 0.34).translate(0, 0.15, 0),
    new THREE.BoxGeometry(0.86, 0.24, 0.2).translate(0, 0.4, -0.08),
    new THREE.BoxGeometry(0.5, 0.14, 0.12).translate(0, 0.58, -0.15),
  ]) as THREE.BufferGeometry;
}

export class Effects {
  readonly particles = new Particles(900);
  private readonly stage: Stage;
  private readonly assets: Assets;
  private readonly root = new THREE.Group();
  private readonly rings = new Rings(28);
  private readonly pillars = new Pillars(18);
  private readonly shots = new Shots(140);
  private readonly strikes = new Strikes(6);
  private readonly bolts = new Bolts(24);
  private readonly pinballs = new Pinballs(48);
  private readonly beams = new Beams(8);
  private readonly pathBeams = new PathBeams();
  private readonly floaters: Floaters;
  private readonly traps = new Map<number, FieldItem>();
  private readonly toxins = new Map<number, FieldItem>();
  private readonly sands = new Map<number, FieldItem>();
  private readonly sandClouds = new Map<number, FieldItem>();
  private readonly mines = new Map<number, LitItem>();
  private readonly factories = new Map<number, LitItem>();
  private readonly shields = new Map<number, WallItem>();
  private readonly waves = new Map<number, LitItem>();
  private readonly atoms = new Map<string, AtomItem>();
  private readonly clouds = new Map<number, { obj: THREE.Group; seen: number; age: number; side: number; dist: number }>();
  private readonly meteors = new Map<string, { obj: THREE.Mesh; seen: number }>();
  private readonly boulders = new Map<string, { obj: THREE.Object3D; seen: number }>();
  private readonly trapGeo = trapGeometry();
  private readonly sandGeo = sandGeometry();
  private readonly mineGeo = mineGeometry();
  private readonly factoryGeo = factoryGeometry();
  private readonly wallGeo = wallGeometry();
  private readonly waveGeo = waveGeometry();
  private readonly atomGeo = new THREE.IcosahedronGeometry(0.1, 0);
  private readonly atomMat = new THREE.MeshBasicMaterial({ color: FX_ATOM });
  private readonly toxinGeo = new THREE.SphereGeometry(1, 18, 8, 0, TAU, 0, Math.PI / 2);
  private readonly puffGeo = new THREE.IcosahedronGeometry(0.32, 1);
  private readonly rockGeo = new THREE.DodecahedronGeometry(0.25, 0);
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpXZ: WorldXZ = { x: 0, z: 0, angle: 0 };
  private readonly screen = { x: 0, y: 0, visible: false };
  private frame = 0;

  constructor(stage: Stage, floaterRoot: HTMLElement, assets: Assets) {
    this.stage = stage;
    this.assets = assets;
    this.floaters = new Floaters(floaterRoot, 44);
    this.root.add(
      this.particles.points,
      this.rings.group,
      this.pillars.group,
      this.shots.group,
      this.strikes.group,
      this.bolts.group,
      this.pinballs.group,
      this.beams.group,
      this.pathBeams.group,
    );
    stage.scene.add(this.root);
  }

  setParticles(on: boolean): void {
    this.particles.enabled = on;
  }

  shake(amount: number): void {
    this.stage.shake(amount);
  }

  // ———————————————————————— 事件特效 ————————————————————————

  summon(x: number, z: number, color: THREE.Color): void {
    this.rings.spawn(x, 0.07, z, color, 0.3, 1.05, 0.45, 0.9);
    this.particles.burst(x, 0.25, z, color, 10, 2.2, 0.4, 0, 0.7);
  }

  merge(x: number, z: number, color: THREE.Color): void {
    this.rings.spawn(x, 0.08, z, FX_GOLD, 0.4, 1.5, 0.5);
    this.rings.spawn(x, 0.09, z, color, 0.2, 0.9, 0.35, 0.8);
    this.pillars.spawn(x, z, FX_GOLD, 0.5, 2.4);
    this.particles.burst(x, 0.5, z, FX_GOLD, 18, 3.2, 0.55, 4, 0.9);
  }

  transform(x: number, z: number): void {
    this.rings.spawn(x, 0.08, z, FX_PURPLE, 0.9, 0.3, 0.4, 0.9);
    this.particles.burst(x, 0.5, z, FX_PURPLE, 8, 1.8, 0.4, 0, 0.6);
  }

  destroy(x: number, z: number): void {
    this.particles.burst(x, 0.4, z, FX_RED, 16, 3.2, 0.5, 6, 0.6);
    this.rings.spawn(x, 0.08, z, FX_RED, 0.3, 1.0, 0.35, 0.8);
  }

  power(x: number, z: number, color: THREE.Color): void {
    this.pillars.spawn(x, z, color, 0.6, 3.2);
    this.rings.spawn(x, 0.08, z, color, 0.3, 1.2, 0.5, 0.9);
    this.particles.burst(x, 0.7, z, color, 8, 1.6, 0.6, -1.5, 0.9);
  }

  frost(x: number, z: number): void {
    this.rings.spawn(x, 0.08, z, FX_ICE, 0.4, 2.6, 0.6, 0.7);
  }

  shot(from: THREE.Vector3, target: number, to: THREE.Vector3, color: THREE.Color, speed = 17): void {
    this.shots.fire(from, target, to, color, speed);
  }

  /** 重击落点：地面冲击环 + 碎屑 */
  smite(x: number, y: number, z: number, color: THREE.Color): void {
    this.rings.spawn(x, 0.08, z, color, 0.3, 1.7, 0.45, 0.9);
    this.particles.burst(x, y, z, color, 14, 3.6, 0.45, 6, 0.7);
    this.particles.burst(x, y, z, FX_GOLD, 6, 2.4, 0.3, 0, 0.4);
  }

  /** 本垒打：怪物被击飞时的金色火花与飘字 */
  homeRun(x: number, y: number, z: number): void {
    this.particles.burst(x, y, z, FX_GOLD, 22, 4.2, 0.6, 4, 0.9);
    this.rings.spawn(x, 0.08, z, FX_GOLD, 0.4, 2.2, 0.5, 0.9);
    this.number(x, y + 0.9, z, '本垒打！', 'homerun');
  }

  spark(x: number, y: number, z: number, color: THREE.Color, crit: boolean): void {
    this.particles.burst(x, y, z, crit ? FX_GOLD : color, crit ? 10 : 3, crit ? 3 : 1.6, 0.28, 0, 0.4);
  }

  kill(x: number, y: number, z: number, color: THREE.Color, boss: boolean): void {
    this.particles.burst(x, y, z, color, boss ? 46 : 12, boss ? 4.6 : 2.6, boss ? 0.8 : 0.45, 5, 0.6);
    if (boss) {
      this.rings.spawn(x, 0.08, z, FX_GOLD, 0.5, 3.2, 0.7);
      this.rings.spawn(x, 0.09, z, color, 0.3, 2.0, 0.5, 0.8);
      this.pillars.spawn(x, z, color, 0.8, 3.6);
      this.shake(0.16);
    }
  }

  leak(x: number, z: number): void {
    this.rings.spawn(x, 0.08, z, FX_RED, 0.4, 2.2, 0.55);
    this.rings.spawn(x, 0.09, z, FX_RED, 0.2, 1.2, 0.4, 0.8);
    this.particles.burst(x, 0.4, z, FX_RED, 20, 3.4, 0.6, 5, 0.8);
  }

  bossSpawn(x: number, z: number): void {
    this.rings.spawn(x, 0.08, z, FX_RED, 0.5, 3.0, 0.8);
    this.pillars.spawn(x, z, FX_RED, 0.9, 4);
    this.particles.burst(x, 0.5, z, FX_RED, 26, 3.6, 0.7, 4, 0.7);
  }

  skill(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_RED, 1.3, 0.35, 0.45, 0.9);
  }

  /** 刺客的暗杀弹道：从己方格子沿弧线飞到对手格子，历时 delay 秒 */
  assassinate(fromX: number, fromZ: number, toX: number, toZ: number, delay: number): void {
    this.rings.spawn(fromX, 0.09, fromZ, FX_STEEL, 0.2, 1.0, 0.35, 0.8);
    this.strikes.fire(fromX, 0.7, fromZ, toX, 0.7, toZ, Math.max(0.1, delay));
  }

  /** 暗杀落空：目标格上只剩一圈淡淡的环 */
  fizzle(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_STEEL, 0.3, 0.9, 0.4, 0.5);
  }

  /** 改造电力：电弧从上一个目标跳到下一个目标 */
  arc(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color): void {
    this.bolts.fire(from, to, color);
    this.particles.burst(to.x, to.y, to.z, color, 4, 1.8, 0.22, 0, 0.3);
    // 落点电环：每个弹射目标脚下一圈，标出这一跳打到了谁
    this.rings.spawn(to.x, 0.09, to.z, color, 0.16, 0.6, 0.24, 0.85);
  }

  /** 雪球满层爆炸：冰环 + 碎雪 */
  snowBoom(x: number, z: number): void {
    this.rings.spawn(x, 0.08, z, FX_ICE, 0.3, SPLASH_RADIUS * 1.15, 0.45, 0.9);
    this.rings.spawn(x, 0.09, z, FX_WHITE, 0.2, SPLASH_RADIUS * 0.7, 0.3, 0.7);
    this.particles.burst(x, 0.4, z, FX_WHITE, 16, 3, 0.5, 3, 0.8);
  }

  /** 即死：暗紫爆散 + 飘字 */
  insta(x: number, y: number, z: number): void {
    this.particles.burst(x, y, z, FX_PURPLE, 20, 3.4, 0.55, 2, 0.9);
    this.rings.spawn(x, 0.08, z, FX_PURPLE, 1.2, 0.25, 0.4, 0.9);
    this.pillars.spawn(x, z, FX_PURPLE, 0.45, 2.2);
    this.number(x, y + 0.7, z, '即死', 'insta');
  }

  /** 破碎成长判定：成功是绿环与「成长 +1」，失败是红环与「失败 −1」 */
  grow(x: number, z: number, up: boolean): void {
    const c = up ? FX_GREEN : FX_RED;
    this.rings.spawn(x, 0.08, z, c, 0.3, 1.1, 0.4, 0.9);
    this.particles.burst(x, 0.5, z, c, 8, up ? 1.8 : 1.2, 0.4, 0, up ? 0.9 : 0.2);
    this.number(x, 1.1, z, up ? '成长 +1' : '失败 −1', up ? 'grow' : 'wilt');
  }

  /** 破碎成长 1 点失败：骰子被摧毁 */
  shatter(x: number, z: number): void {
    this.number(x, 1.1, z, '破碎', 'wilt');
  }

  /** 波浪增幅：两圈扩散环 + 上扬的水花 + 「增幅 ×N」飘字 */
  amp(x: number, z: number, level: number, color: THREE.Color): void {
    this.rings.spawn(x, 0.08, z, color, 0.3, 1.5, 0.55, 0.9);
    this.rings.spawn(x, 0.09, z, FX_WHITE, 0.2, 0.9, 0.4, 0.6);
    this.particles.burst(x, 0.5, z, color, 10, 2, 0.5, -1.2, 0.9);
    this.number(x, 1.1, z, '增幅 ×' + level, 'amp');
  }

  /** 波浪溅射：按当前溅射范围在目标脚下画一圈 */
  wave(x: number, z: number, radius: number, color: THREE.Color): void {
    if (radius <= 0) return;
    this.rings.spawn(x, 0.09, z, color, 0.2, radius, 0.35, 0.7);
  }

  /** 克隆：母体到复制体的一道连线 + 复制体脚下的双环 + 「克隆」飘字 */
  clone(fromX: number, fromZ: number, toX: number, toZ: number, color: THREE.Color): void {
    this.beams.fire(fromX, 0.55, fromZ, toX, 0.4, toZ, color, 0.3, 0.12);
    this.rings.spawn(toX, 0.08, toZ, color, 0.3, 1.1, 0.45, 0.9);
    this.rings.spawn(toX, 0.09, toZ, FX_WHITE, 0.15, 0.6, 0.3, 0.6);
    this.particles.burst(toX, 0.3, toZ, color, 12, 2.2, 0.45, 0, 0.8);
    this.number(toX, 1.1, toZ, '克隆', 'clone');
  }

  /** 弹珠的一跳：from 为起点（骰子或上一个目标），to 为这一跳的目标；第 k 跳延后 k × PIN_HOP 秒出发 */
  pin(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color, k: number): void {
    this.pinballs.fire(from, to, color, k * PIN_HOP);
  }

  /** 激光发射：骰子到最前敌人之间的一道闪光；沿路径的光带由 syncFields 按 b.lasers 绘制 */
  laser(from: THREE.Vector3, x: number, z: number, color: THREE.Color): void {
    this.beams.fire(from.x, from.y, from.z, x, 0.45, z, color, 0.2, 0.14);
    this.particles.burst(x, 0.45, z, color, 8, 2.4, 0.3, 0, 0.4);
  }


  /** 换位：两格之间的一道连线 + 两格各一圈收束环 + 「换位」飘字 */
  swap(x1: number, z1: number, x2: number, z2: number, color: THREE.Color): void {
    this.beams.fire(x1, 0.55, z1, x2, 0.55, z2, color, 0.3, 0.12);
    this.rings.spawn(x1, 0.08, z1, color, 0.9, 0.3, 0.4, 0.9);
    this.rings.spawn(x2, 0.08, z2, color, 0.9, 0.3, 0.4, 0.9);
    this.number((x1 + x2) / 2, 1.1, (z1 + z2) / 2, '换位', 'swap');
  }

  /** 传送：敌人被收进骰子，脚下收束的环 + 骰子上的环 + 「传送」飘字 */
  teleport(fromX: number, fromZ: number, toX: number, toZ: number, color: THREE.Color): void {
    this.rings.spawn(fromX, 0.09, fromZ, color, 1.2, 0.15, 0.4, 0.9);
    this.rings.spawn(toX, 0.09, toZ, color, 0.2, 0.9, 0.4, 0.9);
    this.particles.burst(fromX, 0.5, fromZ, color, 10, 2.4, 0.4, 0, 0.6);
    this.number(toX, 1.1, toZ, '传送', 'teleport');
  }

  /** 放出：存下的敌人被放到某侧出生门 */
  release(x: number, z: number, count: number, color: THREE.Color): void {
    this.rings.spawn(x, 0.09, z, color, 0.3, 1.4, 0.5, 0.9);
    this.particles.burst(x, 0.5, z, color, 12, 2.6, 0.5, 0, 0.7);
    this.number(x, 1.2, z, '放出 ×' + count, 'release');
  }

  /** 耗尽：落在被减速的骰子上 */
  exhaust(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_PURPLE, 1.2, 0.3, 0.5, 0.9);
    this.particles.burst(x, 0.5, z, FX_PURPLE, 8, 1.6, 0.45, 3, 0.5);
    this.number(x, 1.1, z, '耗尽', 'exhaust');
  }

  /** 狂战士爆发：骰子脚下的赤色冲击环 + 火星 + 「爆发」飘字 */
  berserk(x: number, z: number): void {
    this.rings.spawn(x, 0.08, z, FX_FIRE, 0.3, 1.8, 0.5, 0.9);
    this.rings.spawn(x, 0.09, z, FX_RED, 0.2, 1.1, 0.4, 0.8);
    this.pillars.spawn(x, z, FX_FIRE, 0.55, 2.6);
    this.particles.burst(x, 0.5, z, FX_FIRE, 16, 3.4, 0.55, 4, 0.8);
    this.number(x, 1.2, z, '爆发', 'berserk');
  }

  /** 屏障挡下首领技能：场地中央一圈护盾环 + 蓝色碎光 + 「屏障」飘字 */
  barrier(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_SHIELD, 0.4, 3.4, 0.6, 0.9);
    this.rings.spawn(x, 0.1, z, FX_WHITE, 0.2, 2.0, 0.4, 0.7);
    this.pillars.spawn(x, z, FX_SHIELD, 1.4, 3.4);
    this.particles.burst(x, 0.6, z, FX_SHIELD, 22, 3.6, 0.6, 2, 0.9);
    this.number(x, 1.4, z, '挡下', 'barrier');
  }

  /** 赏金标记：落在被标记的骰子上（层数由骰子右上角的金色徽标显示） */
  bountyMark(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_GOLD, 1.1, 0.25, 0.45, 0.9);
    this.particles.burst(x, 0.5, z, FX_GOLD, 8, 1.8, 0.45, 3, 0.6);
  }

  /** 赏金兑现：金币火花 + 「赏金 +N」飘字 */
  bountyCollect(x: number, z: number, value: number): void {
    this.rings.spawn(x, 0.09, z, FX_GOLD, 0.25, 1.2, 0.45, 0.9);
    this.particles.burst(x, 0.6, z, FX_GOLD, 14, 3, 0.5, 5, 0.9);
    this.number(x, 1.2, z, '赏金 +' + value, 'bounty');
  }

  /** 烈焰熄灭：一缕灰烟 + 「熄灭」飘字 */
  extinguish(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_STEEL, 1.2, 0.3, 0.5, 0.8);
    this.particles.burst(x, 0.6, z, FX_STEEL, 10, 1.4, 0.7, -1.2, 0.9);
    this.number(x, 1.15, z, '熄灭', 'extinguish');
  }

  /** 烈焰重燃：火星从燃烧的那枚飞到被重燃的那枚 + 「重燃」飘字 */
  rekindle(fromX: number, fromZ: number, toX: number, toZ: number): void {
    this.particles.burst(fromX, 0.6, fromZ, FX_FIRE, 8, 2, 0.35, 0, 0.7);
    this.rings.spawn(toX, 0.08, toZ, FX_FIRE, 0.3, 1.5, 0.5, 0.9);
    this.pillars.spawn(toX, toZ, FX_FIRE, 0.5, 2.2);
    this.particles.burst(toX, 0.5, toZ, FX_FIRE, 14, 2.8, 0.5, 3, 0.8);
    this.number(toX, 1.2, toZ, '重燃', 'rekindle');
  }

  /** 治疗：对手场地中央一圈绿光 + 「治疗 N%」飘字（每只怪物头上的回复数字由 hit 事件飘出） */
  healField(x: number, z: number, pct: number, count: number): void {
    this.rings.spawn(x, 0.09, z, FX_HEAL, 0.5, 3.2, 0.7, 0.8);
    this.rings.spawn(x, 0.1, z, FX_WHITE, 0.3, 1.8, 0.5, 0.6);
    this.particles.burst(x, 0.5, z, FX_HEAL, 16, 2.6, 0.7, -1.4, 0.8);
    const p = Math.round(pct * 1000) / 10;
    this.number(x, 1.3, z, count > 0 ? '治疗 ' + p + '%' : '治疗（场上没有怪物）', 'heal');
  }

  /** 滚石滚出：骰子脚下一圈扬尘 + 「滚石」飘字 */
  boulderStart(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_STEEL, 0.3, 1.3, 0.45, 0.8);
    this.particles.burst(x, 0.4, z, FX_STEEL, 10, 2.2, 0.5, 5, 0.5);
    this.number(x, 1.15, z, '滚石', 'boulder');
  }

  /** 噤声：落在被噤声的骰子上：一圈收束的灰紫环 + 「噤声」飘字 */
  silence(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_SILENCE, 1.2, 0.3, 0.5, 0.9);
    this.particles.burst(x, 0.5, z, FX_SILENCE, 8, 1.4, 0.5, 2, 0.4);
    this.number(x, 1.1, z, '噤声', 'silence');
  }

  /** 王室：被改造的骰子脚下一圈金色闪光 + 「改造」飘字 */
  royal(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_GOLD, 0.3, 1.2, 0.45, 0.9);
    this.particles.burst(x, 0.6, z, FX_GOLD, 12, 2.6, 0.5, 2, 0.9);
    this.number(x, 1.15, z, '改造', 'royal');
  }

  /** 连击：那一侧场地中央飘出「连击 ×N」（下降时用灰色） */
  combo(x: number, z: number, count: number, delta: number): void {
    const up = delta > 0;
    const color = up ? FX_COMBO : FX_STEEL;
    this.rings.spawn(x, 0.09, z, color, 0.3, 1.6, 0.5, 0.8);
    this.particles.burst(x, 0.5, z, color, 10, 2.2, 0.5, 2, 0.8);
    this.number(x, 1.3, z, '连击 ×' + count, up ? 'combo' : 'comboDown');
  }

  /** 核弹爆炸：大范围冲击环 + 蘑菇云光柱 + 上升的火星；小型核弹按比例缩小；kills 为即死的怪物数 */
  nuke(x: number, z: number, radius: number, mini: boolean, kills: number): void {
    const r = Math.max(0.8, radius);
    this.rings.spawn(x, 0.09, z, FX_NUKE, 0.4, r, 0.75, 0.95);
    this.rings.spawn(x, 0.1, z, FX_WHITE, 0.25, r * 0.62, 0.5, 0.8);
    this.pillars.spawn(x, z, FX_NUKE, mini ? 0.8 : 1.2, mini ? 2.6 : 4.4);
    this.pillars.spawn(x, z, FX_WHITE, 0.45, mini ? 1.5 : 2.8);
    this.particles.burst(x, 0.4, z, FX_NUKE, mini ? 24 : 48, mini ? 3.8 : 5.6, 0.85, 3, 1);
    this.particles.burst(x, 0.7, z, FX_FIRE, mini ? 10 : 22, mini ? 2.2 : 3.4, 0.7, -1.6, 1.3);
    const label = mini ? '小型核爆' : '核爆';
    this.number(x, 1.6, z, kills > 0 ? label + ' ×' + kills : label, 'nuke');
  }

  /** 泡泡：罩在一枚骰子上时一圈粉色光环 + 碎泡 */
  bubblePop(x: number, z: number): void {
    this.rings.spawn(x, 0.55, z, FX_BUBBLE, 0.2, 0.8, 0.4, 0.9);
    this.particles.burst(x, 0.75, z, FX_BUBBLE, 8, 1.6, 0.45, -0.5, 0.6);
    this.number(x, 1.2, z, '泡泡', 'bubble');
  }

  /** 泡泡抵消负面技能：收束的泡泡环 + 「挡下」飘字 */
  bubbleBlock(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_BUBBLE, 1.1, 0.25, 0.45, 0.9);
    this.rings.spawn(x, 0.1, z, FX_WHITE, 0.75, 0.15, 0.3, 0.6);
    this.particles.burst(x, 0.7, z, FX_BUBBLE, 12, 2.4, 0.45, 1, 0.7);
    this.number(x, 1.3, z, '挡下', 'block');
  }

  /** 地雷 / 工厂爆炸：工厂是半径 2 格的大爆炸，地雷只是一小团火花 */
  mineBlast(x: number, z: number, factory: boolean, count: number): void {
    if (factory) {
      this.rings.spawn(x, 0.09, z, FX_FIRE, 0.4, FACTORY_RADIUS, 0.55, 0.9);
      this.rings.spawn(x, 0.1, z, FX_WHITE, 0.2, FACTORY_RADIUS * 0.6, 0.35, 0.7);
      this.pillars.spawn(x, z, FX_FIRE, 0.5, 2.2);
      this.particles.burst(x, 0.4, z, FX_FIRE, 26, 4, 0.6, 5, 0.8);
      this.number(x, 1.25, z, count > 0 ? '工厂爆炸 ×' + count : '工厂爆炸', 'mine');
      return;
    }
    this.rings.spawn(x, 0.09, z, FX_GOLD, 0.2, 0.95, 0.35, 0.9);
    this.particles.burst(x, 0.25, z, FX_GOLD, 12, 2.6, 0.4, 4, 0.6);
    this.number(x, 1.05, z, '地雷', 'mine');
  }

  /** 台风变身：进入一阶段 / 二阶段时风环扩散 + 光柱；回到基本状态时一圈灰环 */
  typhoonShift(x: number, z: number, phase: number): void {
    if (phase <= 0) {
      this.rings.spawn(x, 0.09, z, FX_STEEL, 1.1, 0.25, 0.45, 0.7);
      this.number(x, 1.15, z, '平息', 'typhoon');
      return;
    }
    const strong = phase >= 2;
    this.rings.spawn(x, 0.09, z, FX_TYPHOON, 0.25, strong ? 1.8 : 1.35, 0.5, 0.9);
    this.rings.spawn(x, 0.1, z, strong ? FX_WHITE : FX_TYPHOON, 0.15, 0.9, 0.35, 0.7);
    this.pillars.spawn(x, z, FX_TYPHOON, 0.5, strong ? 2.8 : 2);
    this.particles.burst(x, 0.6, z, FX_TYPHOON, strong ? 16 : 10, 2.8, 0.5, 0, 0.8);
    this.number(x, 1.25, z, strong ? '二阶段' : '一阶段', 'typhoon');
  }

  /** 护盾立起：路径上升起一道光幕 */
  shieldUp(x: number, z: number, dur: number): void {
    this.rings.spawn(x, 0.09, z, FX_WALL, 0.2, 0.9, 0.4, 0.9);
    this.pillars.spawn(x, z, FX_WALL, 0.35, 1.4);
    this.particles.burst(x, 0.4, z, FX_WALL, 10, 2, 0.4, 0, 0.8);
    this.number(x, 1.1, z, '护盾 ' + dur.toFixed(1) + ' 秒', 'shield');
  }

  /** 电击护盾：护盾向四周放电 */
  shieldShock(x: number, z: number, count: number): void {
    this.rings.spawn(x, 0.09, z, FX_ATOM, 0.25, 1.5, 0.35, 0.9);
    this.particles.burst(x, 0.45, z, FX_ATOM, 10, 2.6, 0.35, 0, 0.5);
    this.number(x, 1.15, z, '电击 ×' + count, 'shock');
  }

  /** 原子命中：目标身上一圈青色火花 */
  atomHit(x: number, y: number, z: number): void {
    this.particles.burst(x, y, z, FX_ATOM, 6, 1.8, 0.28, 0, 0.4);
    this.rings.spawn(x, 0.09, z, FX_ATOM, 0.1, 0.45, 0.22, 0.8);
  }

  /** 狂怒叠层：骰子上爆出一圈红光；层数清零时一圈灰环 */
  rage(x: number, z: number, level: number): void {
    if (level <= 0) {
      this.rings.spawn(x, 0.09, z, FX_STEEL, 0.7, 0.2, 0.35, 0.6);
      return;
    }
    this.rings.spawn(x, 0.55, z, FX_RAGE, 0.15, 0.65, 0.3, 0.85);
    this.particles.burst(x, 0.7, z, FX_RAGE, 5, 1.6, 0.35, 0, 0.9);
    this.number(x, 1.2, z, '狂怒 ×' + level, 'rage');
  }

  /** 美杜莎：那一侧场地中央升起蛇绿光柱；合成触发时多一圈白光 */
  medusa(x: number, z: number, dur: number, count: number, merge: boolean): void {
    this.rings.spawn(x, 0.09, z, FX_MEDUSA, 0.4, 2.6, 0.7, 0.9);
    this.rings.spawn(x, 0.1, z, merge ? FX_WHITE : FX_MEDUSA, 0.2, 1.5, 0.5, 0.8);
    this.pillars.spawn(x, z, FX_MEDUSA, 0.6, 2.4);
    this.particles.burst(x, 0.5, z, FX_MEDUSA, 18, 3, 0.6, 1, 0.9);
    this.number(x, 1.45, z, count > 0 ? '石化 ×' + count + ' · ' + dur.toFixed(1) + ' 秒' : '石化', 'medusa');
  }

  /** 海啸出发：路径终点升起一道水柱 */
  tsunamiStart(x: number, z: number): void {
    this.rings.spawn(x, 0.09, z, FX_TSUNAMI, 0.3, 1.6, 0.5, 0.9);
    this.pillars.spawn(x, z, FX_TSUNAMI, 0.45, 2.2);
    this.particles.burst(x, 0.4, z, FX_TSUNAMI, 16, 3, 0.55, 3, 1);
    this.number(x, 1.3, z, '海啸', 'tsunami');
  }

  /** 海啸撞上怪物：一团水花 */
  tsunamiHit(x: number, y: number, z: number): void {
    this.particles.burst(x, y, z, FX_TSUNAMI, 10, 2.6, 0.4, 4, 0.7);
    this.rings.spawn(x, 0.09, z, FX_WHITE, 0.15, 0.7, 0.28, 0.7);
  }

  meteorImpact(x: number, z: number, mine: boolean): void {
    this.particles.burst(x, 0.3, z, FX_FIRE, 30, 4.4, 0.7, 6, 0.8);
    this.rings.spawn(x, 0.08, z, FX_FIRE, 0.4, 2.0, 0.5);
    if (mine) this.shake(0.14);
  }

  /** 在世界坐标处飘一个数字 */
  number(x: number, y: number, z: number, text: string, cls: string): void {
    this.tmpV.set(x, y, z);
    this.stage.project(this.tmpV, this.screen);
    if (this.screen.visible) this.floaters.spawn(this.screen.x, this.screen.y, text, cls);
  }

  // ———————————————————————— 每帧 ————————————————————————

  /** 把 Battle 里的陷阱、毒雾、云、陨石同步到场景 */
  syncFields(b: Battle, dt: number, time: number): void {
    this.frame += 1;
    const frame = this.frame;

    for (const t of b.traps) {
      let it = this.traps.get(t.id);
      if (!it) {
        const mat = new THREE.MeshBasicMaterial({ color: 0x7fe08a });
        const obj = new THREE.Mesh(this.trapGeo, mat);
        pathWorld(t.side, t.dist, this.tmpXZ);
        obj.position.set(this.tmpXZ.x, 0.01, this.tmpXZ.z);
        obj.rotation.y = this.tmpXZ.angle;
        obj.castShadow = true;
        this.root.add(obj);
        it = { obj, mat, seen: frame, age: 0 };
        this.traps.set(t.id, it);
      }
      it.seen = frame;
      it.age += dt;
      const s = Math.min(1, it.age / 0.14) * Math.min(1, t.t / 0.3);
      it.obj.scale.setScalar(Math.max(0.01, s));
    }
    this.sweep(this.traps, frame);

    for (const x of b.toxins) {
      let it = this.toxins.get(x.id);
      if (!it) {
        const mat = new THREE.MeshBasicMaterial({
          color: 0x8ee34b,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const obj = new THREE.Mesh(this.toxinGeo, mat);
        pathWorld(x.side, x.dist, this.tmpXZ);
        obj.position.set(this.tmpXZ.x, 0.02, this.tmpXZ.z);
        obj.scale.set(TOXIN_RADIUS * 0.92, 0.5, TOXIN_RADIUS * 0.92);
        obj.renderOrder = 3;
        this.root.add(obj);
        it = { obj, mat, seen: frame, age: 0 };
        this.toxins.set(x.id, it);
      }
      it.seen = frame;
      it.age += dt;
      const fade = Math.min(1, it.age / 0.25) * Math.min(1, x.t / 0.5);
      if (it.mat) it.mat.opacity = (0.2 + Math.sin(time * 5 + x.id) * 0.05) * fade;
    }
    this.sweep(this.toxins, frame);

    for (const c of b.clouds) {
      let it = this.clouds.get(c.id);
      if (!it) {
        const obj = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({
          color: 0xe6ecff,
          transparent: true,
          opacity: 0.62,
          roughness: 1,
          flatShading: true,
          depthWrite: false,
        });
        for (let i = 0; i < 5; i++) {
          const puff = new THREE.Mesh(this.puffGeo, mat);
          pathWorld(c.side, c.dist + (i - 2) * (CLOUD_RADIUS / 2), this.tmpXZ);
          puff.position.set(this.tmpXZ.x, 1.25 + ((i * 37) % 5) * 0.05, this.tmpXZ.z);
          puff.scale.setScalar(0.85 + ((i * 53) % 7) * 0.06);
          obj.add(puff);
        }
        obj.renderOrder = 3;
        this.root.add(obj);
        it = { obj, seen: frame, age: 0, side: c.side, dist: c.dist };
        this.clouds.set(c.id, it);
      }
      it.seen = frame;
      it.age += dt;
      const fade = Math.min(1, it.age / 0.4) * Math.min(1, c.t / 1.5);
      it.obj.scale.setScalar(Math.max(0.01, fade));
      it.obj.position.y = Math.sin(time * 0.9 + c.id) * 0.05;
    }
    for (const [id, it] of this.clouds) {
      if (it.seen === frame) continue;
      it.obj.removeFromParent();
      this.clouds.delete(id);
    }

    // 激光：光带从发射点向后延伸到光带头部，光束结束后淡出
    for (const l of b.lasers) {
      const it = this.pathBeams.get(l.id) ?? this.pathBeams.acquire(l.id, l.side, l.from, frame);
      it.seen = frame;
      this.pathBeams.shape(it, Math.max(0, l.from * (1 - Math.min(1, l.t / l.dur))), time);
    }
    this.pathBeams.sweep(frame, dt, (x, z) => this.particles.emit(x, 0.46, z, 0, 0.6, 0, FX_RED, 0.18, 0));

    for (const m of b.meteors) {
      const key = m.side + ':' + m.slot + ':' + m.dieId;
      let it = this.meteors.get(key);
      if (!it) {
        const obj = new THREE.Mesh(
          this.rockGeo,
          new THREE.MeshStandardMaterial({ color: 0x5a4a44, emissive: 0xff6a2a, emissiveIntensity: 1.4, roughness: 0.9, flatShading: true }),
        );
        obj.castShadow = true;
        slotWorld(m.side, m.slot, this.tmpXZ);
        obj.position.x = this.tmpXZ.x;
        obj.position.z = this.tmpXZ.z;
        this.root.add(obj);
        it = { obj, seen: frame };
        this.meteors.set(key, it);
      }
      it.seen = frame;
      const k = Math.max(0, Math.min(1, m.t / METEOR_DELAY));
      it.obj.position.y = 0.4 + k * k * 7.5;
      it.obj.rotation.x += dt * 7;
      it.obj.rotation.z += dt * 5;
      this.particles.emit(it.obj.position.x, it.obj.position.y + 0.15, it.obj.position.z, 0, 1.2, 0, FX_FIRE, 0.3, 0);
    }
    for (const [key, it] of this.meteors) {
      if (it.seen === frame) continue;
      it.obj.removeFromParent();
      (it.obj.material as THREE.Material).dispose();
      this.meteors.delete(key);
      this.meteorImpact(it.obj.position.x, it.obj.position.z, key.startsWith('0:'));
    }

    // 滚石：从路径终点滚向起点；朝向取路径切线，绕自身 X 轴反向滚动并扬起碎屑
    for (const r of b.boulders) {
      const key = r.side + ':' + r.id;
      let it = this.boulders.get(key);
      if (!it) {
        const obj = this.assets.instance('boulder');
        obj.rotation.order = 'YXZ';
        this.root.add(obj);
        it = { obj, seen: frame };
        this.boulders.set(key, it);
      }
      it.seen = frame;
      pathWorld(r.side, r.dist, this.tmpXZ);
      it.obj.position.set(this.tmpXZ.x, BOULDER_RADIUS, this.tmpXZ.z);
      it.obj.rotation.set(-(PATH_LENGTH - r.dist) / BOULDER_RADIUS, this.tmpXZ.angle, 0);
      this.particles.emit(this.tmpXZ.x, 0.12, this.tmpXZ.z, 0, 0.9, 0, FX_STEEL, 0.28, 2);
    }
    for (const [key, it] of this.boulders) {
      if (it.seen === frame) continue;
      it.obj.removeFromParent();
      this.boulders.delete(key);
    }

    // 流沙：贴地的沙色圆盘，随剩余时间淡出，偶尔扬起沙粒
    for (const s of b.sands) {
      let it = this.sands.get(s.id);
      if (!it) {
        const mat = new THREE.MeshBasicMaterial({ color: FX_SAND, transparent: true, opacity: 0, depthWrite: false });
        const obj = new THREE.Mesh(this.sandGeo, mat);
        pathWorld(s.side, s.dist, this.tmpXZ);
        obj.position.set(this.tmpXZ.x, 0.015, this.tmpXZ.z);
        obj.scale.set(SAND_RADIUS * 0.92, 1, SAND_RADIUS * 0.92);
        obj.rotation.y = s.id * 0.7;
        obj.renderOrder = 2;
        this.root.add(obj);
        it = { obj, mat, seen: frame, age: 0 };
        this.sands.set(s.id, it);
      }
      it.seen = frame;
      it.age += dt;
      const fade = Math.min(1, it.age / 0.25) * Math.min(1, s.t / 0.6);
      // 多枚沙沼骰同时铺沙时场上会有上百块流沙：按数量降低单块透明度与扬沙频率，避免整块场地被盖住
      const crowd = Math.min(1, 24 / Math.max(1, this.sands.size));
      if (it.mat) it.mat.opacity = (0.26 * (0.4 + 0.6 * crowd) + Math.sin(time * 3 + s.id) * 0.04) * fade;
      const stride = crowd < 0.5 ? 27 : 9;
      if (frame % stride === s.id % stride) {
        const a = Math.random() * TAU;
        const rr = Math.sqrt(Math.random()) * SAND_RADIUS * 0.8;
        this.particles.emit(it.obj.position.x + Math.cos(a) * rr, 0.06, it.obj.position.z + Math.sin(a) * rr, 0, 0.55, 0, FX_SAND, 0.55, -0.5);
      }
    }
    this.sweep(this.sands, frame);

    // 沙云：对手路径上的一团沙色云朵，云下的怪物受到的伤害减少
    for (const c of b.sandClouds) {
      let it = this.sandClouds.get(c.id);
      if (!it) {
        const mat = new THREE.MeshStandardMaterial({ color: 0xdcc08a, transparent: true, opacity: 0.58, roughness: 1, flatShading: true, depthWrite: false });
        const obj = new THREE.Group();
        pathWorld(c.side, c.dist, this.tmpXZ);
        const cx = this.tmpXZ.x;
        const cz = this.tmpXZ.z;
        obj.position.set(cx, 0, cz);
        const n = 3 + Math.round(c.radius);
        for (let i = 0; i < n; i++) {
          const puff = new THREE.Mesh(this.puffGeo, mat);
          const off = (i - (n - 1) / 2) * ((c.radius * 2) / n);
          pathWorld(c.side, c.dist + off, this.tmpXZ);
          puff.position.set(this.tmpXZ.x - cx, 1.2 + ((i * 37) % 5) * 0.05, this.tmpXZ.z - cz);
          puff.scale.setScalar(0.8 + ((i * 53) % 7) * 0.06);
          obj.add(puff);
        }
        obj.renderOrder = 3;
        this.root.add(obj);
        it = { obj, mat, seen: frame, age: 0 };
        this.sandClouds.set(c.id, it);
      }
      it.seen = frame;
      it.age += dt;
      const fade = Math.min(1, it.age / 0.4) * Math.min(1, c.t / 1.5);
      it.obj.scale.setScalar(Math.max(0.01, fade));
      it.obj.position.y = Math.sin(time * 0.9 + c.id) * 0.05;
    }
    this.sweep(this.sandClouds, frame);

    // 地雷：路径上的小圆盘，快到期时闪得更快
    for (const m of b.mines) {
      let it = this.mines.get(m.id);
      if (!it) {
        const mat = new THREE.MeshStandardMaterial({ color: 0x4a443c, emissive: 0xff5d6c, emissiveIntensity: 0.8, roughness: 0.6, flatShading: true });
        const obj = new THREE.Mesh(this.mineGeo, mat);
        obj.castShadow = true;
        pathWorld(m.side, m.dist, this.tmpXZ);
        obj.position.set(this.tmpXZ.x, 0.02, this.tmpXZ.z);
        this.root.add(obj);
        it = { obj, mat, seen: frame, age: 0 };
        this.mines.set(m.id, it);
      }
      it.seen = frame;
      it.age += dt;
      it.obj.scale.setScalar(Math.max(0.01, Math.min(1, it.age / 0.12)));
      const fast = m.t < 2;
      it.mat.emissiveIntensity = Math.sin(time * (fast ? 22 : 7) + m.id) > 0 ? 1.5 : 0.3;
    }
    this.sweep(this.mines, frame);

    // 地雷工厂：路径上的小厂房，颜色随地雷骰点数变化（1–2 白 / 3–4 黄 / 5–7 红）；移动模式下向入口滑行
    for (const f of b.factories) {
      let it = this.factories.get(f.id);
      if (!it) {
        const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.6, flatShading: true });
        const obj = new THREE.Mesh(this.factoryGeo, mat);
        obj.castShadow = true;
        this.root.add(obj);
        it = { obj, mat, seen: frame, age: 0 };
        this.factories.set(f.id, it);
      }
      it.seen = frame;
      it.age += dt;
      pathWorld(f.side, f.dist, this.tmpXZ);
      it.obj.position.set(this.tmpXZ.x, 0, this.tmpXZ.z);
      it.obj.rotation.y = this.tmpXZ.angle;
      it.obj.scale.setScalar(Math.max(0.01, Math.min(1, it.age / 0.15)));
      const owner = b.sides[f.side].board.find((d) => d !== null && d.id === f.dieId);
      const pips = owner ? owner.pips : 1;
      const c = pips >= 5 ? FX_RED : pips >= 3 ? FX_GOLD : FX_WHITE;
      it.mat.color.copy(c);
      it.mat.emissive.copy(c);
      if (b.sides[f.side].mineMove && frame % 4 === 0) this.particles.emit(this.tmpXZ.x, 0.1, this.tmpXZ.z, 0, 0.5, 0, FX_STEEL, 0.25, 0);
    }
    // 护盾：横在路径上的半透明光幕；电击护盾特性下换成青色并带电闪烁
    for (const sh of b.shields) {
      let it = this.shields.get(sh.id);
      if (!it) {
        const mat = new THREE.MeshBasicMaterial({
          color: FX_WALL,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        });
        const obj = new THREE.Mesh(this.wallGeo, mat);
        pathWorld(sh.side, sh.dist, this.tmpXZ);
        obj.position.set(this.tmpXZ.x, 0, this.tmpXZ.z);
        obj.rotation.y = this.tmpXZ.angle;
        obj.renderOrder = 4;
        this.root.add(obj);
        it = { obj, mat, seen: frame, age: 0 };
        this.shields.set(sh.id, it);
      }
      it.seen = frame;
      it.age += dt;
      const electric = b.traitOn(sh.side, 'shield');
      const fade = Math.min(1, it.age / 0.18) * Math.min(1, sh.t / 0.4);
      const flicker = electric ? 0.2 * Math.abs(Math.sin(time * 18 + sh.id)) : 0.05 * Math.sin(time * 3 + sh.id);
      it.mat.color.copy(electric ? FX_ATOM : FX_WALL);
      it.mat.opacity = (0.42 + flicker) * fade;
      it.obj.scale.set(1, Math.max(0.01, fade), 1);
      if (electric && frame % 3 === sh.id % 3) {
        this.particles.emit(it.obj.position.x + (Math.random() - 0.5) * 0.8, 0.15 + Math.random() * 0.55, it.obj.position.z + (Math.random() - 0.5) * 0.3, 0, 0.5, 0, FX_ATOM, 0.25, 0);
      }
    }
    this.sweep(this.shields, frame);

    // 海啸：沿路径从终点卷向入口的浪头，碰撞次数越少越小
    for (const w of b.tsunamis) {
      let it = this.waves.get(w.id);
      if (!it) {
        const mat = new THREE.MeshStandardMaterial({
          color: 0x2f6fff,
          emissive: 0x1b4fd8,
          emissiveIntensity: 0.9,
          roughness: 0.35,
          transparent: true,
          opacity: 0.86,
          flatShading: true,
          depthWrite: false,
        });
        const obj = new THREE.Mesh(this.waveGeo, mat);
        obj.renderOrder = 4;
        this.root.add(obj);
        it = { obj, mat, seen: frame, age: 0 };
        this.waves.set(w.id, it);
      }
      it.seen = frame;
      it.age += dt;
      pathWorld(w.side, w.dist, this.tmpXZ);
      it.obj.position.set(this.tmpXZ.x, Math.abs(Math.sin(time * 9 + w.id)) * 0.04, this.tmpXZ.z);
      it.obj.rotation.y = this.tmpXZ.angle;
      const size = Math.max(0.01, Math.min(1, it.age / 0.2)) * (0.55 + 0.45 * Math.min(1, w.hits / 4));
      it.obj.scale.setScalar(size);
      if (frame % 2 === 0) {
        this.particles.emit(this.tmpXZ.x + (Math.random() - 0.5) * 0.7, 0.2 + Math.random() * 0.4, this.tmpXZ.z + (Math.random() - 0.5) * 0.7, 0, 1.4, 0, FX_TSUNAMI, 0.4, 2.5);
      }
    }
    this.sweep(this.waves, frame);

    // 原子：绕骰子旋转的小球，位置与规则同一公式（对手一侧沿 Z 镜像）
    for (const side of SIDES) {
      const board = b.sides[side].board;
      const big = b.traitOn(side, 'atomic');
      const radius = ATOM_RADIUS * (big ? BIG_ATOM_RADIUS : 1);
      const zs = side === 0 ? 1 : -1;
      for (let slot = 0; slot < board.length; slot++) {
        const d = board[slot];
        if (!d || d.type !== 'atomic') continue;
        const key = side + ':' + d.id;
        let it = this.atoms.get(key);
        if (!it) {
          const group = new THREE.Group();
          this.root.add(group);
          it = { group, meshes: [], seen: frame };
          this.atoms.set(key, it);
        }
        it.seen = frame;
        while (it.meshes.length < d.pips) {
          const m = new THREE.Mesh(this.atomGeo, this.atomMat);
          it.group.add(m);
          it.meshes.push(m);
        }
        while (it.meshes.length > d.pips) {
          const m = it.meshes.pop();
          if (m) m.removeFromParent();
        }
        slotWorld(side, slot, this.tmpXZ);
        for (let k = 0; k < it.meshes.length; k++) {
          const a = TAU * (d.atomT + k / d.pips);
          const m = it.meshes[k];
          m.position.set(this.tmpXZ.x + Math.cos(a) * radius, 0.36 + Math.sin(time * 6 + k) * 0.03, this.tmpXZ.z + zs * Math.sin(a) * radius);
          m.scale.setScalar(big ? 1.35 : 1);
          m.rotation.set(time * 3 + k, time * 2, 0);
        }
      }
    }
    for (const [key, it] of this.atoms) {
      if (it.seen === frame) continue;
      it.group.removeFromParent();
      this.atoms.delete(key);
    }

    // 狂怒：层数越高，骰子上冒出的红光越密
    for (const side of SIDES) {
      const board = b.sides[side].board;
      for (let slot = 0; slot < board.length; slot++) {
        const d = board[slot];
        if (!d || d.type !== 'rage' || d.rage <= 0) continue;
        const stride = Math.max(2, 9 - Math.floor(d.rage / 4));
        if (frame % stride !== d.id % stride) continue;
        slotWorld(side, slot, this.tmpXZ);
        this.particles.emit(this.tmpXZ.x + (Math.random() - 0.5) * 0.5, 0.5, this.tmpXZ.z + (Math.random() - 0.5) * 0.5, 0, 1.3, 0, FX_RAGE, 0.45, -0.4);
      }
    }

    this.sweep(this.factories, frame);
  }

  private sweep<T extends { obj: THREE.Object3D; seen: number; mat?: THREE.Material | null }>(map: Map<number, T>, frame: number): void {
    for (const [id, it] of map) {
      if (it.seen === frame) continue;
      it.obj.removeFromParent();
      if (it.mat) it.mat.dispose();
      map.delete(id);
    }
  }

  update(dt: number, resolve: (id: number, out: THREE.Vector3) => boolean): void {
    this.particles.update(dt);
    this.rings.update(dt);
    this.pillars.update(dt);
    this.shots.update(
      dt,
      resolve,
      (x, y, z, color) => this.particles.burst(x, y, z, color, 3, 1.4, 0.22, 0, 0.3),
      (x, y, z, color) => this.particles.emit(x, y, z, 0, 0, 0, color, 0.16, 0),
    );
    this.strikes.update(dt, (x, y, z) => this.particles.emit(x, y, z, 0, 0, 0, FX_STEEL, 0.3, 0));
    this.bolts.update(dt);
    this.pinballs.update(
      dt,
      (x, y, z, color) => {
        this.particles.burst(x, y, z, color, 5, 2, 0.25, 0, 0.4);
        this.rings.spawn(x, 0.09, z, color, 0.12, 0.5, 0.22, 0.8);
      },
      (x, y, z, color) => this.particles.emit(x, y, z, 0, 0, 0, color, 0.16, 0),
    );
    this.beams.update(dt);
  }

  /** 清空所有特效与场地效果（切换对局时调用） */
  clear(): void {
    this.particles.clear();
    this.rings.clear();
    this.pillars.clear();
    this.shots.clear();
    this.strikes.clear();
    this.bolts.clear();
    this.pinballs.clear();
    this.beams.clear();
    this.pathBeams.clear();
    this.floaters.clear();
    for (const map of [this.traps, this.toxins, this.sands, this.sandClouds]) {
      for (const it of map.values()) {
        it.obj.removeFromParent();
        if (it.mat) it.mat.dispose();
      }
      map.clear();
    }
    for (const it of this.clouds.values()) it.obj.removeFromParent();
    this.clouds.clear();
    for (const it of this.meteors.values()) {
      it.obj.removeFromParent();
      (it.obj.material as THREE.Material).dispose();
    }
    this.meteors.clear();
    for (const it of this.boulders.values()) it.obj.removeFromParent();
    this.boulders.clear();
    for (const map of [this.mines, this.factories, this.shields, this.waves]) {
      for (const it of map.values()) {
        it.obj.removeFromParent();
        it.mat.dispose();
      }
      map.clear();
    }
    for (const it of this.atoms.values()) it.group.removeFromParent();
    this.atoms.clear();
  }
}
