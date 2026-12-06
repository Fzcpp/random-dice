// 敌人的 3D 表现：forma 导出的小怪 / Boss 模型 + 血条 + 状态染色。视图按模型名放进对象池复用。
import * as THREE from 'three';
import { BOSSES, ENEMY_COLOR } from '../core/enemyData';
import type { BossId, EnemyKind } from '../core/types';
import type { Enemy } from '../game/Battle';
import { Assets } from './assets';
import { WorldXZ, pathWorld } from './layout';

const TAU = Math.PI * 2;
const SCALE: Record<EnemyKind, number> = { common: 1.25, speed: 1.25, big: 1.15, boss: 1.3, ghost: 1.15 };
const BAR_W: Record<EnemyKind, number> = { common: 0.56, speed: 0.5, big: 0.86, boss: 1.5, ghost: 0.46 };
const BAR_H: Record<EnemyKind, number> = { common: 0.085, speed: 0.085, big: 0.1, boss: 0.14, ghost: 0.08 };
const tmpXZ: WorldXZ = { x: 0, z: 0, angle: 0 };

const C_WHITE = new THREE.Color(0xffffff);
const C_ICE = new THREE.Color(0x9ccfff);
const C_GREEN = new THREE.Color(0x8ee34b);
const C_PURPLE = new THREE.Color(0xd6a3ff);
const C_TEAL = new THREE.Color(0x7be0a0);
const C_VIOLET = new THREE.Color(0xc77dff);
const C_GOLD = new THREE.Color(0xffd166);
const C_RED = new THREE.Color(0xff3b4d);
/** 石化：灰绿石色 */
const C_STONE = new THREE.Color(0x8f9c92);

interface MatRef {
  mat: THREE.MeshStandardMaterial;
  base: THREE.Color;
  emissive: THREE.Color;
}

type StatusKey = 'frost' | 'poison' | 'crack' | 'lock' | 'infect' | 'absorb' | 'shield' | 'cloud' | 'stone';

const STATUS_COLOR: Record<StatusKey, number> = {
  frost: 0x9ccfff,
  poison: 0x8ee34b,
  crack: 0xd6a3ff,
  lock: 0xffffff,
  infect: 0x7be0a0,
  absorb: 0xc77dff,
  shield: 0xffd166,
  cloud: 0xdfe6f5,
  stone: 0x9fb3a6,
};

let dotTex: THREE.CanvasTexture | null = null;
function dotTexture(): THREE.CanvasTexture {
  if (dotTex) return dotTex;
  const cv = document.createElement('canvas');
  cv.width = 32;
  cv.height = 32;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.fillStyle = '#0a0c18';
  c.beginPath();
  c.arc(16, 16, 15, 0, TAU);
  c.fill();
  c.fillStyle = '#ffffff';
  c.beginPath();
  c.arc(16, 16, 10.5, 0, TAU);
  c.fill();
  dotTex = new THREE.CanvasTexture(cv);
  dotTex.colorSpace = THREE.SRGBColorSpace;
  return dotTex;
}

function spriteMat(color: number, map: THREE.Texture | null = null): THREE.SpriteMaterial {
  return new THREE.SpriteMaterial({ color, map, depthTest: false, depthWrite: false, transparent: true });
}

const BAR_BG = spriteMat(0x0a0c18);
const BAR_FILL = {
  high: spriteMat(0x5fe08a),
  mid: spriteMat(0xffd166),
  low: spriteMat(0xff5d6c),
};
const STATUS_MATS: Record<StatusKey, THREE.SpriteMaterial> = {
  frost: spriteMat(STATUS_COLOR.frost, dotTexture()),
  poison: spriteMat(STATUS_COLOR.poison, dotTexture()),
  crack: spriteMat(STATUS_COLOR.crack, dotTexture()),
  lock: spriteMat(STATUS_COLOR.lock, dotTexture()),
  infect: spriteMat(STATUS_COLOR.infect, dotTexture()),
  absorb: spriteMat(STATUS_COLOR.absorb, dotTexture()),
  shield: spriteMat(STATUS_COLOR.shield, dotTexture()),
  cloud: spriteMat(STATUS_COLOR.cloud, dotTexture()),
  stone: spriteMat(STATUS_COLOR.stone, dotTexture()),
};
const STATUS_KEYS = Object.keys(STATUS_MATS) as StatusKey[];

const nameCache = new Map<string, THREE.CanvasTexture>();

