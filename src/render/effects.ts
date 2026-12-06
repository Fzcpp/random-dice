// 特效：按 ART.md 第 5 节的「六个积木」组织——环 / 柱 / 弧 / 片 / 粒 / 字。
// 每个特效都是 1–3 个积木的组合；颜色只取三处：骰子的元素发光色、STATUS_HEX、危险红。
// 时长按 ART.md 第 5 节：命中 0.15 秒、击杀 0.35 秒、召唤 / 合成 0.5 秒、Boss 技能预警 ≥ 1 秒。
// 尺寸按同一节：命中类 ≤ 0.3、范围类 ≤ 1.9；全屏类只给 Boss 入场与漏怪。
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ATOM_RADIUS, CLOUD_RADIUS, FACTORY_RADIUS, METEOR_DELAY, PATH_LENGTH, SAND_RADIUS, SPLASH_RADIUS, TOXIN_RADIUS } from '../core/balance';
import { DICE } from '../core/diceData';
import { GLOW_LEVEL } from '../core/palette';
import { BIG_ATOM_RADIUS } from '../core/traitData';
import type { Side } from '../core/types';
import type { Battle } from '../game/Battle';
import { Assets } from './assets';
import { ArcBlock } from './fx/arc';
import { GOLD, MUTED, STATUS_COLOR, TEXT, diceColor } from './fx/colors';
import { FX_RED } from './fx/colors';
import { FloaterBlock } from './fx/floater';
import { ParticleBlock } from './fx/particle';
import { PillarBlock } from './fx/pillar';
import { PlateBlock, fakeBloom, type HeldPlate } from './fx/plate';
import { RingBlock } from './fx/ring';
import { WorldXZ, pathWorld, slotWorld } from './layout';
import type { Stage } from './stage';

export { FX_RED };

const TAU = Math.PI * 2;
const SIDES: readonly Side[] = [0, 1];

/** 命中类时长（秒） */
const T_HIT = 0.15;
/** 击杀类时长（秒） */
const T_KILL = 0.35;
/** 召唤 / 合成类时长（秒） */
const T_SUMMON = 0.5;
/** 状态类时长（秒） */
const T_STATE = 0.5;
/** Boss 技能预警时长（秒），不小于 1 秒 */
const T_WARN = 1.1;
/** 命中类最大半径 */
const R_HIT = 0.3;
/** 范围类最大半径 */
const R_AREA = 1.9;

/** 弹珠每一跳的出发间隔（秒）：规则核心一次结算完所有弹射，表现层按跳数依次播放 */
const PIN_HOP = 0.07;
/** 滚石模型半径（与 assets/models/src/boulder.forma 一致） */
const BOULDER_RADIUS = 0.42;

// ———————————————————————— 场地物件 ————————————————————————

/** 场地上的一件常驻物（陷阱、毒雾、陨石）：自带材质或贴图 */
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
  bloom: THREE.Sprite | null;
  seen: number;
  age: number;
}

/** 护盾光幕：半透明发光体，透明度随剩余时间变化 */
interface WallItem {
  group: THREE.Group;
  wall: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  bloom: THREE.Sprite | null;
  seen: number;
  age: number;
}

/** 一团由若干片组成的云（普通云、沙云） */
interface CloudItem {
  puffs: HeldPlate[];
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
  readonly particles = new ParticleBlock(600);
  private readonly stage: Stage;
  private readonly assets: Assets;
  private readonly root = new THREE.Group();
  /** 积木一：环 */
  private readonly rings = new RingBlock(40);
  /** 积木二：柱 */
  private readonly pillars = new PillarBlock(24);
  /** 积木三：弧 */
  private readonly arcs = new ArcBlock();
  /** 积木四：片 */
  private readonly plates = new PlateBlock(28);
  /** 积木六：字 */
  private readonly floaters: FloaterBlock;
  private readonly traps = new Map<number, FieldItem>();
  private readonly toxins = new Map<number, FieldItem>();
  private readonly clouds = new Map<number, CloudItem>();
  private readonly sands = new Map<number, { plate: HeldPlate; seen: number; age: number }>();
  private readonly sandClouds = new Map<number, CloudItem>();
  private readonly mines = new Map<number, LitItem>();
  private readonly factories = new Map<number, LitItem>();
  private readonly shields = new Map<number, WallItem>();
  private readonly waves = new Map<number, LitItem>();
  private readonly atoms = new Map<string, AtomItem>();
  private readonly meteors = new Map<string, { obj: THREE.Mesh; seen: number }>();
  private readonly boulders = new Map<string, { obj: THREE.Object3D; seen: number }>();
  private readonly trapGeo = trapGeometry();
  private readonly mineGeo = mineGeometry();
  private readonly factoryGeo = factoryGeometry();
  private readonly wallGeo = wallGeometry();
  private readonly waveGeo = waveGeometry();
  private readonly atomGeo = new THREE.IcosahedronGeometry(0.1, 0);
  private readonly atomMat = new THREE.MeshBasicMaterial({ color: diceColor('atomic') });
  private readonly toxinGeo = new THREE.SphereGeometry(1, 18, 8, 0, TAU, 0, Math.PI / 2);
  private readonly rockGeo = new THREE.DodecahedronGeometry(0.25, 0);
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpXZ: WorldXZ = { x: 0, z: 0, angle: 0 };
  private readonly screen = { x: 0, y: 0, visible: false };
  private frame = 0;

  constructor(stage: Stage, floaterRoot: HTMLElement, assets: Assets) {
    this.stage = stage;
    this.assets = assets;
    this.floaters = new FloaterBlock(floaterRoot, 44);
    this.root.add(
      this.particles.points,
      this.rings.group,
      this.pillars.group,
      this.arcs.group,
      this.plates.group,
    );
    stage.scene.add(this.root);
  }

  /** 降级开关：关掉后每个特效只留环、柱、字 */
  setParticles(on: boolean): void {
    this.particles.enabled = on;
    this.arcs.setEnabled(on);
    this.plates.enabled = on;
  }

  shake(amount: number): void {
    this.stage.shake(amount);
  }

  // ———————————————————————— 积木组合 ————————————————————————

  /** 召唤 = 柱 + 环 + 粒 */
  summon(x: number, z: number, color: THREE.Color): void {
    this.pillars.spawn({ x, z, color, ttl: T_SUMMON, height: 2.2 });
    this.rings.spawn({ x, z, color, r0: 0.25, r1: 0.9, ttl: T_SUMMON, level: 2 });
    this.particles.burst(x, 0.25, z, color, 10, 2.2, 0.4, 0, 0.7);
  }

