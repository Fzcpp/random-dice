// 特效：粒子、冲击环、光柱、弹道、伤害数字，以及陷阱 / 毒雾 / 云 / 陨石的场景表现。
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CLOUD_RADIUS, METEOR_DELAY, TOXIN_RADIUS } from '../core/balance';
import type { Battle } from '../game/Battle';
import { glowTexture } from './arenaView';
import { WorldXZ, pathWorld, slotWorld } from './layout';
import type { Stage } from './stage';

const TAU = Math.PI * 2;

export const FX_GOLD = new THREE.Color(0xffb648);
export const FX_RED = new THREE.Color(0xff5d6c);
export const FX_PURPLE = new THREE.Color(0xb18cff);
export const FX_ICE = new THREE.Color(0x9ccfff);
export const FX_GREEN = new THREE.Color(0x8ee34b);
export const FX_WHITE = new THREE.Color(0xffffff);
export const FX_FIRE = new THREE.Color(0xff8a3c);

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
  mat: THREE.MeshBasicMaterial | null;
  seen: number;
  age: number;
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

export class Effects {
  readonly particles = new Particles(900);
  private readonly stage: Stage;
  private readonly root = new THREE.Group();
  private readonly rings = new Rings(28);
  private readonly pillars = new Pillars(18);
  private readonly shots = new Shots(140);
  private readonly floaters: Floaters;
  private readonly traps = new Map<number, FieldItem>();
  private readonly toxins = new Map<number, FieldItem>();
  private readonly clouds = new Map<number, { obj: THREE.Group; seen: number; age: number; side: number; dist: number }>();
  private readonly meteors = new Map<string, { obj: THREE.Mesh; seen: number }>();
  private readonly trapGeo = trapGeometry();
  private readonly toxinGeo = new THREE.SphereGeometry(1, 18, 8, 0, TAU, 0, Math.PI / 2);
  private readonly puffGeo = new THREE.IcosahedronGeometry(0.32, 1);
  private readonly rockGeo = new THREE.DodecahedronGeometry(0.25, 0);
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpXZ: WorldXZ = { x: 0, z: 0, angle: 0 };
  private readonly screen = { x: 0, y: 0, visible: false };
  private frame = 0;

  constructor(stage: Stage, floaterRoot: HTMLElement) {
    this.stage = stage;
    this.floaters = new Floaters(floaterRoot, 44);
    this.root.add(this.particles.points, this.rings.group, this.pillars.group, this.shots.group);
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

  shot(from: THREE.Vector3, target: number, to: THREE.Vector3, color: THREE.Color): void {
    this.shots.fire(from, target, to, color, 17);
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
  }

  private sweep(map: Map<number, FieldItem>, frame: number): void {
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
  }

  /** 清空所有特效与场地效果（切换对局时调用） */
  clear(): void {
    this.particles.clear();
    this.rings.clear();
    this.pillars.clear();
    this.shots.clear();
    this.floaters.clear();
    for (const map of [this.traps, this.toxins]) {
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
  }
}
