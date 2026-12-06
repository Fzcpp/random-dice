// 敌人的 3D 表现。模型节点按 ART.md 3.2 / 3.3 换材质：哑光身体 + 发光核心 + 假泛光壳，
// 外加血条、状态图标、状态壳（石化 / 冻结 / 护盾）、狂暴裂纹与角标、来源环。
// 尺寸做进模型，视图只管特例缩放：史莱姆分裂体 0.45、蛇怪召唤的次级 Boss 0.62。
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BOSSES } from '../core/enemyData';
import { BASE_HEX, BOSS_SKILL_HEX, ENEMY_HEX, FAMILY_HEX, GLOW_LEVEL, SIDE_HEX, STATUS_HEX } from '../core/palette';
import type { BossId, EnemyKind, Side } from '../core/types';
import type { Enemy } from '../game/Battle';
import { drawIcon, type IconName } from '../ui/icons';
import { glowTexture } from './arenaView';
import { Assets, nodeMeshes } from './assets';
import { WorldXZ, pathWorld } from './layout';

const TAU = Math.PI * 2;
const BAR_W: Record<EnemyKind, number> = { common: 0.56, speed: 0.5, big: 0.86, boss: 1.5, ghost: 0.46 };
const BAR_H: Record<EnemyKind, number> = { common: 0.085, speed: 0.085, big: 0.1, boss: 0.14, ghost: 0.08 };
/** 史莱姆分裂体、蛇怪召唤的次级 Boss 的缩放 */
const MINI_SLIME = 0.45;
const MINI_BOSS = 0.62;
/** 远侧头顶信息（血条、状态图标）的放大倍数：抵消透视（ART.md 10.4） */
const FAR_UI = 1.15;
/** 小怪核心的亮度：ART.md 3.2 的 70% */
const MOB_CORE_GLOW = GLOW_LEVEL.L1 * 0.7;
const tmpXZ: WorldXZ = { x: 0, z: 0, angle: 0 };

const C_WHITE = new THREE.Color(0xffffff);
const C_DANGER = new THREE.Color(STATUS_HEX.danger);
const C_BERSERK = new THREE.Color(ENEMY_HEX.berserkCore);
const C_STONE = new THREE.Color(STATUS_HEX.stone);
const C_FREEZE = new THREE.Color(STATUS_HEX.freeze);
const C_SHIELD = new THREE.Color(STATUS_HEX.shield);
const C_LOCK = new THREE.Color(STATUS_HEX.lock);
const C_FROST = new THREE.Color(STATUS_HEX.frost);
const C_POISON = new THREE.Color(STATUS_HEX.poison);
const C_CRACK = new THREE.Color(STATUS_HEX.crack);
const C_INFECT = new THREE.Color(STATUS_HEX.infect);
const C_ABSORB = new THREE.Color(STATUS_HEX.absorb);
const C_CLOUD = new THREE.Color(STATUS_HEX.cloud);

type StatusKey = 'frost' | 'stone' | 'poison' | 'crack' | 'lock' | 'infect' | 'absorb' | 'shield' | 'cloud';

/** 状态图标：形状 + 2.5 的状态色 */
const STATUS_ICON: Record<StatusKey, { icon: IconName; color: string }> = {
  frost: { icon: 'snowflake', color: STATUS_HEX.frost },
  stone: { icon: 'stone', color: STATUS_HEX.stone },
  poison: { icon: 'droplet', color: STATUS_HEX.poison },
  crack: { icon: 'crack', color: STATUS_HEX.crack },
  lock: { icon: 'lock', color: STATUS_HEX.lock },
  infect: { icon: 'spore', color: STATUS_HEX.infect },
  absorb: { icon: 'vortex', color: STATUS_HEX.absorb },
  shield: { icon: 'shield', color: STATUS_HEX.shield },
  cloud: { icon: 'cloud', color: STATUS_HEX.cloud },
};
const STATUS_KEYS = Object.keys(STATUS_ICON) as StatusKey[];

const hex = (c: string): number => parseInt(c.slice(1), 16);

function spriteMat(color: number, map: THREE.Texture | null = null): THREE.SpriteMaterial {
  return new THREE.SpriteMaterial({ color, map, depthTest: false, depthWrite: false, transparent: true });
}