  /** 合成 = 双环收拢 + 粒 */
  merge(x: number, z: number, color: THREE.Color): void {
    this.rings.spawn({ x, z, color, r0: 0.9, r1: 0.25, ttl: T_SUMMON, level: 2 });
    this.rings.spawn({ x, z, color, r0: 1.6, r1: 0.6, ttl: T_SUMMON, level: 2, alpha: 0.7 });
    this.particles.burst(x, 0.5, z, color, 18, 3.2, 0.5, 4, 0.9);
  }

  /** 变身 = 环 + 粒 */
  transform(x: number, z: number): void {
    this.rings.spawn({ x, z, color: STATUS_COLOR.gravity, r0: 0.9, r1: 0.25, ttl: T_STATE, level: 2 });
    this.particles.burst(x, 0.5, z, STATUS_COLOR.gravity, 8, 1.8, 0.4, 0, 0.6);
  }

  /** 骰子被摧毁 = 环 + 粒 */
  destroy(x: number, z: number): void {
    this.rings.spawn({ x, z, color: STATUS_COLOR.danger, r0: 0.25, r1: 0.75, ttl: T_KILL, level: 2 });
    this.particles.burst(x, 0.4, z, STATUS_COLOR.danger, 16, 3.2, 0.45, 6, 0.6);
  }

  /** 升点 = 柱 + 环 + 粒 */
  power(x: number, z: number, color: THREE.Color): void {
    this.pillars.spawn({ x, z, color, ttl: T_STATE, height: 2.4 });
    this.rings.spawn({ x, z, color, r0: 0.25, r1: 0.9, ttl: T_STATE, level: 2 });
    this.particles.burst(x, 0.7, z, color, 8, 1.6, 0.5, -1.5, 0.9);
  }

  /** 冻结 = 环 + 粒 */
  frost(x: number, z: number): void {
    this.rings.spawn({ x, z, color: STATUS_COLOR.frost, r0: 0.4, r1: 1.5, ttl: T_STATE, level: 2, alpha: 0.8 });
    this.particles.burst(x, 0.4, z, STATUS_COLOR.frost, 8, 1.6, 0.5, 0, 0.4);
  }

  /** 弹道 = 弧（落点再补环 + 粒） */
  shot(from: THREE.Vector3, target: number, to: THREE.Vector3, color: THREE.Color, speed = 17): void {
    this.arcs.shot(from, target, to, color, speed);
  }

  /** 重击落点 = 小环 + 粒 */
  smite(x: number, y: number, z: number, color: THREE.Color): void {
    this.rings.spawn({ x, z, color, r0: 0.12, r1: R_HIT, ttl: T_HIT, level: 2 });
    this.particles.burst(x, y, z, color, 14, 3.6, 0.3, 6, 0.7);
    this.particles.burst(x, y, z, GOLD, 6, 2.4, 0.28, 0, 0.4);
  }

  /** 本垒打 = 粒 + 环 + 字 */
  homeRun(x: number, y: number, z: number): void {
    this.particles.burst(x, y, z, GOLD, 22, 4.2, 0.6, 4, 0.9);
    this.rings.spawn({ x, z, color: GOLD, r0: 0.3, r1: 0.9, ttl: T_KILL, level: 2 });
    this.number(x, y + 0.9, z, '本垒打！', 'homerun');
  }

  /** 命中 = 粒 + 小环；暴击用金色 */
  spark(x: number, y: number, z: number, color: THREE.Color, crit: boolean): void {
    this.particles.burst(x, y, z, crit ? GOLD : color, crit ? 10 : 3, crit ? 3 : 1.6, 0.2, 0, 0.4);
    this.rings.spawn({ x, z, color: crit ? GOLD : color, r0: 0.08, r1: R_HIT, ttl: T_HIT, level: 2, alpha: 0.85 });
  }

  /** 击杀 = 粒 + 环（首领再加一根柱） */
  kill(x: number, y: number, z: number, color: THREE.Color, boss: boolean): void {
    this.particles.burst(x, y, z, color, boss ? 40 : 12, boss ? 4.6 : 2.6, 0.6, 5, 0.6);
    this.rings.spawn({ x, z, color, r0: 0.2, r1: boss ? 1.2 : 0.45, ttl: T_KILL, level: 2 });
    if (boss) {
      this.pillars.spawn({ x, z, color, ttl: 0.7, height: 3.2 });
      this.shake(0.16);
    }
  }

  /** 漏怪 = 门红闪（环）+ 粒，全屏类 */
  leak(x: number, z: number): void {
    this.rings.spawn({ x, z, color: STATUS_COLOR.danger, r0: 0.4, r1: 2.2, ttl: 0.55, level: 3 });
    this.rings.spawn({ x, z, color: STATUS_COLOR.danger, r0: 0.2, r1: 1.1, ttl: 0.4, level: 3, alpha: 0.8 });
    this.particles.burst(x, 0.4, z, STATUS_COLOR.danger, 20, 3.4, 0.55, 5, 0.8);
  }

  /** Boss 入场 = 柱 + 环（全屏类）+ 粒 */
  bossSpawn(x: number, z: number): void {
    this.pillars.spawn({ x, z, color: STATUS_COLOR.danger, ttl: 0.9, height: 4 });
    this.rings.spawn({ x, z, color: STATUS_COLOR.danger, r0: 0.5, r1: 2.6, ttl: 0.8, level: 3 });
    this.particles.burst(x, 0.5, z, STATUS_COLOR.danger, 26, 3.6, 0.7, 4, 0.7);
  }

  /** Boss 技能预警 = 片（危险区域）+ 环，停留 ≥ 1 秒 */
  skill(x: number, z: number): void {
    this.plates.spawn({ x, z, color: STATUS_COLOR.danger, size: 1.9, ttl: T_WARN, alpha: 0.55, level: 3 });
    this.rings.spawn({ x, z, color: STATUS_COLOR.danger, r0: 1.3, r1: 0.35, ttl: T_WARN, level: 3 });
  }

  /** 暗杀 = 弧 + 环 */
  assassinate(fromX: number, fromZ: number, toX: number, toZ: number, delay: number): void {
    const c = diceColor('assassin');
    this.rings.spawn({ x: fromX, z: fromZ, color: c, r0: 0.2, r1: 0.9, ttl: 0.35, level: 2 });
    this.arcs.strike(fromX, 0.7, fromZ, toX, 0.7, toZ, Math.max(0.1, delay), c);
  }

