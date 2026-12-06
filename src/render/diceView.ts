// 骰子的 3D 表现：forma 导出的圆角骰胚 + 运行时绘制的点数顶面、徽记正面与稀有度描边。
import * as THREE from 'three';
import { GRAVITY_DELAY, METEOR_DELAY } from '../core/balance';
import { DICE, RARITY_COLOR } from '../core/diceData';
import type { DiceId, Rarity, Side } from '../core/types';
import { drawGlyph } from '../ui/glyphs';
import { Assets } from './assets';
import { WorldXZ, slotWorld } from './layout';

const TEX = 128;
const TAU = Math.PI * 2;
const IVORY = '#f2e9d8';
const INK = '#1a1f33';
const GRAY = new THREE.Color(0x4a4f5e);
const HACK = new THREE.Color(0xc23bff);
const tmpXZ: WorldXZ = { x: 0, z: 0, angle: 0 };

type Ctx = CanvasRenderingContext2D;

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const f = (x: number, y: number): number => Math.round(x + (y - x) * t);
  return 'rgb(' + f(r1, r2) + ', ' + f(g1, g2) + ', ' + f(b1, b2) + ')';
}

function roundRect(c: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}

function makeTexture(cv: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const PIP_LAYOUT: Record<number, [number, number][]> = {
  1: [[64, 64]],
  2: [[32, 32], [96, 96]],
  3: [[32, 32], [64, 64], [96, 96]],
  4: [[32, 32], [96, 32], [32, 96], [96, 96]],
  5: [[32, 32], [96, 32], [64, 64], [32, 96], [96, 96]],
  6: [[32, 28], [96, 28], [32, 64], [96, 64], [32, 100], [96, 100]],
  7: [[32, 28], [96, 28], [32, 64], [96, 64], [32, 100], [96, 100], [64, 64]],
};

const topCache = new Map<string, THREE.CanvasTexture>();
const frontCache = new Map<DiceId, THREE.CanvasTexture>();
const iconCache = new Map<string, THREE.CanvasTexture>();

/** 顶面：象牙色底板（带一点类型色）+ 深色圆点 */
function topTexture(pips: number, color: string): THREE.CanvasTexture {
  const key = pips + color;
  let tex = topCache.get(key);
  if (tex) return tex;
  const cv = document.createElement('canvas');
  cv.width = TEX;
  cv.height = TEX;
  const c = cv.getContext('2d') as Ctx;
  roundRect(c, 2, 2, 124, 124, 18);
  c.fillStyle = mix(IVORY, color, 0.2);
  c.fill();
  c.lineWidth = 5;
  c.strokeStyle = 'rgba(20,24,40,0.5)';
  c.stroke();
  const r = pips === 1 ? 21 : pips >= 7 ? 11.5 : 13.5;
  for (const [x, y] of PIP_LAYOUT[pips] ?? PIP_LAYOUT[1]) {
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fillStyle = INK;
    c.fill();
    c.beginPath();
    c.arc(x - r * 0.25, y - r * 0.25, r * 0.35, 0, TAU);
    c.fillStyle = 'rgba(255,255,255,0.16)';
    c.fill();
  }
  tex = makeTexture(cv);
  topCache.set(key, tex);
  return tex;
}

/** 正面：深色类型底板 + 象牙色徽记 */
function frontTexture(id: DiceId): THREE.CanvasTexture {
  let tex = frontCache.get(id);
  if (tex) return tex;
  const cv = document.createElement('canvas');
  cv.width = TEX;
  cv.height = TEX;
  const c = cv.getContext('2d') as Ctx;
  roundRect(c, 3, 5, 122, 118, 16);
  c.fillStyle = mix(DICE[id].color, '#0b0e17', 0.5);
  c.fill();
  drawGlyph(c, id, 23, 13, 82, IVORY);
  tex = makeTexture(cv);
  frontCache.set(id, tex);
  return tex;
}

function iconTexture(kind: 'silence' | 'hacked'): THREE.CanvasTexture {
  let tex = iconCache.get(kind);
  if (tex) return tex;
  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 64;
  const c = cv.getContext('2d') as Ctx;
  c.fillStyle = 'rgba(10,12,24,0.85)';
  c.beginPath();
  c.arc(32, 32, 29, 0, TAU);
  c.fill();
  c.lineWidth = 7;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (kind === 'silence') {
    c.strokeStyle = '#ff5d6c';
    c.beginPath();
    c.arc(32, 32, 18, 0, TAU);
    c.stroke();
    c.beginPath();
    c.moveTo(19, 19);
    c.lineTo(45, 45);
    c.stroke();
  } else {
    c.strokeStyle = '#e46bff';
    c.beginPath();
    c.moveTo(16, 22);
    c.lineTo(48, 22);
    c.lineTo(22, 42);
    c.lineTo(48, 42);
    c.stroke();
  }
  tex = makeTexture(cv);
  iconCache.set(kind, tex);
  return tex;
}

const frameCache = new Map<Rarity, THREE.BufferGeometry>();

function polygon(points: [number, number][]): THREE.Shape {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  return s;
}

/** 稀有度描边：普通 = 方形，稀有 = 切角，独特 = 八角星，传说 = 方形 + 四角菱钉 */
function frameGeometry(rarity: Rarity): THREE.BufferGeometry {
  let geo = frameCache.get(rarity);
  if (geo) return geo;
  const R = 0.46;
  const c = 0.13;
  let outer: THREE.Shape;
  const extra: THREE.Shape[] = [];
  if (rarity === 'rare') {
    outer = polygon([[-R + c, -R], [R - c, -R], [R, -R + c], [R, R - c], [R - c, R], [-R + c, R], [-R, R - c], [-R, -R + c]]);
  } else if (rarity === 'unique') {
    const pts: [number, number][] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8;
      const r = i % 2 === 0 ? 0.52 : 0.41;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    outer = polygon(pts);
  } else {
    outer = polygon([[-R, -R], [R, -R], [R, R], [-R, R]]);
    if (rarity === 'legendary') {
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const x = sx * 0.5;
          const y = sy * 0.5;
          extra.push(polygon([[x, y - 0.1], [x + 0.1, y], [x, y + 0.1], [x - 0.1, y]]));
        }
      }
    }
  }
  const hole = new THREE.Path();
  hole.moveTo(-0.385, -0.385);
  hole.lineTo(-0.385, 0.385);
  hole.lineTo(0.385, 0.385);
  hole.lineTo(0.385, -0.385);
  hole.closePath();
  outer.holes.push(hole);
  geo = new THREE.ShapeGeometry([outer, ...extra]).rotateX(-Math.PI / 2);
  frameCache.set(rarity, geo);
  return geo;
}