function nameTexture(boss: BossId, berserk: boolean): THREE.CanvasTexture {
  const key = boss + (berserk ? ':b' : '');
  let tex = nameCache.get(key);
  if (tex) return tex;
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 64;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.fillStyle = 'rgba(10,12,24,0.82)';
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
  c.fillStyle = berserk ? '#ff7a86' : '#ffe9b0';
  c.fillText(BOSSES[boss].name + (berserk ? ' · 狂暴' : ''), 128, 34);
  tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  nameCache.set(key, tex);
  return tex;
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
  private readonly barGroup = new THREE.Group();
  private readonly barBg: THREE.Sprite;
  private readonly fill: THREE.Sprite;
  private readonly nameSprite: THREE.Sprite;
  private readonly nameMat: THREE.SpriteMaterial;
  private readonly dots: Record<StatusKey, THREE.Sprite>;
  private readonly kind: EnemyKind;
  private readonly boss: BossId | null;
  private baseScale = 1;
  private barW = 0.5;
  private spawnT = 0;
  private flash = 0;
  private walk = 0;

  constructor(assets: Assets, key: string, kind: EnemyKind, boss: BossId | null) {
    this.key = key;
    this.kind = kind;
    this.boss = boss;
    this.model = assets.instance(key, true);

    this.model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (kind !== 'boss' && mesh.name === 'body') {
        mat.color.set(ENEMY_COLOR[kind]);
        if (kind === 'ghost') {
          mat.transparent = true;
          mat.opacity = 0.86;
        }
      }
      this.mats.push({ mat, base: mat.color.clone(), emissive: mat.emissive.clone() });
    });

    const box = new THREE.Box3().setFromObject(this.model);
    this.baseScale = SCALE[kind];
    this.height = Math.max(0.4, box.max.y * this.baseScale);
    this.barW = BAR_W[kind];
    const barH = BAR_H[kind];

    this.root.add(this.model);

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

    this.dots = {} as Record<StatusKey, THREE.Sprite>;
    for (const k of STATUS_KEYS) {
      const s = new THREE.Sprite(STATUS_MATS[k]);
      s.scale.set(0.13, 0.13, 1);
      s.renderOrder = 12;
      s.visible = false;
      this.barGroup.add(s);
      this.dots[k] = s;
    }
    this.root.add(this.barGroup);
  }

  /** 从对象池取出后重置状态 */
  reset(e: Enemy): void {
    this.spawnT = 0;
    this.flash = 0;
    this.walk = Math.random() * TAU;
    this.root.visible = true;
    this.root.rotation.set(0, 0, 0);
    this.model.position.set(0, 0, 0);
    this.barGroup.visible = true;
    let sc = this.baseScale;
    if (e.mini) sc *= 0.62;
    if (e.berserk) sc *= 1.12;
    this.model.scale.setScalar(sc);
    this.height = (this.height / this.baseScale) * sc;
    this.barGroup.position.y = this.height + (e.kind === 'boss' ? 0.3 : 0.24);
    if (this.boss) {
      this.nameMat.map = nameTexture(this.boss, e.berserk);
      this.nameMat.needsUpdate = true;
      this.nameSprite.visible = true;
    }
  }

  /** 本垒打：被击飞时收起血条与状态点 */
  launch(): void {
    this.barGroup.visible = false;
  }

  /** 受击闪白 */
  hit(): void {
    this.flash = 1;
  }

  update(dt: number, time: number, e: Enemy, dist: number): void {
    pathWorld(e.side, dist, tmpXZ);
    this.root.position.set(tmpXZ.x, 0, tmpXZ.z);
    this.model.rotation.y = tmpXZ.angle;

    if (this.spawnT < 1) this.spawnT = Math.min(1, this.spawnT + dt / 0.3);
    const sp = this.spawnT;
    const moving = e.locked > 0 || e.frozen > 0 ? 0 : 1;
    this.walk += dt * (this.kind === 'speed' ? 14 : 9) * moving;
    const bob = Math.abs(Math.sin(this.walk)) * 0.05 * moving;
    this.model.position.y = bob + (1 - sp) * (1 - sp) * 1.1;
    this.model.rotation.z = Math.sin(this.walk) * 0.07 * moving;
    if (e.locked > 0) this.model.position.x = Math.sin(time * 40) * 0.012;

    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt / 0.12);

    let tint: THREE.Color | null = null;
    let amt = 0;
    if (e.stone > 0) {
      tint = C_STONE;
      amt = 0.72;
    } else if (e.frozen > 0) {
      tint = C_ICE;
      amt = 0.62;
    } else if (e.shieldT > 0) {
      tint = C_GOLD;
      amt = 0.4;
    } else if (e.locked > 0) {
      tint = C_WHITE;
      amt = 0.35;
    } else if (e.frost > 0 || e.bliz > 0) {
      tint = C_ICE;
      amt = 0.16 + 0.1 * Math.min(3, e.frost + e.bliz);
    } else if (e.poisonT > 0) {
      tint = C_GREEN;
      amt = 0.3;
    } else if (e.crack > 0) {
      tint = C_PURPLE;
      amt = 0.1 * e.crack;
    } else if (e.infect) {
      tint = C_TEAL;
      amt = 0.28;
    } else if (e.absorb > 0) {
      tint = C_VIOLET;
      amt = 0.28;
    } else if (e.cloud) {
      tint = C_WHITE;
      amt = 0.2;
    }
    const pulse = e.berserk ? 0.2 + Math.sin(time * 6) * 0.1 : 0;
    for (const m of this.mats) {
      m.mat.color.copy(m.base);
      if (tint) m.mat.color.lerp(tint, amt);
      m.mat.emissive.copy(m.emissive);
      if (pulse > 0) m.mat.emissive.lerp(C_RED, pulse);
      if (this.flash > 0) m.mat.emissive.lerp(C_WHITE, this.flash * 0.7);
    }

    const ratio = Math.max(0, Math.min(1, e.hp / e.maxHp));
    this.fill.scale.x = Math.max(0.0001, this.barW * ratio);
    this.fill.material = ratio > 0.5 ? BAR_FILL.high : ratio > 0.25 ? BAR_FILL.mid : BAR_FILL.low;

    let n = 0;
    const on = (k: StatusKey, active: boolean): void => {
      const s = this.dots[k];
      s.visible = active;
      if (active) {
        s.position.set(-this.barW / 2 + 0.07 + n * 0.14, 0.15, 0);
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
    this.nameMat.dispose();
  }
}