  /** 暗杀落空 = 环 */
  fizzle(x: number, z: number): void {
    this.rings.spawn({ x, z, color: MUTED, r0: 0.3, r1: 0.8, ttl: 0.4, level: 1, alpha: 0.5 });
  }

  /** 改造电力 = 弧 + 落点环 + 粒 */
  arc(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color): void {
    this.arcs.bolt(from, to, color, 0.25);
    this.particles.burst(to.x, to.y, to.z, color, 4, 1.8, 0.2, 0, 0.3);
    this.rings.spawn({ x: to.x, z: to.z, color, r0: 0.08, r1: R_HIT, ttl: T_HIT, level: 2, alpha: 0.85 });
  }

  /** 雪球满层爆炸 = 环 + 粒 */
  snowBoom(x: number, z: number): void {
    this.rings.spawn({ x, z, color: STATUS_COLOR.freeze, r0: 0.3, r1: Math.min(SPLASH_RADIUS * 1.15, R_AREA), ttl: T_KILL, level: 2 });
    this.particles.burst(x, 0.4, z, STATUS_COLOR.freeze, 16, 3, 0.45, 3, 0.8);
  }

  /** 即死 = 粒 + 环 + 字 */
  insta(x: number, y: number, z: number): void {
    this.particles.burst(x, y, z, STATUS_COLOR.crack, 20, 3.4, 0.5, 2, 0.9);
    this.rings.spawn({ x, z, color: STATUS_COLOR.crack, r0: 1.2, r1: 0.25, ttl: T_KILL, level: 2 });
    this.number(x, y + 0.7, z, '即死', 'insta');
  }

  /** 破碎成长判定 = 环 + 粒 + 字 */
  grow(x: number, z: number, up: boolean): void {
    const c = up ? STATUS_COLOR.heal : STATUS_COLOR.danger;
    this.rings.spawn({ x, z, color: c, r0: 0.3, r1: 1.0, ttl: T_STATE, level: 2 });
    this.particles.burst(x, 0.5, z, c, 8, up ? 1.8 : 1.2, 0.4, 0, up ? 0.9 : 0.2);
    this.number(x, 1.1, z, up ? '成长 +1' : '失败 −1', up ? 'grow' : 'wilt');
  }

  /** 骰子破碎 = 环 + 字 */
  shatter(x: number, z: number): void {
    this.rings.spawn({ x, z, color: STATUS_COLOR.danger, r0: 0.2, r1: 0.7, ttl: T_KILL, level: 2 });
    this.number(x, 1.1, z, '破碎', 'wilt');
  }

  /** 波浪增幅 = 环 + 粒 + 字 */
  amp(x: number, z: number, level: number, color: THREE.Color): void {
    this.rings.spawn({ x, z, color, r0: 0.3, r1: 1.5, ttl: T_STATE, level: 2 });
    this.particles.burst(x, 0.5, z, color, 10, 2, 0.45, -1.2, 0.9);
    this.number(x, 1.1, z, '增幅 ×' + level, 'amp');
  }

  /** 波浪溅射 = 片（落点范围）+ 环 */
  wave(x: number, z: number, radius: number, color: THREE.Color): void {
    if (radius <= 0) return;
    const r = Math.min(radius, R_AREA);
    this.plates.spawn({ x, z, color, size: r * 2, ttl: T_KILL, alpha: 0.5, level: 2 });
    this.rings.spawn({ x, z, color, r0: 0.2, r1: r, ttl: T_KILL, level: 2, alpha: 0.75 });
  }

  /** 克隆 = 弧 + 环 + 字 */
  clone(fromX: number, fromZ: number, toX: number, toZ: number, color: THREE.Color): void {
    this.arcs.beam(fromX, 0.55, fromZ, toX, 0.4, toZ, color, 0.3, 0.12);
    this.rings.spawn({ x: toX, z: toZ, color, r0: 0.3, r1: 1.0, ttl: T_SUMMON, level: 2 });
    this.number(toX, 1.1, toZ, '克隆', 'clone');
  }

  /** 弹珠的一跳 = 弧（落点再补环 + 粒） */
  pin(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color, k: number): void {
    this.arcs.pin(from, to, color, k * PIN_HOP);
  }

  /** 激光发射 = 弧 + 落点环 + 粒；沿路径的光带由 syncFields 绘制 */
  laser(from: THREE.Vector3, x: number, z: number, color: THREE.Color): void {
    this.arcs.beam(from.x, from.y, from.z, x, 0.45, z, color, 0.2, 0.14);
    this.particles.burst(x, 0.45, z, color, 8, 2.4, 0.3, 0, 0.4);
    this.rings.spawn({ x, z, color, r0: 0.08, r1: R_HIT, ttl: T_HIT, level: 2, alpha: 0.8 });
  }

  /** 换位 = 弧 + 双环 */
  swap(x1: number, z1: number, x2: number, z2: number, color: THREE.Color): void {
    this.arcs.beam(x1, 0.55, z1, x2, 0.55, z2, color, 0.3, 0.12);
    this.rings.spawn({ x: x1, z: z1, color, r0: 0.9, r1: 0.3, ttl: T_STATE, level: 2 });
    this.rings.spawn({ x: x2, z: z2, color, r0: 0.9, r1: 0.3, ttl: T_STATE, level: 2 });
  }

  /** 传送 = 双环 + 粒 + 字 */
  teleport(fromX: number, fromZ: number, toX: number, toZ: number, color: THREE.Color): void {
    this.rings.spawn({ x: fromX, z: fromZ, color, r0: 1.2, r1: 0.15, ttl: T_STATE, level: 2 });
    this.rings.spawn({ x: toX, z: toZ, color, r0: 0.2, r1: 0.9, ttl: T_STATE, level: 2 });
    this.particles.burst(fromX, 0.5, fromZ, color, 10, 2.4, 0.4, 0, 0.6);
    this.number(toX, 1.1, toZ, '传送', 'teleport');
  }

  /** 放出 = 环 + 粒 + 字 */
  release(x: number, z: number, count: number, color: THREE.Color): void {
    this.rings.spawn({ x, z, color, r0: 0.3, r1: 1.3, ttl: T_SUMMON, level: 2 });
    this.particles.burst(x, 0.5, z, color, 12, 2.6, 0.5, 0, 0.7);
    this.number(x, 1.2, z, '放出 ×' + count, 'release');
  }