const TOP_GEO = new THREE.PlaneGeometry(0.66, 0.66).rotateX(-Math.PI / 2).translate(0, 0.7225, 0);
const FRONT_GEO = new THREE.PlaneGeometry(0.62, 0.57).translate(0, 0.36, 0.3915);
const GRAVITY_GEO = new THREE.TorusGeometry(0.4, 0.035, 6, 28).rotateX(Math.PI / 2);
const METEOR_GEO = new THREE.TorusGeometry(0.5, 0.045, 6, 28).rotateX(Math.PI / 2);
/** 孤独：点数最高、正在出手的那枚脚下的光环 */
const HALO_GEO = new THREE.TorusGeometry(0.56, 0.03, 6, 32).rotateX(Math.PI / 2);
/** 烈焰：绕在骰子腰上的余烬环，余烬越足环越大越亮 */
const EMBER_GEO = new THREE.TorusGeometry(0.5, 0.035, 6, 28).rotateX(Math.PI / 2);
const EMBER_HOT = new THREE.Color(0xffb347);
const EMBER_COOL = new THREE.Color(0x8a3b16);
/** 泡泡：罩在骰子上的半透明球 */
const BUBBLE_GEO = new THREE.SphereGeometry(0.62, 18, 12);
/** 台风：一阶段与二阶段绕着骰子旋转的风环（一段圆弧，转起来才看得出来） */
const WIND_GEO = new THREE.TorusGeometry(0.6, 0.03, 6, 22, Math.PI * 1.35).rotateX(Math.PI / 2);
/** 台风：一阶段的风色与二阶段的金色 */
const TYPHOON_TINT1 = new THREE.Color(0xa8c0ff);
const TYPHOON_TINT2 = new THREE.Color(0xfff2a8);