const BAR_BG = spriteMat(hex(BASE_HEX.bg));
const BAR_FILL = {
  high: spriteMat(hex(STATUS_HEX.heal)),
  mid: spriteMat(hex(FAMILY_HEX.economy.glow)),
  low: spriteMat(hex(STATUS_HEX.danger)),
};

// ———————————————————————— 贴图 ————————————————————————

const iconTexCache = new Map<string, THREE.CanvasTexture>();

/** 状态图标贴图：深色圆底 + 形状图标 */
function statusIconTexture(icon: IconName, color: string): THREE.CanvasTexture {
  const key = icon + color;
  let tex = iconTexCache.get(key);
  if (tex) return tex;
  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 64;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.fillStyle = 'rgba(7,10,24,0.9)';
  c.beginPath();
  c.arc(32, 32, 30, 0, TAU);
  c.fill();
  drawIcon(c, icon, 13, 13, 38, color);
  tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  iconTexCache.set(key, tex);
  return tex;
}

const statusMats = new Map<StatusKey, THREE.SpriteMaterial>();

function statusSpriteMat(k: StatusKey): THREE.SpriteMaterial {
  let mat = statusMats.get(k);
  if (!mat) {
    mat = spriteMat(0xffffff, statusIconTexture(STATUS_ICON[k].icon, STATUS_ICON[k].color));
    statusMats.set(k, mat);
  }
  return mat;
}

const nameCache = new Map<string, THREE.CanvasTexture>();

function nameTexture(boss: BossId, berserk: boolean): THREE.CanvasTexture {
  const key = boss + (berserk ? ':b' : '');
  let tex = nameCache.get(key);
  if (tex) return tex;
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 64;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.fillStyle = 'rgba(7,10,24,0.86)';
  c.beginPath();
  c.moveTo(18, 6);
  c.lineTo(238, 6);
  c.lineTo(252, 32);
  c.lineTo(238, 58);
  c.lineTo(18, 58);
  c.lineTo(4, 32);
  c.closePath();
  c.fill();
  c.font = '700 32px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = berserk ? STATUS_HEX.danger : FAMILY_HEX.light.glow;
  c.fillText(BOSSES[boss].name + (berserk ? ' · 狂暴' : ''), 128, 34);
  tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  nameCache.set(key, tex);
  return tex;
}

let hornTex: THREE.CanvasTexture | null = null;

/** 狂暴角标：头顶一对向外挑的角 */
function hornTexture(): THREE.CanvasTexture {
  if (hornTex) return hornTex;
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 48;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.lineJoin = 'round';
  for (const sx of [1, -1]) {
    c.save();
    c.translate(64, 0);
    c.scale(sx, 1);
    c.beginPath();
    c.moveTo(44, 40);
    c.lineTo(18, 42);
    c.lineTo(8, 8);
    c.closePath();
    c.lineWidth = 5;
    c.strokeStyle = 'rgba(7,10,24,0.9)';
    c.stroke();
    c.fillStyle = STATUS_HEX.danger;
    c.fill();
    c.restore();
  }
  hornTex = new THREE.CanvasTexture(cv);
  hornTex.colorSpace = THREE.SRGBColorSpace;
  return hornTex;
}

// ———————————————————————— 共享材质与几何体 ————————————————————————

/** 状态壳：身体轮廓放大一圈；石化是石壳，冻结是冰壳，护盾是加色气泡 */
const SHELL_STONE = new THREE.MeshStandardMaterial({ color: STATUS_HEX.stone, roughness: 0.95, metalness: 0, flatShading: true, transparent: true, opacity: 0.8, depthWrite: false });
const SHELL_ICE = new THREE.MeshStandardMaterial({ color: STATUS_HEX.freeze, emissive: STATUS_HEX.frost, emissiveIntensity: GLOW_LEVEL.L0, roughness: 0.3, metalness: 0.1, flatShading: true, transparent: true, opacity: 0.5, depthWrite: false });
const SHELL_SHIELD = new THREE.MeshBasicMaterial({ color: STATUS_HEX.shield, transparent: true, opacity: 0.24, depthWrite: false, blending: THREE.AdditiveBlending });
/** 狂暴裂纹：沿身体棱线的一圈发光细条 */
const CRACK_MAT = new THREE.MeshBasicMaterial({ color: STATUS_HEX.danger, transparent: true, opacity: 0.9, depthWrite: false });
const RING_GEO = new THREE.RingGeometry(0.84, 1, 40).rotateX(-Math.PI / 2);
const TRAIL_GEO = new THREE.PlaneGeometry(0.24, 0.62).rotateX(-Math.PI / 2);