  /** 耗尽 = 环 + 粒 + 字 */
  exhaust(x: number, z: number): void {
    this.rings.spawn({ x, z, color: STATUS_COLOR.gravity, r0: 1.2, r1: 0.3, ttl: T_STATE, level: 2 });
    this.particles.burst(x, 0.5, z, STATUS_COLOR.gravity, 8, 1.6, 0.45, 3, 0.5);
    this.number(x, 1.1, z, '耗尽', 'exhaust');
  }

  /** 狂战士爆发 = 环 + 柱 + 字 */
  berserk(x: number, z: number): void {
    this.rings.spawn({ x, z, color: STATUS_COLOR.burn, r0: 0.3, r1: 1.5, ttl: T_STATE, level: 2 });
    this.pillars.spawn({ x, z, color: STATUS_COLOR.burn, ttl: 0.5, height: 2.4 });
    this.number(x, 1.2, z, '爆发', 'berserk');
  }

  /** 屏障挡下首领技能 = 柱 + 环 + 字 */
  barrier(x: number, z: number): void {
    this.pillars.spawn({ x, z, color: STATUS_COLOR.shield, ttl: 0.7, height: 3 });
    this.rings.spawn({ x, z, color: STATUS_COLOR.shield, r0: 0.4, r1: 1.5, ttl: T_STATE, level: 2 });
    this.number(x, 1.4, z, '挡下', 'barrier');
  }

  /** 赏金标记 = 环 + 粒 */
  bountyMark(x: number, z: number): void {
    this.rings.spawn({ x, z, color: GOLD, r0: 1.1, r1: 0.25, ttl: T_STATE, level: 2 });
    this.particles.burst(x, 0.5, z, GOLD, 8, 1.8, 0.45, 3, 0.6);
  }

  /** 赏金兑现 = 粒 + 环 + 字 */
  bountyCollect(x: number, z: number, value: number): void {
    this.particles.burst(x, 0.6, z, GOLD, 14, 3, 0.5, 5, 0.9);
    this.rings.spawn({ x, z, color: GOLD, r0: 0.25, r1: 0.9, ttl: T_KILL, level: 2 });
    this.number(x, 1.2, z, '赏金 +' + value, 'bounty');
  }

  /** 烈焰熄灭 = 粒 + 环 + 字 */
  extinguish(x: number, z: number): void {
    this.particles.burst(x, 0.6, z, STATUS_COLOR.stone, 10, 1.4, 0.6, -1.2, 0.9);
    this.rings.spawn({ x, z, color: STATUS_COLOR.stone, r0: 1.2, r1: 0.3, ttl: T_STATE, level: 1, alpha: 0.8 });
    this.number(x, 1.15, z, '熄灭', 'extinguish');
  }

  /** 烈焰重燃 = 弧 + 环 + 字 */
  rekindle(fromX: number, fromZ: number, toX: number, toZ: number): void {
    const c = diceColor('fire');
    this.arcs.beam(fromX, 0.6, fromZ, toX, 0.5, toZ, c, 0.3, 0.1);
    this.rings.spawn({ x: toX, z: toZ, color: c, r0: 0.3, r1: 1.1, ttl: T_STATE, level: 2 });
    this.number(toX, 1.2, toZ, '重燃', 'rekindle');
  }

  /** 治疗 = 环 + 粒 + 字 */
  healField(x: number, z: number, pct: number, count: number): void {
    this.rings.spawn({ x, z, color: STATUS_COLOR.heal, r0: 0.5, r1: 1.5, ttl: T_STATE, level: 2, alpha: 0.8 });
    this.particles.burst(x, 0.5, z, STATUS_COLOR.heal, 16, 2.6, 0.6, -1.4, 0.8);
    const p = Math.round(pct * 1000) / 10;
    this.number(x, 1.3, z, count > 0 ? '治疗 ' + p + '%' : '治疗（场上没有怪物）', 'heal');
  }

  /** 滚石滚出 = 环 + 粒 + 字 */
  boulderStart(x: number, z: number): void {
    const c = diceColor('rock');
    this.rings.spawn({ x, z, color: c, r0: 0.3, r1: 1.1, ttl: T_STATE, level: 2, alpha: 0.8 });
    this.particles.burst(x, 0.4, z, c, 10, 2.2, 0.5, 5, 0.5);
    this.number(x, 1.15, z, '滚石', 'boulder');
  }

  /** 噤声 = 环 + 字 */
  silence(x: number, z: number): void {
    this.rings.spawn({ x, z, color: STATUS_COLOR.silence, r0: 1.2, r1: 0.3, ttl: T_STATE, level: 2 });
    this.number(x, 1.1, z, '噤声', 'silence');
  }

  /** 王室改造 = 环 + 粒 + 字 */
  royal(x: number, z: number): void {
    this.rings.spawn({ x, z, color: GOLD, r0: 0.3, r1: 1.1, ttl: T_STATE, level: 2 });
    this.particles.burst(x, 0.6, z, GOLD, 12, 2.6, 0.5, 0, 0.9);
    this.number(x, 1.15, z, '改造', 'royal');
  }

  /** 连击 = 环 + 粒 + 字 */
  combo(x: number, z: number, count: number, delta: number): void {
    const up = delta > 0;
    const color = up ? STATUS_COLOR.burn : STATUS_COLOR.silence;
    this.rings.spawn({ x, z, color, r0: 0.3, r1: 1.4, ttl: T_STATE, level: 2, alpha: 0.8 });
    this.particles.burst(x, 0.5, z, color, 10, 2.2, 0.5, 2, 0.8);
    this.number(x, 1.3, z, '连击 ×' + count, up ? 'combo' : 'comboDown');
  }

  /** 核爆 = 环（范围）+ 粒 + 字 */
  nuke(x: number, z: number, radius: number, mini: boolean, kills: number): void {
    const r = Math.min(Math.max(0.8, radius), R_AREA);
    this.rings.spawn({ x, z, color: STATUS_COLOR.burn, r0: 0.4, r1: r, ttl: 0.75, level: 3 });
    this.particles.burst(x, 0.4, z, STATUS_COLOR.burn, mini ? 24 : 40, mini ? 3.8 : 5.6, 0.8, 3, 1);
    const label = mini ? '小型核爆' : '核爆';
    this.number(x, 1.6, z, kills > 0 ? label + ' ×' + kills : label, 'nuke');
  }