/** 耗尽：被对手的耗尽命中时的染色 */
const EXHAUST_TINT = new THREE.Color(0x9aa0ff);
/** 时间：被对手的时间骰降低攻速时的淡蓝染色 */
const TIME_TINT = new THREE.Color(0x8fd8ff);

/** 狂战士爆发期间的染色 */
const BERSERK_TINT = new THREE.Color(0xff5a3c);

/** 骰子右上角的数量徽标：传送存储 / 屏障层数 / 赏金标记，按（种类、数字）缓存 */
type BadgeKind = 'stored' | 'barrier' | 'marks';
const BADGE_RING: Record<BadgeKind, string> = { stored: '#7af0d8', barrier: '#6fd3ff', marks: '#ffd24a' };
const badgeCache = new Map<string, THREE.CanvasTexture>();
function badgeTexture(kind: BadgeKind, n: number): THREE.CanvasTexture {
  const key = kind + n;
  let tex = badgeCache.get(key);
  if (!tex) {
    const cv = document.createElement('canvas');
    cv.width = 64;
    cv.height = 64;
    const c = cv.getContext('2d');
    if (c) {
      c.fillStyle = 'rgba(10, 14, 24, 0.88)';
      c.beginPath();
      c.arc(32, 32, 26, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = BADGE_RING[kind];
      c.lineWidth = 5;
      c.stroke();
      c.fillStyle = '#ffffff';
      c.font = 'bold 34px sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(n), 32, 35);
    }
    tex = new THREE.CanvasTexture(cv);
    badgeCache.set(key, tex);
  }
  return tex;
}

function easeOutBounce(t: number): number {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
}

export interface DieStatus {
  silence: number;
  hacked: boolean;
  /** 引力标记剩余时间；0 表示没有 */
  gravity: number;
  /** 陨石锁定剩余时间；0 表示没有 */
  meteor: number;
  /** 耗尽剩余时间；0 表示没有 */
  exhaust: number;
  /** 传送：存进骰子里的敌人数量 */
  stored: number;
  /** 狂战士爆发剩余时间；0 表示不在爆发 */
  berserk: number;
  /** 屏障：当前层数 */
  barriers: number;
  /** 赏金：身上的标记层数 */
  marks: number;
  /** 孤独：点数不是最高，处于休眠 */
  dormant: boolean;
  /** 孤独：点数最高，正在出手 */
  active: boolean;
  /** 烈焰：余烬（1 = 满，0 = 已熄灭） */
  ember: number;
  /** 时间：被对手的时间骰降低攻速的比例；0 表示不受影响 */
  timeDown: number;
  /** 泡泡：当前层数 */
  bubbles: number;
  /** 台风：当前阶段（0 基本 / 1 一阶段 / 2 二阶段） */
  phase: number;
}

export class DieView {
  readonly group = new THREE.Group();
  id = -1;
  type: DiceId;
  pips: number;
  slot: number;
  readonly side: Side;
  /** 离场动画播完 */
  done = false;

  private readonly pivot = new THREE.Group();
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly topMat: THREE.MeshStandardMaterial;
  private readonly frontMat: THREE.MeshStandardMaterial;
  private readonly frameMat: THREE.MeshBasicMaterial;
  private readonly frame: THREE.Mesh;
  private readonly icon: THREE.Sprite;
  private readonly iconMat: THREE.SpriteMaterial;
  private readonly gravityRing: THREE.Mesh;
  private readonly meteorRing: THREE.Mesh;
  private readonly halo: THREE.Mesh;
  private readonly emberRing: THREE.Mesh;
  private readonly emberMat: THREE.MeshBasicMaterial;
  private readonly bubble: THREE.Mesh;
  private readonly bubbleMat: THREE.MeshStandardMaterial;
  private readonly windRing: THREE.Mesh;
  private readonly windMat: THREE.MeshBasicMaterial;
  private readonly badge: THREE.Sprite;
  private readonly badgeMat: THREE.SpriteMaterial;
  private badgeCount = 0;
  private badgeKind: BadgeKind | null = null;
  private readonly baseColor = new THREE.Color();
  private readonly targetColor = new THREE.Color();
  homeX = 0;
  homeZ = 0;
  private dragX = 0;
  private dragZ = 0;
  private dragTX = 0;
  private dragTZ = 0;
  private lift = 0;
  private liftT = 0;
  private spawnT = 1;
  private popT = 0;
  private kickT = 0;
  private kickX = 0;
  private kickZ = 0;
  private spinT = 0;
  private readonly phase = Math.random() * TAU;
  private leave: { sx: number; sz: number; tx: number; tz: number; t: number; dur: number } | null = null;

  constructor(assets: Assets, side: Side, slot: number, type: DiceId, pips: number) {
    this.side = side;
    this.slot = slot;
    this.type = type;
    this.pips = pips;
    slotWorld(side, slot, tmpXZ);
    this.homeX = tmpXZ.x;
    this.homeZ = tmpXZ.z;

    this.bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.05, flatShading: true });
    const model = assets.instance('dice');
    const body = model.getObjectByName('dice') as THREE.Mesh | undefined;
    if (body && body.isMesh) {
      body.material = this.bodyMat;
      this.pivot.add(body);
    } else {
      this.pivot.add(new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.72, 0.78).translate(0, 0.36, 0), this.bodyMat));
    }

    this.topMat = new THREE.MeshStandardMaterial({ map: topTexture(pips, DICE[type].color), alphaTest: 0.5, roughness: 0.55 });
    const top = new THREE.Mesh(TOP_GEO, this.topMat);
    top.receiveShadow = true;
    this.pivot.add(top);

    this.frontMat = new THREE.MeshStandardMaterial({ map: frontTexture(type), alphaTest: 0.5, roughness: 0.6 });
    this.pivot.add(new THREE.Mesh(FRONT_GEO, this.frontMat));

    this.frameMat = new THREE.MeshBasicMaterial({ color: RARITY_COLOR[DICE[type].rarity] });
    this.frame = new THREE.Mesh(frameGeometry(DICE[type].rarity), this.frameMat);
    this.frame.position.y = 0.068;
    this.pivot.add(this.frame);

    this.group.add(this.pivot);

    this.iconMat = new THREE.SpriteMaterial({ map: iconTexture('silence'), depthTest: false, transparent: true });
    this.icon = new THREE.Sprite(this.iconMat);
    this.icon.scale.set(0.42, 0.42, 1);
    this.icon.position.y = 1.08;
    this.icon.visible = false;
    this.icon.renderOrder = 20;
    this.group.add(this.icon);

    this.gravityRing = new THREE.Mesh(GRAVITY_GEO, new THREE.MeshBasicMaterial({ color: 0xb18cff }));
    this.gravityRing.position.y = 1.0;
    this.gravityRing.visible = false;
    this.group.add(this.gravityRing);

    this.meteorRing = new THREE.Mesh(METEOR_GEO, new THREE.MeshBasicMaterial({ color: 0xff5d6c }));
    this.meteorRing.position.y = 0.1;
    this.meteorRing.visible = false;
    this.group.add(this.meteorRing);

    this.halo = new THREE.Mesh(HALO_GEO, new THREE.MeshBasicMaterial({ color: 0xb8a6ff }));
    this.halo.position.y = 0.12;
    this.halo.visible = false;
    this.group.add(this.halo);

    this.emberMat = new THREE.MeshBasicMaterial({ color: 0xffb347 });
    this.emberRing = new THREE.Mesh(EMBER_GEO, this.emberMat);
    this.emberRing.position.y = 0.4;
    this.emberRing.visible = false;
    this.group.add(this.emberRing);

    this.bubbleMat = new THREE.MeshStandardMaterial({
      color: 0xffc4f0,
      emissive: 0xff9de6,
      emissiveIntensity: 0.25,
      transparent: true,
      opacity: 0.26,
      roughness: 0.15,
      depthWrite: false,
    });
    this.bubble = new THREE.Mesh(BUBBLE_GEO, this.bubbleMat);
    this.bubble.position.y = 0.42;
    this.bubble.visible = false;
    this.bubble.renderOrder = 4;
    this.group.add(this.bubble);

    this.windMat = new THREE.MeshBasicMaterial({ color: 0xa8c0ff });
    this.windRing = new THREE.Mesh(WIND_GEO, this.windMat);
    this.windRing.position.y = 0.42;
    this.windRing.visible = false;
    this.group.add(this.windRing);

    this.badgeMat = new THREE.SpriteMaterial({ depthTest: false, transparent: true });
    this.badge = new THREE.Sprite(this.badgeMat);
    this.badge.scale.set(0.36, 0.36, 1);
    this.badge.position.set(0.34, 0.98, 0.34);
    this.badge.visible = false;
    this.badge.renderOrder = 21;
    this.group.add(this.badge);

    this.applyType();
  }

  private applyType(): void {
    const def = DICE[this.type];
    this.baseColor.set(def.color);
    this.bodyMat.color.copy(this.baseColor);
    this.topMat.map = topTexture(this.pips, def.color);
    this.frontMat.map = frontTexture(this.type);
    this.frame.geometry = frameGeometry(def.rarity);
    this.frameMat.color.set(RARITY_COLOR[def.rarity]);
  }

  setType(type: DiceId): void {
    if (type === this.type) return;
    this.type = type;
    this.applyType();
  }

  setPips(pips: number): void {
    if (pips === this.pips) return;
    this.pips = pips;
    this.topMat.map = topTexture(pips, DICE[this.type].color);
  }

  setSlot(slot: number): void {
    this.slot = slot;
    slotWorld(this.side, slot, tmpXZ);
    this.homeX = tmpXZ.x;
    this.homeZ = tmpXZ.z;
  }

  // ———————————————————————— 动画触发 ————————————————————————

  /** 从天而降的入场 */
  drop(): void {
    this.spawnT = 0;
  }

  /** 弹跳一下（合成、升点） */
  pop(): void {
    this.popT = 1;
  }

  /** 原地转一圈（变形） */
  spin(): void {
    this.spinT = 1;
  }

  /** 出手：朝目标方向顶一下 */
  kick(dx: number, dz: number): void {
    const len = Math.hypot(dx, dz) || 1;
    this.kickX = dx / len;
    this.kickZ = dz / len;
    this.kickT = 1;
  }

  /** 拖拽：目标偏移（相对格位）与抬起高度 */
  setDrag(dx: number, dz: number, lifted: boolean): void {
    this.dragTX = dx;
    this.dragTZ = dz;
    this.liftT = lifted ? 0.5 : 0;
  }

  /** 换位：从旧位置滑到当前格位 */
  glideFrom(x: number, z: number): void {
    this.dragX = x - this.homeX;
    this.dragZ = z - this.homeZ;
    this.dragTX = 0;
    this.dragTZ = 0;
  }

  /** 飞向某个世界坐标后消失（合成来源） */
  flyTo(x: number, z: number, dur: number): void {
    this.leave = { sx: this.homeX + this.dragX, sz: this.homeZ + this.dragZ, tx: x, tz: z, t: 0, dur };
  }

  /** 原地缩小消失（被摧毁） */
  shrink(dur: number): void {
    this.leave = { sx: this.homeX + this.dragX, sz: this.homeZ + this.dragZ, tx: this.homeX + this.dragX, tz: this.homeZ + this.dragZ, t: 0, dur };
  }

  get leaving(): boolean {
    return this.leave !== null;
  }

  update(dt: number, time: number, st: DieStatus): void {
    let y = 0.02 + Math.sin(time * 2.2 + this.phase) * 0.022;
    let s = 1;
    let x = this.homeX;
    let z = this.homeZ;

    if (this.leave) {
      const L = this.leave;
      L.t += dt / L.dur;
      const k = Math.min(1, L.t);
      const e = k * k * (3 - 2 * k);
      x = L.sx + (L.tx - L.sx) * e;
      z = L.sz + (L.tz - L.sz) * e;
      y = 0.02 + Math.sin(k * Math.PI) * 0.5;
      s = 1 - 0.45 * k;
      if (k >= 1) {
        this.done = true;
        this.group.visible = false;
      }
    } else {
      const follow = 1 - Math.exp(-dt * 26);
      this.dragX += (this.dragTX - this.dragX) * follow;
      this.dragZ += (this.dragTZ - this.dragZ) * follow;
      this.lift += (this.liftT - this.lift) * follow;

      if (this.spawnT < 1) {
        this.spawnT = Math.min(1, this.spawnT + dt / 0.45);
        y += (1 - easeOutBounce(this.spawnT)) * 2.6;
        s *= 0.35 + 0.65 * Math.min(1, this.spawnT * 2.4);
      }
      if (this.popT > 0) {
        this.popT = Math.max(0, this.popT - dt / 0.34);
        const k = Math.sin(this.popT * Math.PI);
        s *= 1 + 0.3 * k;
        y += 0.2 * k;
      }
      if (this.kickT > 0) {
        this.kickT = Math.max(0, this.kickT - dt / 0.16);
        const k = Math.sin(this.kickT * Math.PI);
        x += this.kickX * 0.1 * k;
        z += this.kickZ * 0.1 * k;
        s *= 1 + 0.08 * k;
      }
      x += this.dragX;
      z += this.dragZ;
      y += this.lift;
    }

    if (this.spinT > 0) {
      this.spinT = Math.max(0, this.spinT - dt / 0.42);
      this.pivot.rotation.y = (1 - this.spinT) * TAU;
      s *= 1 - 0.22 * Math.sin(this.spinT * Math.PI);
    } else {
      this.pivot.rotation.y = 0;
    }

    this.group.position.set(x, y, z);
    this.pivot.scale.setScalar(s);

    // 状态染色
    if (st.silence > 0) this.targetColor.copy(this.baseColor).lerp(GRAY, 0.82);
    else if (st.hacked) this.targetColor.copy(this.baseColor).lerp(HACK, 0.45 + Math.sin(time * 18) * 0.12);
    else if (st.exhaust > 0) this.targetColor.copy(this.baseColor).lerp(EXHAUST_TINT, 0.4 + Math.sin(time * 6) * 0.1);
    else if (st.timeDown > 0) this.targetColor.copy(this.baseColor).lerp(TIME_TINT, 0.35 + Math.sin(time * 4) * 0.1);
    else if (st.berserk > 0) this.targetColor.copy(this.baseColor).lerp(BERSERK_TINT, 0.45 + Math.sin(time * 10) * 0.15);
    else if (st.phase === 2) this.targetColor.copy(this.baseColor).lerp(TYPHOON_TINT2, 0.5 + Math.sin(time * 14) * 0.15);
    else if (st.phase === 1) this.targetColor.copy(this.baseColor).lerp(TYPHOON_TINT1, 0.32);
    else if (st.dormant) this.targetColor.copy(this.baseColor).lerp(GRAY, 0.7);
    else if (this.type === 'flame' && st.ember <= 0) this.targetColor.copy(this.baseColor).lerp(GRAY, 0.75);
    else this.targetColor.copy(this.baseColor);
    this.bodyMat.color.lerp(this.targetColor, 1 - Math.exp(-dt * 14));

    const iconOn = st.silence > 0 || st.hacked;
    if (iconOn) {
      const map = iconTexture(st.silence > 0 ? 'silence' : 'hacked');
      if (this.iconMat.map !== map) {
        this.iconMat.map = map;
        this.iconMat.needsUpdate = true;
      }
    }
    this.icon.visible = iconOn;

    this.gravityRing.visible = st.gravity > 0;
    if (st.gravity > 0) {
      const g = 0.45 + 0.8 * Math.min(1, st.gravity / GRAVITY_DELAY);
      this.gravityRing.scale.set(g, 1, g);
      this.gravityRing.position.y = 0.9 + 0.25 * Math.min(1, st.gravity / GRAVITY_DELAY);
    }
    // 徽标优先级：传送存储 > 赏金标记 > 屏障层数
    let kind: BadgeKind | null = null;
    let count = 0;
    if (st.stored > 0) {
      kind = 'stored';
      count = st.stored;
    } else if (st.marks > 0) {
      kind = 'marks';
      count = st.marks;
    } else if (st.barriers > 0) {
      kind = 'barrier';
      count = st.barriers;
    }
    if (kind !== this.badgeKind || count !== this.badgeCount) {
      this.badgeKind = kind;
      this.badgeCount = count;
      if (kind) {
        this.badgeMat.map = badgeTexture(kind, count);
        this.badgeMat.needsUpdate = true;
      }
    }
    this.badge.visible = kind !== null;

    this.meteorRing.visible = st.meteor > 0;
    if (st.meteor > 0) {
      const m = 0.9 + 1.1 * Math.min(1, st.meteor / METEOR_DELAY);
      this.meteorRing.scale.set(m, 1, m);
    }
    this.halo.visible = st.active;
    if (st.active) {
      const k = 1 + Math.sin(time * 4) * 0.06;
      this.halo.scale.set(k, 1, k);
    }
    // 泡泡：罩在骰子上的半透明球，层数越多越大越亮
    this.bubble.visible = st.bubbles > 0;
    if (st.bubbles > 0) {
      const k = (st.bubbles >= 2 ? 1.13 : 1) + Math.sin(time * 2.6 + this.phase) * 0.025;
      this.bubble.scale.set(k, k * 0.96, k);
      this.bubbleMat.opacity = st.bubbles >= 2 ? 0.42 : 0.26;
    }
    // 台风：风环随阶段加快，二阶段变金色
    const wind = this.type === 'typhoon' ? st.phase : 0;
    this.windRing.visible = wind > 0;
    if (wind > 0) {
      this.windRing.rotation.y = time * (wind === 2 ? 16 : 9);
      this.windMat.color.copy(wind === 2 ? TYPHOON_TINT2 : TYPHOON_TINT1);
      const k = wind === 2 ? 1.12 + Math.sin(time * 14) * 0.05 : 1;
      this.windRing.scale.set(k, 1, k);
    }
    // 余烬环：只有烈焰有，随余烬从满到熄灭逐渐收缩、变暗
    const ember = this.type === 'flame' ? st.ember : 0;
    this.emberRing.visible = ember > 0;
    if (ember > 0) {
      const k = 0.62 + 0.38 * ember + Math.sin(time * 9 + this.phase) * 0.015;
      this.emberRing.scale.set(k, 1, k);
      this.emberMat.color.copy(EMBER_COOL).lerp(EMBER_HOT, ember);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.bodyMat.dispose();
    this.topMat.dispose();
    this.frontMat.dispose();
    this.frameMat.dispose();
    this.iconMat.dispose();
    (this.gravityRing.material as THREE.Material).dispose();
    (this.meteorRing.material as THREE.Material).dispose();
    (this.halo.material as THREE.Material).dispose();
    this.emberMat.dispose();
    this.bubbleMat.dispose();
    this.windMat.dispose();
    this.badgeMat.dispose();
  }
}