const shellCache = new Map<string, THREE.BufferGeometry>();
const crackCache = new Map<string, THREE.BufferGeometry>();

/** 把若干网格的几何体烘焙到 root 坐标系并合并（只留位置） */
function bake(root: THREE.Object3D, meshes: THREE.Mesh[]): THREE.BufferGeometry | null {
  root.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const m = new THREE.Matrix4();
  const parts: THREE.BufferGeometry[] = [];
  for (const mesh of meshes) {
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
    g.applyMatrix4(m.multiplyMatrices(inv, mesh.matrixWorld));
    parts.push(g);
  }
  const merged = parts.length > 1 ? mergeGeometries(parts, false) : (parts[0] ?? null);
  if (!merged) return null;
  for (const p of parts) if (p !== merged) p.dispose();
  merged.computeVertexNormals();
  return merged;
}

/** 狂暴裂纹：取身体最长的若干条棱，各放一根发光细条 */
function crackGeometry(root: THREE.Object3D, meshes: THREE.Mesh[], height: number): THREE.BufferGeometry | null {
  root.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const m = new THREE.Matrix4();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const segs: { a: THREE.Vector3; b: THREE.Vector3; len: number }[] = [];
  for (const mesh of meshes) {
    const edges = new THREE.EdgesGeometry(mesh.geometry, 28);
    const pos = edges.getAttribute('position');
    m.multiplyMatrices(inv, mesh.matrixWorld);
    for (let i = 0; i + 1 < pos.count; i += 2) {
      a.fromBufferAttribute(pos, i).applyMatrix4(m);
      b.fromBufferAttribute(pos, i + 1).applyMatrix4(m);
      const len = a.distanceTo(b);
      if (len > 0.1 && Math.max(a.y, b.y) > 0.05) segs.push({ a: a.clone(), b: b.clone(), len });
    }
    edges.dispose();
  }
  if (!segs.length) return null;
  segs.sort((p, q) => q.len - p.len);
  const pool = segs.slice(0, 18);
  const n = Math.min(8, pool.length);
  const t = Math.max(0.022, height * 0.02);
  const parts: THREE.BufferGeometry[] = [];
  const xAxis = new THREE.Vector3(1, 0, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const q = new THREE.Quaternion();
  for (let i = 0; i < n; i++) {
    const s = pool[Math.floor((i * pool.length) / n)];
    const dir = s.b.clone().sub(s.a).normalize();
    q.setFromUnitVectors(xAxis, dir);
    const mid = s.a.clone().add(s.b).multiplyScalar(0.5);
    parts.push(new THREE.BoxGeometry(s.len * 0.9, t, t).applyMatrix4(new THREE.Matrix4().compose(mid, q, one)));
  }
  return mergeGeometries(parts, false);
}

// ———————————————————————— 视图 ————————————————————————

type Role = 'body' | 'dark' | 'core' | 'accent';

interface MatRef {
  mat: THREE.MeshStandardMaterial;
  role: Role;
  base: THREE.Color;
  emissive: THREE.Color;
  glow: number;
  opacity: number;
}

export function enemyModelKey(e: Enemy): string {
  return e.kind === 'boss' && e.boss ? 'boss_' + e.boss : 'enemy_' + e.kind;
}

export class EnemyView {
  readonly root = new THREE.Group();
  readonly key: string;
  /** 头顶高度（世界单位），弹道与伤害数字用 */
  height = 1;

  private readonly model: THREE.Group;
  private readonly mats: MatRef[] = [];
  private readonly haloMats: THREE.MeshBasicMaterial[] = [];
  private readonly coreColor: THREE.Color;
  private readonly shell: THREE.Mesh | null = null;
  private readonly shellCenter = new THREE.Vector3();
  private readonly cracks: THREE.Mesh | null = null;
  private readonly ring: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly trail: THREE.Mesh | null = null;
  private readonly trailMat: THREE.MeshBasicMaterial | null = null;
  private readonly trailBack: number;
  private readonly barGroup = new THREE.Group();
  private readonly barBg: THREE.Sprite;
  private readonly fill: THREE.Sprite;
  private readonly nameSprite: THREE.Sprite;
  private readonly nameMat: THREE.SpriteMaterial;
  private readonly horns: THREE.Sprite;
  private readonly hornMat: THREE.SpriteMaterial;
  private readonly dots: Record<StatusKey, THREE.Sprite>;
  private readonly kind: EnemyKind;
  private readonly boss: BossId | null;
  private readonly baseHeight: number;
  private readonly ringRadius: number;
  private readonly barW: number;
  private scale = 1;
  private shellMat: THREE.Material | null = null;
  private spawnT = 0;
  private flash = 0;
  private walk = 0;
  private phase = 0;

  constructor(assets: Assets, key: string, kind: EnemyKind, boss: BossId | null) {
    this.key = key;
    this.kind = kind;
    this.boss = boss;
    this.model = assets.instance(key, true);
    this.model.rotation.order = 'YXZ';

    // 节点材质：身体哑光紫灰，核心与技能部件用技能色（首领）或危险红（小怪）
    const skill = boss ? BOSS_SKILL_HEX[boss] : null;
    const coreHex = skill ? skill.a : ENEMY_HEX.core;
    this.coreColor = new THREE.Color(coreHex);
    const coreGlow = skill ? GLOW_LEVEL.L1 : MOB_CORE_GLOW;

    const body = nodeMeshes(this.model, 'body');
    const dark = nodeMeshes(this.model, 'dark');
    const core = nodeMeshes(this.model, 'core');
    const accent = nodeMeshes(this.model, 'accent');
    const accent2 = nodeMeshes(this.model, 'accent2');
    for (const m of body) this.bind(m, 'body', ENEMY_HEX.body, '#000000', 0, 0.8);
    for (const m of dark) this.bind(m, 'dark', boss ? null : ENEMY_HEX.dark, '#000000', 0, 0.85);
    for (const m of core) this.bind(m, 'core', coreHex, coreHex, coreGlow, 0.4);
    for (const m of accent) this.bind(m, 'accent', coreHex, coreHex, GLOW_LEVEL.L1, 0.4);
    for (const m of accent2) this.bind(m, 'accent', skill?.b ?? coreHex, skill?.b ?? coreHex, GLOW_LEVEL.L1, 0.4);
    for (const m of nodeMeshes(this.model, 'halo')) {
      const mat = new THREE.MeshBasicMaterial({ color: coreHex, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending });
      m.material = mat;
      m.castShadow = false;
      m.receiveShadow = false;
      m.renderOrder = 1;
      this.haloMats.push(mat);
    }

    const box = new THREE.Box3().setFromObject(this.model);
    this.baseHeight = Math.max(0.4, box.max.y);
    this.height = this.baseHeight;
    this.ringRadius = Math.max(0.28, Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.54);
    this.trailBack = (box.max.z - box.min.z) * 0.5 + 0.16;
    this.barW = BAR_W[kind];
    const barH = BAR_H[kind];

    // 状态壳与狂暴裂纹：按模型名缓存几何体
    const shellGeo = shellCache.get(key) ?? bake(this.model, [...body, ...dark, ...accent, ...accent2]);
    if (shellGeo) {
      shellCache.set(key, shellGeo);
      this.shell = new THREE.Mesh(shellGeo, SHELL_STONE);
      this.shell.castShadow = false;
      this.shell.receiveShadow = false;
      this.shell.renderOrder = 2;
      this.shell.visible = false;
      box.getCenter(this.shellCenter);
      this.model.add(this.shell);
    }
    const crackGeo = crackCache.get(key) ?? crackGeometry(this.model, [...body, ...dark], this.baseHeight);
    if (crackGeo) {
      crackCache.set(key, crackGeo);
      this.cracks = new THREE.Mesh(crackGeo, CRACK_MAT);
      this.cracks.castShadow = false;
      this.cracks.receiveShadow = false;
      this.cracks.visible = false;
      this.model.add(this.cracks);
    }

    // 来源环：对手送来的小怪脚下带对手主色
    this.ringMat = new THREE.MeshBasicMaterial({ color: SIDE_HEX[0], transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.ring = new THREE.Mesh(RING_GEO, this.ringMat);
    this.ring.position.y = 0.04;
    this.ring.renderOrder = 1;
    this.ring.visible = false;
    this.root.add(this.ring);

    // 快速怪：贴地的短拖尾
    if (kind === 'speed') {
      this.trailMat = new THREE.MeshBasicMaterial({ map: glowTexture(), color: ENEMY_HEX.body, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      this.trail = new THREE.Mesh(TRAIL_GEO, this.trailMat);
      this.trail.renderOrder = 1;
      this.trail.visible = false;
      this.root.add(this.trail);
    }

    // 头顶：血条、首领名牌、狂暴角标、状态图标
    this.barBg = new THREE.Sprite(BAR_BG);
    this.barBg.scale.set(this.barW + 0.05, barH + 0.05, 1);
    this.barBg.renderOrder = 10;
    this.fill = new THREE.Sprite(BAR_FILL.high);
    this.fill.center.set(0, 0.5);
    this.fill.position.x = -this.barW / 2;
    this.fill.scale.set(this.barW, barH, 1);
    this.fill.renderOrder = 11;
    this.barGroup.add(this.barBg, this.fill);

    this.nameMat = spriteMat(0xffffff);
    this.nameSprite = new THREE.Sprite(this.nameMat);
    this.nameSprite.scale.set(1.5, 0.375, 1);
    this.nameSprite.position.y = 0.34;
    this.nameSprite.renderOrder = 12;
    this.nameSprite.visible = false;
    this.barGroup.add(this.nameSprite);

    this.hornMat = spriteMat(0xffffff, hornTexture());
    this.horns = new THREE.Sprite(this.hornMat);
    this.horns.scale.set(0.6, 0.225, 1);
    this.horns.position.y = kind === 'boss' ? 0.6 : 0.36;
    this.horns.renderOrder = 12;
    this.horns.visible = false;
    this.barGroup.add(this.horns);

    this.dots = {} as Record<StatusKey, THREE.Sprite>;
    for (const k of STATUS_KEYS) {
      const s = new THREE.Sprite(statusSpriteMat(k));
      s.scale.set(0.15, 0.15, 1);
      s.renderOrder = 12;
      s.visible = false;
      this.barGroup.add(s);
      this.dots[k] = s;
    }
    this.root.add(this.model, this.barGroup);
  }

  /** 按角色给节点材质定色；color 为空时保留模型自带的颜色（首领的专属暗色） */
  private bind(mesh: THREE.Mesh, role: Role, color: string | null, emissive: string, glow: number, roughness: number): void {
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (!mat || !mat.isMeshStandardMaterial) return;
    if (color) mat.color.set(color);
    mat.emissive.set(emissive);
    mat.emissiveIntensity = glow;
    mat.roughness = roughness;
    mat.metalness = 0;
    mat.flatShading = true;
    this.mats.push({ mat, role, base: mat.color.clone(), emissive: mat.emissive.clone(), glow, opacity: mat.opacity });
  }

  /** 从对象池取出后重置状态 */
  reset(e: Enemy): void {
    this.spawnT = 0;
    this.flash = 0;
    this.walk = Math.random() * TAU;
    this.phase = Math.random() * TAU;
    this.root.visible = true;
    this.root.rotation.set(0, 0, 0);
    this.model.position.set(0, 0, 0);
    this.model.rotation.set(0, 0, 0);
    this.barGroup.visible = true;

    const sc = e.mini ? (e.boss === 'slime' ? MINI_SLIME : MINI_BOSS) : 1;
    this.scale = sc;
    this.model.scale.setScalar(sc);
    this.height = this.baseHeight * sc;
    this.barGroup.position.y = this.height + (this.kind === 'boss' ? 0.3 : 0.24);
    this.barGroup.scale.setScalar(e.side === 1 ? FAR_UI : 1);

    // 半透明：幽灵 0.8，小史莱姆 0.55，其余恢复模型自带的不透明度
    const opacity = this.kind === 'ghost' ? 0.8 : e.boss === 'slime' && e.mini ? 0.55 : -1;
    for (const m of this.mats) {
      if (m.role !== 'body' && m.role !== 'dark') continue;
      const o = opacity >= 0 ? opacity : m.opacity;
      const tr = o < 1;
      if (m.mat.transparent !== tr) {
        m.mat.transparent = tr;
        m.mat.needsUpdate = true;
      }
      m.mat.opacity = o;
      m.mat.depthWrite = !tr;
    }

    // 来源环：对手送来的小怪脚下带对手主色
    this.ring.visible = e.sent;
    if (e.sent) {
      this.ringMat.color.set(SIDE_HEX[(1 - e.side) as Side]);
      this.ring.scale.setScalar(this.ringRadius * sc);
    }
    if (this.boss) {
      this.nameMat.map = nameTexture(this.boss, e.berserk);
      this.nameMat.needsUpdate = true;
      this.nameSprite.visible = true;
    }
    this.horns.visible = e.berserk;
    if (this.cracks) this.cracks.visible = e.berserk;
    this.shellMat = null;
    if (this.shell) this.shell.visible = false;
    if (this.trail) this.trail.visible = false;
  }

  /** 本垒打：被击飞时收起血条与状态图标 */
  launch(): void {
    this.barGroup.visible = false;
    if (this.trail) this.trail.visible = false;
  }

  /** 受击闪白 */
  hit(): void {
    this.flash = 1;
  }

  update(dt: number, time: number, e: Enemy, dist: number): void {
    pathWorld(e.side, dist, tmpXZ);
    this.root.position.set(tmpXZ.x, 0, tmpXZ.z);
    this.model.rotation.y = tmpXZ.angle;

    // 入场：从门内落到路径上；被锁 / 冻结 / 石化时停下脚步
    if (this.spawnT < 1) this.spawnT = Math.min(1, this.spawnT + dt / 0.3);
    const sp = this.spawnT;
    const moving = e.locked > 0 || e.frozen > 0 || e.stone > 0 ? 0 : 1;
    const step = Math.sin(this.walk);
    const hop = Math.abs(step);
    let bob = 0;
    let sxz = 1;
    let sy = 1;
    let sway = 0;
    let tilt = 0;
    switch (this.kind) {
      case 'speed':
        tilt = 0.16 * moving;
        break;
      case 'big':
        bob = hop * 0.045 * moving;
        sxz = 1 + hop * 0.035 * moving;
        sy = 1 - hop * 0.05 * moving;
        sway = step * 0.035 * moving;
        break;
      case 'ghost':
        bob = 0.05 + Math.sin(time * 2.6 + this.phase) * 0.06;
        break;
      case 'boss':
        bob = hop * 0.03 * moving;
        sway = step * 0.03 * moving;
        break;
      default:
        bob = hop * 0.07 * moving;
        sy = 1 + (hop - 0.5) * 0.08 * moving;
        sxz = 1 - (hop - 0.5) * 0.04 * moving;
        sway = step * 0.06 * moving;
        break;
    }
    this.walk += dt * (this.kind === 'speed' ? 14 : this.kind === 'big' ? 6 : this.kind === 'boss' ? 5 : 9) * moving;
    const drop = (1 - sp) * (1 - sp) * (this.kind === 'boss' ? 1.1 : 0.7);
    this.model.position.set(e.locked > 0 ? Math.sin(time * 40) * 0.012 : 0, bob + drop, 0);
    this.model.rotation.x = tilt;
    this.model.rotation.z = sway;
    this.model.scale.set(this.scale * sxz, this.scale * sy, this.scale * sxz);

    // 快速怪：贴地的短拖尾
    if (this.trail && this.trailMat) {
      const show = moving > 0 && sp >= 1;
      this.trail.visible = show;
      if (show) {
        const back = this.trailBack * this.scale;
        this.trail.position.set(-Math.sin(tmpXZ.angle) * back, 0.03, -Math.cos(tmpXZ.angle) * back);
        this.trail.rotation.y = tmpXZ.angle;
        this.trail.scale.setScalar(this.scale);
        this.trailMat.opacity = 0.42 + Math.sin(time * 18 + this.phase) * 0.1;
      }
    }

    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt / 0.12);
    const pulse = e.berserk ? 0.5 + 0.5 * Math.sin(time * 6 + this.phase) : 0;

    // 状态：石化 / 冻结 / 护盾套状态壳，其余只做染色
    let tint: THREE.Color | null = null;
    let amt = 0;
    let shell: THREE.Material | null = null;
    if (e.stone > 0) {
      tint = C_STONE;
      amt = 0.55;
      shell = SHELL_STONE;
    } else if (e.frozen > 0) {
      tint = C_FREEZE;
      amt = 0.45;
      shell = SHELL_ICE;
    } else if (e.shieldT > 0) {
      tint = C_SHIELD;
      amt = 0.18;
      shell = SHELL_SHIELD;
    } else if (e.locked > 0) {
      tint = C_LOCK;
      amt = 0.3;
    } else if (e.frost > 0 || e.bliz > 0) {
      tint = C_FROST;
      amt = 0.16 + 0.1 * Math.min(3, e.frost + e.bliz);
    } else if (e.poisonT > 0) {
      tint = C_POISON;
      amt = 0.3;
    } else if (e.crack > 0) {
      tint = C_CRACK;
      amt = 0.1 * e.crack;
    } else if (e.infect) {
      tint = C_INFECT;
      amt = 0.28;
    } else if (e.absorb > 0) {
      tint = C_ABSORB;
      amt = 0.28;
    } else if (e.cloud) {
      tint = C_CLOUD;
      amt = 0.2;
    }

    for (const m of this.mats) {
      const mat = m.mat;
      mat.color.copy(m.base);
      mat.emissive.copy(m.emissive);
      let glow = m.glow;
      if (m.role === 'body' || m.role === 'dark') {
        if (tint) mat.color.lerp(tint, amt);
        if (e.berserk) {
          mat.emissive.copy(C_DANGER);
          glow = 0.1 + pulse * 0.12;
        }
      } else if (e.berserk && m.role === 'core') {
        // 狂暴：核心换成白热
        mat.color.copy(C_BERSERK);
        mat.emissive.copy(C_BERSERK);
        glow = GLOW_LEVEL.L2 + pulse * 0.4;
      } else if (e.stone > 0) {
        mat.color.lerp(C_STONE, 0.8);
        mat.emissive.lerp(C_STONE, 0.8);
        glow *= 0.2;
      } else if (e.frozen > 0) {
        glow *= 0.45;
      }
      if (this.flash > 0) {
        mat.emissive.lerp(C_WHITE, this.flash);
        glow = Math.max(glow, this.flash * 1.2);
      }
      mat.emissiveIntensity = glow;
    }
    const halo = e.berserk ? C_BERSERK : this.coreColor;
    const haloOpacity = (e.stone > 0 ? 0.08 : e.frozen > 0 ? 0.15 : 0.3) + pulse * 0.12;
    for (const mat of this.haloMats) {
      mat.color.copy(halo);
      mat.opacity = haloOpacity;
    }

    // 状态壳：以包围盒中心为基准放大，保留剪影
    if (this.shell) {
      if (shell !== this.shellMat) {
        this.shellMat = shell;
        this.shell.visible = shell !== null;
        if (shell) this.shell.material = shell;
      }
      if (shell) {
        const k = shell === SHELL_SHIELD ? 1.22 : 1.07;
        this.shell.position.copy(this.shellCenter).multiplyScalar(1 - k);
        this.shell.scale.setScalar(k);
      }
    }
    if (e.shieldT > 0) SHELL_SHIELD.opacity = 0.2 + Math.sin(time * 5) * 0.07;
    if (this.cracks) CRACK_MAT.opacity = 0.6 + pulse * 0.4;

    const ratio = Math.max(0, Math.min(1, e.hp / e.maxHp));
    this.fill.scale.x = Math.max(0.0001, this.barW * ratio);
    this.fill.material = ratio > 0.5 ? BAR_FILL.high : ratio > 0.25 ? BAR_FILL.mid : BAR_FILL.low;

    // 状态图标：排在血条上方，从左往右
    let n = 0;
    const on = (k: StatusKey, active: boolean): void => {
      const s = this.dots[k];
      s.visible = active;
      if (active) {
        s.position.set(-this.barW / 2 + 0.075 + n * 0.15, 0.16, 0);
        n += 1;
      }
    };
    on('frost', e.frost > 0 || e.bliz > 0 || e.snow > 0 || (e.frozen > 0 && e.stone <= 0));
    on('stone', e.stone > 0);
    on('poison', e.poisonT > 0);
    on('crack', e.crack > 0);
    on('lock', e.locked > 0);
    on('infect', e.infect);
    on('absorb', e.absorb > 0);
    on('shield', e.shieldT > 0);
    on('cloud', e.cloud);
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const m of this.mats) m.mat.dispose();
    for (const mat of this.haloMats) mat.dispose();
    this.ringMat.dispose();
    this.nameMat.dispose();
    this.hornMat.dispose();
    if (this.trailMat) this.trailMat.dispose();
  }
}