  /** 泡泡罩住骰子 = 环 + 粒 + 字 */
  bubblePop(x: number, z: number): void {
    const c = diceColor('bubble');
    this.rings.spawn({ x, y: 0.55, z, color: c, r0: 0.2, r1: 0.8, ttl: T_STATE, level: 2 });
    this.particles.burst(x, 0.75, z, c, 8, 1.6, 0.45, -0.5, 0.6);
    this.number(x, 1.2, z, '泡泡', 'bubble');
  }

  /** 泡泡抵消负面技能 = 环 + 字 */
  bubbleBlock(x: number, z: number): void {
    this.rings.spawn({ x, z, color: diceColor('bubble'), r0: 1.1, r1: 0.25, ttl: T_STATE, level: 2 });
    this.number(x, 1.3, z, '挡下', 'block');
  }

  /** 地雷 / 工厂爆炸 = 环（范围）+ 粒 + 字 */
  mineBlast(x: number, z: number, factory: boolean, count: number): void {
    if (factory) {
      this.rings.spawn({ x, z, color: STATUS_COLOR.burn, r0: 0.4, r1: Math.min(FACTORY_RADIUS, R_AREA), ttl: 0.55, level: 2 });
      this.particles.burst(x, 0.4, z, STATUS_COLOR.burn, 26, 4, 0.6, 5, 0.8);
      this.number(x, 1.25, z, count > 0 ? '工厂爆炸 ×' + count : '工厂爆炸', 'mine');
      return;
    }
    this.rings.spawn({ x, z, color: GOLD, r0: 0.2, r1: 0.9, ttl: T_KILL, level: 2 });
    this.particles.burst(x, 0.25, z, GOLD, 12, 2.6, 0.4, 4, 0.6);
    this.number(x, 1.05, z, '地雷', 'mine');
  }

  /** 台风变身 = 柱 + 环 + 字 */
  typhoonShift(x: number, z: number, phase: number): void {
    if (phase <= 0) {
      this.rings.spawn({ x, z, color: MUTED, r0: 1.1, r1: 0.25, ttl: T_STATE, level: 1, alpha: 0.7 });
      this.number(x, 1.15, z, '平息', 'typhoon');
      return;
    }
    const strong = phase >= 2;
    const c = diceColor('typhoon');
    this.pillars.spawn({ x, z, color: c, ttl: 0.5, height: strong ? 2.8 : 2 });
    this.rings.spawn({ x, z, color: c, r0: 0.25, r1: strong ? 1.8 : 1.35, ttl: T_STATE, level: 2 });
    this.number(x, 1.25, z, strong ? '二阶段' : '一阶段', 'typhoon');
  }

  /** 护盾立起 = 柱 + 环 + 字 */
  shieldUp(x: number, z: number, dur: number): void {
    const c = diceColor('shield');
    this.pillars.spawn({ x, z, color: c, ttl: 0.35, height: 1.4 });
    this.rings.spawn({ x, z, color: c, r0: 0.2, r1: 0.9, ttl: T_STATE, level: 2 });
    this.number(x, 1.1, z, '护盾 ' + dur.toFixed(1) + ' 秒', 'shield');
  }

  /** 电击护盾 = 环 + 粒 + 字 */
  shieldShock(x: number, z: number, count: number): void {
    const c = diceColor('atomic');
    this.rings.spawn({ x, z, color: c, r0: 0.25, r1: 1.4, ttl: T_STATE, level: 2 });
    this.particles.burst(x, 0.45, z, c, 10, 2.6, 0.35, 0, 0.5);
    this.number(x, 1.15, z, '电击 ×' + count, 'shock');
  }

  /** 原子命中 = 粒 + 小环 */
  atomHit(x: number, y: number, z: number): void {
    const c = diceColor('atomic');
    this.particles.burst(x, y, z, c, 6, 1.8, 0.2, 0, 0.4);
    this.rings.spawn({ x, z, color: c, r0: 0.1, r1: R_HIT, ttl: T_HIT, level: 2, alpha: 0.8 });
  }

  /** 狂怒叠层 = 环 + 粒 + 字 */
  rage(x: number, z: number, level: number): void {
    if (level <= 0) {
      this.rings.spawn({ x, z, color: MUTED, r0: 0.7, r1: 0.2, ttl: 0.35, level: 1, alpha: 0.6 });
      return;
    }
    const c = diceColor('rage');
    this.rings.spawn({ x, y: 0.55, z, color: c, r0: 0.15, r1: 0.65, ttl: T_STATE, level: 2 });
    this.particles.burst(x, 0.7, z, c, 5, 1.6, 0.35, 0, 0.9);
    this.number(x, 1.2, z, '狂怒 ×' + level, 'rage');
  }

  /** 美杜莎石化 = 柱 + 环 + 字 */
  medusa(x: number, z: number, dur: number, count: number, merge: boolean): void {
    const c = diceColor('medusa');
    this.pillars.spawn({ x, z, color: c, ttl: 0.6, height: 2.4 });
    this.rings.spawn({ x, z, color: c, r0: 0.4, r1: 1.5, ttl: T_STATE, level: 2 });
    this.number(x, 1.45, z, count > 0 ? '石化 ×' + count + ' · ' + dur.toFixed(1) + ' 秒' : '石化', 'medusa');
  }

  /** 海啸出发 = 柱 + 环 + 字 */
  tsunamiStart(x: number, z: number): void {
    const c = diceColor('tsunami');
    this.pillars.spawn({ x, z, color: c, ttl: 0.45, height: 2.2 });
    this.rings.spawn({ x, z, color: c, r0: 0.3, r1: 1.4, ttl: T_STATE, level: 2 });
    this.number(x, 1.3, z, '海啸', 'tsunami');
  }

  /** 海啸撞上怪物 = 粒 + 小环 */
  tsunamiHit(x: number, y: number, z: number): void {
    const c = diceColor('tsunami');
    this.particles.burst(x, y, z, c, 10, 2.6, 0.35, 4, 0.7);
    this.rings.spawn({ x, z, color: c, r0: 0.08, r1: R_HIT, ttl: T_HIT, level: 2, alpha: 0.8 });
  }

  /** 陨石落点 = 粒 + 环 + 片（落点标记） */
  meteorImpact(x: number, z: number, mine: boolean): void {
    this.particles.burst(x, 0.3, z, STATUS_COLOR.burn, 30, 4.4, 0.7, 6, 0.8);
    this.rings.spawn({ x, z, color: STATUS_COLOR.burn, r0: 0.3, r1: 1.5, ttl: 0.5, level: 3 });
    this.plates.spawn({ x, z, color: STATUS_COLOR.burn, size: 2.4, ttl: 0.5, alpha: 0.6, level: 3 });
    if (mine) this.shake(0.14);
  }

  /** 在世界坐标处飘一个数字 */
  number(x: number, y: number, z: number, text: string, cls: string): void {
    this.tmpV.set(x, y, z);
    this.stage.project(this.tmpV, this.screen);
    if (this.screen.visible) this.floaters.spawn(this.screen.x, this.screen.y, text, cls);
  }

  // ———————————————————————— 每帧 ————————————————————————

  /** 把 Battle 里的陷阱、毒雾、云、流沙、陨石同步到场景 */
  syncFields(b: Battle, dt: number, time: number): void {
    this.frame += 1;
    const frame = this.frame;

    // 荆棘陷阱：路径上的小尖刺
    for (const t of b.traps) {
      let it = this.traps.get(t.id);
      if (!it) {
        const mat = new THREE.MeshBasicMaterial({ color: STATUS_COLOR.poison });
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

    // 毒雾：路径上的一片半圆雾
    for (const x of b.toxins) {
      let it = this.toxins.get(x.id);
      if (!it) {
        const mat = new THREE.MeshBasicMaterial({
          color: STATUS_COLOR.poison,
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

    // 云：路径上的一团片
    for (const c of b.clouds) {
      let it = this.clouds.get(c.id);
      if (!it) {
        const puffs: HeldPlate[] = [];
        for (let i = 0; i < 3; i++) {
          pathWorld(c.side, c.dist + (i - 1) * (CLOUD_RADIUS / 2), this.tmpXZ);
          puffs.push(
            this.plates.hold('cloud:' + c.id + ':' + i, {
              x: this.tmpXZ.x,
              z: this.tmpXZ.z,
              y: 1.15 + ((i * 37) % 5) * 0.06,
              color: STATUS_COLOR.cloud,
              size: 1.5,
              shape: 'glow',
            }),
          );
        }
        it = { puffs, seen: frame, age: 0 };
        this.clouds.set(c.id, it);
      }
      it.seen = frame;
      it.age += dt;
      const fade = Math.min(1, it.age / 0.4) * Math.min(1, c.t / 1.5);
      const bob = Math.sin(time * 0.9 + c.id) * 0.05;
      for (let i = 0; i < it.puffs.length; i++) {
        const puff = it.puffs[i];
        puff.setOpacity(0.45 * fade);
        puff.mesh.position.y = 1.15 + ((i * 37) % 5) * 0.06 + bob;
      }
    }
    for (const [id, it] of this.clouds) {
      if (it.seen === frame) continue;
      for (let i = 0; i < it.puffs.length; i++) this.plates.release('cloud:' + id + ':' + i);
      this.clouds.delete(id);
    }

    // 激光：光带从发射点向后延伸到光带头部，光束结束后淡出
    const laserColor = diceColor('laser');
    for (const l of b.lasers) {
      const it = this.arcs.ribbon(l.id) ?? this.arcs.ribbonAcquire(l.id, l.side, l.from, frame, laserColor);
      if (!it) continue;
      it.seen = frame;
      this.arcs.ribbonShape(it, Math.max(0, l.from * (1 - Math.min(1, l.t / l.dur))), time);
    }
    this.arcs.ribbonSweep(frame, dt, (x, z, color) => this.particles.emit(x, 0.46, z, 0, 0.6, 0, color, 0.18, 0));

    // 陨石：从天上砸向骰子，落地时炸开
    for (const m of b.meteors) {
      const key = m.side + ':' + m.slot + ':' + m.dieId;
      let it = this.meteors.get(key);
      if (!it) {
        const obj = new THREE.Mesh(
          this.rockGeo,
          new THREE.MeshStandardMaterial({
            color: 0x5a4a44,
            emissive: STATUS_COLOR.danger,
            emissiveIntensity: GLOW_LEVEL.L3,
            roughness: 0.9,
            flatShading: true,
          }),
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
      this.particles.emit(it.obj.position.x, it.obj.position.y + 0.15, it.obj.position.z, 0, 1.2, 0, STATUS_COLOR.burn, 0.3, 0);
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
        const obj = this.assets.instance('boulder', true);
        obj.rotation.order = 'YXZ';
        this.applyBoulderMaterial(obj);
        this.root.add(obj);
        it = { obj, seen: frame };
        this.boulders.set(key, it);
      }
      it.seen = frame;
      pathWorld(r.side, r.dist, this.tmpXZ);
      it.obj.position.set(this.tmpXZ.x, BOULDER_RADIUS, this.tmpXZ.z);
      it.obj.rotation.set(-(PATH_LENGTH - r.dist) / BOULDER_RADIUS, this.tmpXZ.angle, 0);
      this.particles.emit(this.tmpXZ.x, 0.12, this.tmpXZ.z, 0, 0.9, 0, diceColor('rock'), 0.28, 2);
    }
    for (const [key, it] of this.boulders) {
      if (it.seen === frame) continue;
      it.obj.removeFromParent();
      this.boulders.delete(key);
    }

    // 流沙：贴地的沙色圆盘（片），随剩余时间淡出，偶尔扬起沙粒
    for (const s of b.sands) {
      let it = this.sands.get(s.id);
      if (!it) {
        pathWorld(s.side, s.dist, this.tmpXZ);
        const plate = this.plates.hold('sand:' + s.id, {
          x: this.tmpXZ.x,
          z: this.tmpXZ.z,
          y: 0.015,
          color: diceColor('sand'),
          size: SAND_RADIUS * 1.84,
          shape: 'disc',
          additive: false,
        });
        it = { plate, seen: frame, age: 0 };
        this.sands.set(s.id, it);
      }
      it.seen = frame;
      it.age += dt;
      const fade = Math.min(1, it.age / 0.25) * Math.min(1, s.t / 0.6);
      // 多枚沙沼骰同时铺沙时场上会有上百块流沙：按数量降低单块透明度与扬沙频率，避免整块场地被盖住
      const crowd = Math.min(1, 24 / Math.max(1, this.sands.size));
      it.plate.setOpacity((0.26 * (0.4 + 0.6 * crowd) + Math.sin(time * 3 + s.id) * 0.04) * fade);
      const stride = crowd < 0.5 ? 27 : 9;
      if (frame % stride === s.id % stride) {
        const a = Math.random() * TAU;
        const rr = Math.sqrt(Math.random()) * SAND_RADIUS * 0.8;
        this.particles.emit(
          it.plate.mesh.position.x + Math.cos(a) * rr,
          0.06,
          it.plate.mesh.position.z + Math.sin(a) * rr,
          0,
          0.55,
          0,
          diceColor('sand'),
          0.55,
          -0.5,
        );
      }
    }
    for (const [id, it] of this.sands) {
      if (it.seen === frame) continue;
      this.plates.release('sand:' + id);
      this.sands.delete(id);
    }

    // 沙云：对手路径上的一团沙色片，云下的怪物受到的伤害减少
    for (const c of b.sandClouds) {
      let it = this.sandClouds.get(c.id);
      if (!it) {
        const puffs: HeldPlate[] = [];
        const n = 3 + Math.round(c.radius);
        for (let i = 0; i < n; i++) {
          const off = (i - (n - 1) / 2) * ((c.radius * 2) / n);
          pathWorld(c.side, c.dist + off, this.tmpXZ);
          puffs.push(
            this.plates.hold('sandcloud:' + c.id + ':' + i, {
              x: this.tmpXZ.x,
              z: this.tmpXZ.z,
              y: 1.1 + ((i * 37) % 5) * 0.06,
              color: diceColor('sand'),
              size: 1.5,
              shape: 'glow',
            }),
          );
        }
        it = { puffs, seen: frame, age: 0 };
        this.sandClouds.set(c.id, it);
      }
      it.seen = frame;
      it.age += dt;
      const fade = Math.min(1, it.age / 0.4) * Math.min(1, c.t / 1.5);
      const bob = Math.sin(time * 0.9 + c.id) * 0.05;
      for (let i = 0; i < it.puffs.length; i++) {
        const puff = it.puffs[i];
        puff.setOpacity(0.45 * fade);
        puff.mesh.position.y = 1.1 + ((i * 37) % 5) * 0.06 + bob;
      }
    }
    for (const [id, it] of this.sandClouds) {
      if (it.seen === frame) continue;
      for (let i = 0; i < it.puffs.length; i++) this.plates.release('sandcloud:' + id + ':' + i);
      this.sandClouds.delete(id);
    }

    // 地雷：路径上的小圆盘，快到期时闪得更快
    for (const m of b.mines) {
      let it = this.mines.get(m.id);
      if (!it) {
        const mat = new THREE.MeshStandardMaterial({
          color: 0x4a443c,
          emissive: STATUS_COLOR.danger,
          emissiveIntensity: GLOW_LEVEL.L0,
          roughness: 0.6,
          flatShading: true,
        });
        const obj = new THREE.Mesh(this.mineGeo, mat);
        obj.castShadow = true;
        pathWorld(m.side, m.dist, this.tmpXZ);
        obj.position.set(this.tmpXZ.x, 0.02, this.tmpXZ.z);
        this.root.add(obj);
        // 持续发光（L0 / L1）的部件叠一层假泛光
        const bloom = fakeBloom(obj, 0.5, STATUS_COLOR.danger);
        it = { obj, mat, bloom, seen: frame, age: 0 };
        this.mines.set(m.id, it);
      }
      it.seen = frame;
      it.age += dt;
      it.obj.scale.setScalar(Math.max(0.01, Math.min(1, it.age / 0.12)));
      const fast = m.t < 2;
      it.mat.emissiveIntensity = Math.sin(time * (fast ? 22 : 7) + m.id) > 0 ? GLOW_LEVEL.L3 : GLOW_LEVEL.L0;
      if (it.bloom) (it.bloom.material as THREE.SpriteMaterial).opacity = 0.32 * (0.5 + 0.5 * (it.mat.emissiveIntensity / GLOW_LEVEL.L3));
    }
    this.sweep(this.mines, frame);

    // 地雷工厂：路径上的小厂房，颜色随地雷骰点数变化（1–2 白 / 3–4 金 / 5–7 红）
    for (const f of b.factories) {
      let it = this.factories.get(f.id);
      if (!it) {
        const mat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: 0xffffff,
          emissiveIntensity: GLOW_LEVEL.L0,
          roughness: 0.6,
          flatShading: true,
        });
        const obj = new THREE.Mesh(this.factoryGeo, mat);
        obj.castShadow = true;
        this.root.add(obj);
        const bloom = fakeBloom(obj, 0.55, TEXT);
        it = { obj, mat, bloom, seen: frame, age: 0 };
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
      const c = pips >= 5 ? STATUS_COLOR.danger : pips >= 3 ? GOLD : TEXT;
      it.mat.color.copy(c);
      it.mat.emissive.copy(c);
      if (it.bloom) (it.bloom.material as THREE.SpriteMaterial).color.copy(c);
      if (b.sides[f.side].mineMove && frame % 4 === 0) {
        this.particles.emit(this.tmpXZ.x, 0.1, this.tmpXZ.z, 0, 0.5, 0, diceColor('landmine'), 0.25, 0);
      }
    }
    this.sweep(this.factories, frame);

    // 护盾：横在路径上的半透明光幕；电击护盾特性下换成原子色并带电闪烁
    for (const sh of b.shields) {
      let it = this.shields.get(sh.id);
      if (!it) {
        const group = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({
          color: diceColor('shield'),
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        });
        const wall = new THREE.Mesh(this.wallGeo, mat);
        group.add(wall);
        // 持续发光（L1）的光幕叠一层假泛光
        const bloom = fakeBloom(group, 1.1, diceColor('shield'));
        pathWorld(sh.side, sh.dist, this.tmpXZ);
        group.position.set(this.tmpXZ.x, 0, this.tmpXZ.z);
        group.rotation.y = this.tmpXZ.angle;
        group.renderOrder = 4;
        this.root.add(group);
        it = { group, wall, mat, bloom, seen: frame, age: 0 };
        this.shields.set(sh.id, it);
      }
      it.seen = frame;
      it.age += dt;
      const electric = b.traitOn(sh.side, 'shield');
      const fade = Math.min(1, it.age / 0.18) * Math.min(1, sh.t / 0.4);
      const flicker = electric ? 0.2 * Math.abs(Math.sin(time * 18 + sh.id)) : 0.05 * Math.sin(time * 3 + sh.id);
      const c = electric ? diceColor('atomic') : diceColor('shield');
      it.mat.color.copy(c);
      it.mat.opacity = (0.42 + flicker) * fade;
      it.wall.scale.set(1, Math.max(0.01, fade), 1);
      if (it.bloom) {
        const bm = it.bloom.material as THREE.SpriteMaterial;
        bm.color.copy(c);
        bm.opacity = 0.32 * fade;
      }
      if (electric && frame % 3 === sh.id % 3) {
        this.particles.emit(
          it.group.position.x + (Math.random() - 0.5) * 0.8,
          0.15 + Math.random() * 0.55,
          it.group.position.z + (Math.random() - 0.5) * 0.3,
          0,
          0.5,
          0,
          diceColor('atomic'),
          0.25,
          0,
        );
      }
    }
    this.sweepShields(frame);

    // 海啸：沿路径从终点卷向入口的浪头，碰撞次数越少越小
    for (const w of b.tsunamis) {
      let it = this.waves.get(w.id);
      if (!it) {
        const c = diceColor('tsunami');
        const mat = new THREE.MeshStandardMaterial({
          color: c,
          emissive: c,
          emissiveIntensity: GLOW_LEVEL.L1,
          roughness: 0.35,
          transparent: true,
          opacity: 0.86,
          flatShading: true,
          depthWrite: false,
        });
        const obj = new THREE.Mesh(this.waveGeo, mat);
        obj.renderOrder = 4;
        this.root.add(obj);
        it = { obj, mat, bloom: null, seen: frame, age: 0 };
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
        this.particles.emit(
          this.tmpXZ.x + (Math.random() - 0.5) * 0.7,
          0.2 + Math.random() * 0.4,
          this.tmpXZ.z + (Math.random() - 0.5) * 0.7,
          0,
          1.4,
          0,
          diceColor('tsunami'),
          0.4,
          2.5,
        );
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
          m.position.set(
            this.tmpXZ.x + Math.cos(a) * radius,
            0.36 + Math.sin(time * 6 + k) * 0.03,
            this.tmpXZ.z + zs * Math.sin(a) * radius,
          );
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

    // 狂怒：层数越高，骰子上冒出的光越密
    for (const side of SIDES) {
      const board = b.sides[side].board;
      for (let slot = 0; slot < board.length; slot++) {
        const d = board[slot];
        if (!d || d.type !== 'rage' || d.rage <= 0) continue;
        const stride = Math.max(2, 9 - Math.floor(d.rage / 4));
        if (frame % stride !== d.id % stride) continue;
        slotWorld(side, slot, this.tmpXZ);
        this.particles.emit(
          this.tmpXZ.x + (Math.random() - 0.5) * 0.5,
          0.5,
          this.tmpXZ.z + (Math.random() - 0.5) * 0.5,
          0,
          1.3,
          0,
          diceColor('rage'),
          0.45,
          -0.4,
        );
      }
    }
  }

  /** 滚石模型按节点名给材质：crack 用 DICE.rock.color 与 L1 强度；取不到节点时保持原样 */
  private applyBoulderMaterial(obj: THREE.Object3D): void {
    const crack = obj.getObjectByName('crack');
    if (!crack) return;
    const mesh = crack as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (!std.isMeshStandardMaterial) continue;
      std.emissive.set(DICE.rock.color);
      std.emissiveIntensity = GLOW_LEVEL.L1;
    }
  }

  /** 护盾光幕是 group + wall，结构与其它常驻物不同，单独回收 */
  private sweepShields(frame: number): void {
    for (const [id, it] of this.shields) {
      if (it.seen === frame) continue;
      it.group.removeFromParent();
      it.mat.dispose();
      if (it.bloom) (it.bloom.material as THREE.Material).dispose();
      this.shields.delete(id);
    }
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
    this.plates.update(dt);
    this.floaters.tick();
    this.arcs.update(dt, {
      resolve,
      onShotArrive: (x, y, z, color) => {
        this.rings.spawn({ x, z, color, r0: 0.08, r1: R_HIT, ttl: T_HIT, level: 2, alpha: 0.85 });
        this.particles.burst(x, y, z, color, 3, 1.4, 0.2, 0, 0.3);
      },
      onPinArrive: (x, y, z, color) => {
        this.rings.spawn({ x, z, color, r0: 0.08, r1: R_HIT, ttl: T_HIT, level: 2, alpha: 0.85 });
        this.particles.burst(x, y, z, color, 5, 2, 0.22, 0, 0.4);
      },
      trail: (x, y, z, color) => this.particles.emit(x, y, z, 0, 0, 0, color, 0.16, 0),
      trailPlain: (x, y, z, color) => this.particles.emit(x, y, z, 0, 0, 0, color, 0.3, 0),
    });
  }

  /** 清空所有特效与场地效果（切换对局时调用） */
  clear(): void {
    this.particles.clear();
    this.rings.clear();
    this.pillars.clear();
    this.arcs.clear();
    this.plates.clear();
    this.floaters.clear();
    for (const map of [this.traps, this.toxins]) {
      for (const it of map.values()) {
        it.obj.removeFromParent();
        if (it.mat) it.mat.dispose();
      }
      map.clear();
    }
    for (const [id, it] of this.clouds) {
      for (let i = 0; i < it.puffs.length; i++) this.plates.release('cloud:' + id + ':' + i);
    }
    this.clouds.clear();
    for (const [id] of this.sands) this.plates.release('sand:' + id);
    this.sands.clear();
    for (const [id, it] of this.sandClouds) {
      for (let i = 0; i < it.puffs.length; i++) this.plates.release('sandcloud:' + id + ':' + i);
    }
    this.sandClouds.clear();
    for (const it of this.meteors.values()) {
      it.obj.removeFromParent();
      (it.obj.material as THREE.Material).dispose();
    }
    this.meteors.clear();
    for (const it of this.boulders.values()) it.obj.removeFromParent();
    this.boulders.clear();
    for (const map of [this.mines, this.factories, this.waves]) {
      for (const it of map.values()) {
        it.obj.removeFromParent();
        it.mat.dispose();
      }
      map.clear();
    }
    for (const it of this.shields.values()) {
      it.group.removeFromParent();
      it.mat.dispose();
      if (it.bloom) (it.bloom.material as THREE.Material).dispose();
    }
    this.shields.clear();
    for (const it of this.atoms.values()) it.group.removeFromParent();
    this.atoms.clear();
  }
}
