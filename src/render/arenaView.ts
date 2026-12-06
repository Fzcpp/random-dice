// 单侧场地。棋盘模型按 ART.md 3.4 的节点名换材质：盘面 / 格位 / 路径 / 侧色灯带 / 门 / 四角灯柱；
// 视图另外负责格位四角括号、路径流向箭头、门内幕面扫描线，以及只建一份的世界层（地面、外圈、中线带）。
import * as THREE from 'three';
import { PATH_LENGTH } from '../core/balance';
import { BASE_HEX, GLOW_LEVEL, SIDE_HEX } from '../core/palette';
import { DEADLY_ZONE_FROM, DEADLY_ZONE_TO } from '../core/traitData';
import type { Side } from '../core/types';
import { PATH_CORNERS, pathPoint } from '../game/path';
import { Assets, nodeMeshes } from './assets';
import { SIDE_Z } from './layout';

export type MarkState = 'none' | 'selected' | 'valid' | 'invalid' | 'hover' | 'rekindle';

/** 格位标记的 5 色沿用旧值（ART.md 3.4），其余颜色全部取自色板 */
const MARK_COLOR: Record<MarkState, number> = {
  none: 0x000000,
  selected: 0xffffff,
  valid: 0x4dff9a,
  invalid: 0xff5d6c,
  hover: 0xfff2a8,
  rekindle: 0xff9d2e,
};

const MARK_OPACITY: Record<MarkState, number> = {
  none: 0,
  selected: 0.85,
  valid: 0.7,
  invalid: 0.7,
  hover: 1,
  rekindle: 0.75,
};

const TAU = Math.PI * 2;
/** 路径箭头的最高亮度：ART.md 3.4 的 20% */
const ARROW_BRIGHTNESS = 0.2;
/** 世界层节点的 Z 向跨度超过这个值，就认为它是在世界坐标里建好的 */
const WORLD_SPAN = 11.5;
/** 外圈装饰灯：轮廓光的紫色 */
const RIM_HEX = '#8f7bff';

const hex = (c: string): number => parseInt(c.slice(1), 16);

/** 格位四角括号：每角两条细臂，不盖住格位 */
function bracketGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const h = 0.36;
  const arm = 0.2;
  const th = 0.05;
  const quad = (x0: number, z0: number, x1: number, z1: number): void => {
    const base = pos.length / 3;
    pos.push(x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1);
    idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cx = sx * h;
      const cz = sz * h;
      const x0 = Math.min(cx, cx - sx * arm);
      const x1 = Math.max(cx, cx - sx * arm);
      const z0 = Math.min(cz, cz - sz * th);
      const z1 = Math.max(cz, cz - sz * th);
      quad(x0, z0, x1, z1);
      const u0 = Math.min(cx, cx - sx * th);
      const u1 = Math.max(cx, cx - sx * th);
      const v0 = Math.min(cz, cz - sz * arm);
      const v1 = Math.max(cz, cz - sz * arm);
      quad(u0, v0, u1, v1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  return geo;
}

/** 路径流向箭头：每格一个朝向前进方向的 V 形；亮度写进顶点色，由 update 逐帧刷新 */
function arrowGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const local: [number, number][] = [
    [0, 0.09],
    [-0.19, -0.07],
    [-0.19, -0.13],
    [0, 0.03],
    [0, 0.09],
    [0.19, -0.07],
    [0.19, -0.13],
    [0, 0.03],
  ];
  for (let i = 0; i < PATH_LENGTH; i++) {
    const p = pathPoint(i + 0.5);
    const fx = Math.sin(p.angle);
    const fz = Math.cos(p.angle);
    const ax = Math.cos(p.angle);
    const az = -Math.sin(p.angle);
    const base = pos.length / 3;
    for (const [u, v] of local) {
      pos.push(p.x + ax * u + fx * v, 0, p.z + az * u + fz * v);
      col.push(0, 0, 0);
    }
    for (let q = 0; q < 8; q += 4) idx.push(base + q, base + q + 1, base + q + 2, base + q, base + q + 2, base + q + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  return geo;
}

import { STATUS_HEX } from '../core/palette';
import { FLOOR_TOP, buildDust, buildGrid, buildMidline, glowTexture, rectGlowTexture, scanTexture, zoneRibbon } from './arenaDecor';

// 柔光贴图与场地装饰几何体在 arenaDecor.ts 里；glowTexture 从那里再导出，供骰子 / 怪物 / 特效复用
export { glowTexture };

// ———————————————————————— 场地视图 ————————————————————————

export class ArenaView {
  readonly group = new THREE.Group();
  readonly side: Side;

  private readonly marks: THREE.Mesh[] = [];
  private readonly markMats: THREE.MeshBasicMaterial[] = [];
  private readonly markState: MarkState[] = [];
  private readonly arrows: THREE.Mesh;
  private readonly arrowColors: THREE.BufferAttribute;
  private readonly arrowColor: THREE.Color;
  private readonly curtainMat: THREE.MeshBasicMaterial;
  private readonly curtainBase: THREE.Color;
  private readonly gateMats: THREE.MeshStandardMaterial[] = [];
  private readonly tubeMats: THREE.MeshStandardMaterial[] = [];
  private readonly gateGlow: THREE.Mesh;
  private readonly gateMat: THREE.MeshBasicMaterial;
  private readonly gateColor: THREE.Color;
  private readonly flashColor: THREE.Color;
  private gatePulse = 0;
  private readonly zone: THREE.Mesh;
  private readonly zoneMat: THREE.MeshBasicMaterial;
  private zoneChance = 0;
  private readonly rangeRing: THREE.Mesh;
  private readonly rangeMat: THREE.MeshBasicMaterial;
  private rangeSlot = -1;
  /** 世界层的漂浮光尘（只有我方一侧建） */
  private dust: THREE.Points | null = null;

  constructor(side: Side, assets: Assets) {
    this.side = side;
    const model = assets.instance('arena', true);
    const sideHex = SIDE_HEX[side];
    this.gateColor = new THREE.Color(sideHex);
    this.flashColor = this.gateColor.clone();
    this.arrowColor = new THREE.Color(sideHex);
    this.curtainBase = new THREE.Color(sideHex).multiplyScalar(0.55);
    this.curtainMat = new THREE.MeshBasicMaterial({
      map: scanTexture(),
      color: this.curtainBase.clone(),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.dressWorld(model, side);
    this.dressBoard(model, sideHex);
    this.group.add(model);
    this.group.position.z = side === 0 ? SIDE_Z : -SIDE_Z;
    if (side === 1) this.group.scale.z = -1;

    // 路径流向箭头：一张合并网格，亮度走顶点色
    const arrowGeo = arrowGeometry();
    this.arrowColors = arrowGeo.getAttribute('color') as THREE.BufferAttribute;
    this.arrows = new THREE.Mesh(
      arrowGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
    );
    this.arrows.position.y = 0.034;
    this.arrows.renderOrder = 1;
    this.group.add(this.arrows);

    // 出生门光斑：贴在路径上，随出怪与漏怪脉动
    this.gateMat = new THREE.MeshBasicMaterial({ map: glowTexture(), color: this.gateColor, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending });
    this.gateGlow = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.9).rotateX(-Math.PI / 2), this.gateMat);
    this.gateGlow.position.set(-1.5, 0.045, 2.5);
    this.group.add(this.gateGlow);

    // 致命地带：贴在路径中段的危险红光带，概率越高越亮
    this.zoneMat = new THREE.MeshBasicMaterial({ color: hex(STATUS_HEX.danger), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    this.zone = new THREE.Mesh(zoneRibbon(PATH_LENGTH * DEADLY_ZONE_FROM, PATH_LENGTH * DEADLY_ZONE_TO, 0.78), this.zoneMat);
    this.zone.position.y = 0.02;
    this.zone.visible = false;
    this.group.add(this.zone);

    // 剑刃的近战范围圈：悬停或选中剑刃时显示
    this.rangeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.rangeRing = new THREE.Mesh(new THREE.RingGeometry(0.955, 1, 72).rotateX(-Math.PI / 2), this.rangeMat);
    this.rangeRing.position.y = 0.05;
    this.rangeRing.visible = false;
    this.rangeRing.renderOrder = 3;
    this.group.add(this.rangeRing);

    // 棋盘底部光晕：贴在台阶面上的一圈侧色柔光，只在轨道外沿之外露出来
    const halo = new THREE.Mesh(
      new THREE.PlaneGeometry(10.6, 8.2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: rectGlowTexture(), color: this.gateColor, transparent: true, opacity: 0.34, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    halo.position.y = -0.012;
    halo.renderOrder = -1;
    this.group.add(halo);

    // 盘面光斑：中心一片 + 四角各一片，亮度很低，不盖点数
    const pool = (x: number, z: number, w: number, d: number, opacity: number): void => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: glowTexture(), color: this.gateColor, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      m.position.set(x, 0.064, z);
      this.group.add(m);
    };
    pool(0, 0, 5.6, 3.6, 0.1);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) pool(sx * 2.25, sz * 1.35, 1.9, 1.9, 0.13);
    }

    if (side === 0) {
      // 我方格位标记：四角括号
      const geo = bracketGeometry();
      for (let i = 0; i < 15; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
        const mark = new THREE.Mesh(geo, mat);
        mark.position.set((i % 5) - 2, 0.034, Math.floor(i / 5) - 1);
        mark.visible = false;
        mark.renderOrder = 2;
        this.group.add(mark);
        this.marks.push(mark);
        this.markMats.push(mat);
        this.markState.push('none');
      }
      // 中线带：世界坐标 z = 0，只建一份
      const mid = buildMidline();
      mid.position.z = -SIDE_Z;
      this.group.add(mid);
      // 网格地面与漂浮光尘：世界层，只建一份
      const grid = buildGrid(44, 40, 2, new THREE.Color('#6f7dff'), 0.42);
      grid.position.set(0, FLOOR_TOP + 0.006, -SIDE_Z);
      this.group.add(grid);
      this.dust = buildDust(220);
      this.dust.position.z = -SIDE_Z;
      this.group.add(this.dust);
    }
  }

  /** 世界层：地面、台阶、描边、外圈装饰、能量塔与晶簇只显示一份，中心在世界原点 */
  private dressWorld(model: THREE.Group, side: Side): void {
    const worldNodes = ['ground', 'ground_step', 'base_trim', 'env_floor', 'env_pylon', 'env_crystal_a', 'env_crystal_b'] as const;
    /** 一定在世界坐标里建好的节点（Z 向跨度不足以用 WORLD_SPAN 判断） */
    const worldBuilt = new Set<string>(['base_trim', 'env_floor', 'env_pylon', 'env_crystal_a', 'env_crystal_b']);
    const box = new THREE.Box3();
    const matte = (m: THREE.MeshStandardMaterial, color: string, roughness = 0.85): void => {
      m.color.set(color);
      m.emissive.set(0x000000);
      m.emissiveIntensity = 0;
      m.roughness = roughness;
      m.metalness = 0;
      m.flatShading = true;
    };
    const lamp = (m: THREE.MeshStandardMaterial, color: string, level: number): void => {
      m.color.set(color).multiplyScalar(0.25);
      m.emissive.set(color);
      m.emissiveIntensity = level;
      m.roughness = 0.4;
      m.metalness = 0;
    };
    const gem = (m: THREE.MeshStandardMaterial, color: string): void => {
      m.color.set(color).multiplyScalar(0.7);
      m.emissive.set(color);
      m.emissiveIntensity = GLOW_LEVEL.L0;
      m.roughness = 0.3;
      m.metalness = 0;
      m.flatShading = true;
    };
    for (const name of worldNodes) {
      const node = model.getObjectByName(name);
      if (!node) continue;
      if (side !== 0) {
        node.visible = false;
        continue;
      }
      box.setFromObject(node);
      if (worldBuilt.has(name) || box.max.z - box.min.z >= WORLD_SPAN) {
        // 新模型：节点本身就在世界坐标里，挪回世界原点
        node.position.z -= SIDE_Z;
      } else if (name === 'ground') {
        // 旧模型：只有一块棋盘大小的地面，拉伸覆盖两块棋盘
        node.scale.set(1.25, 1, 1.7);
        node.position.z = -SIDE_Z;
      } else {
        node.visible = false;
      }
      if (name === 'ground' || name === 'ground_step' || name === 'env_floor') {
        node.traverse((o) => {
          o.castShadow = false;
        });
      }
    }
    // 世界层材质：越往外越暗；描边与外圈细灯用轮廓光紫，晶簇近侧青 / 远侧品红
    const each = (name: string, fn: (m: THREE.MeshStandardMaterial) => void): void => {
      for (const mesh of nodeMeshes(model, name)) {
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (!mat || !mat.isMeshStandardMaterial) continue;
        fn(mat);
      }
    };
    each('ground', (m) => matte(m, BASE_HEX.ground));
    each('ground_step', (m) => matte(m, BASE_HEX.step));
    each('env_floor', (m) => matte(m, BASE_HEX.floor, 0.9));
    each('env_pylon', (m) => matte(m, BASE_HEX.pylon, 0.7));
    each('base_trim', (m) => lamp(m, RIM_HEX, GLOW_LEVEL.L1));
    each('env_crystal_a', (m) => gem(m, SIDE_HEX[0]));
    each('env_crystal_b', (m) => gem(m, SIDE_HEX[1]));
  }

  /** 棋盘层：盘面 / 格位 / 路径哑光，侧色灯带与灯管 L0 发光，门内幕面换成扫描线材质 */
  private dressBoard(model: THREE.Group, sideHex: string): void {
    const glow = (m: THREE.MeshStandardMaterial): void => {
      m.color.set(sideHex);
      m.emissive.set(sideHex);
      m.emissiveIntensity = GLOW_LEVEL.L0;
      m.roughness = 0.4;
      m.metalness = 0;
    };
    const matte = (m: THREE.MeshStandardMaterial, color: string): void => {
      m.color.set(color);
      m.emissive.set(0x000000);
      m.emissiveIntensity = 0;
      m.roughness = 0.85;
      m.metalness = 0;
      m.flatShading = true;
    };
    const each = (name: string, fn: (m: THREE.MeshStandardMaterial) => void, keep: THREE.MeshStandardMaterial[] | null = null): void => {
      for (const mesh of nodeMeshes(model, name)) {
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (!mat || !mat.isMeshStandardMaterial) continue;
        fn(mat);
        if (keep) keep.push(mat);
      }
    };
    each('board', (m) => matte(m, BASE_HEX.board));
    each('slot', (m) => matte(m, BASE_HEX.slot));
    each('track', (m) => matte(m, BASE_HEX.track));
    each('board_edge', glow);
    each('track_glow', glow);
    each('track_rail', (m) => matte(m, BASE_HEX.rail));
    each('board_trim', glow);
    each('lamp', (m) => matte(m, BASE_HEX.gate));
    each('lamp_glow', (m) => {
      glow(m);
      m.roughness = 0.25;
    });
    each('gate', (m) => {
      matte(m, BASE_HEX.gate);
      m.roughness = 0.5;
      m.metalness = 0.25;
    }, this.gateMats);
    each('gate_tube', glow, this.tubeMats);
    for (const mesh of nodeMeshes(model, 'curtain')) {
      mesh.material = this.curtainMat;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.renderOrder = 2;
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

  /** 剑刃的近战范围圈；slot 为 -1 时隐藏 */
  setRange(slot: number, radius: number, color: string): void {
    if (this.side !== 0 || slot < 0 || radius <= 0) {
      this.rangeSlot = -1;
      return;
    }
    this.rangeSlot = slot;
    this.rangeMat.color.set(color);
    this.rangeRing.position.set((slot % 5) - 2, 0.05, Math.floor(slot / 5) - 1);
    this.rangeRing.scale.set(radius, 1, radius);
  }

  /** 致命地带的即死概率；0 表示没有地带 */
  setDeadly(chance: number): void {
    this.zoneChance = chance;
  }

  /** 出生门闪一下；color 为空时用本侧颜色，漏怪传危险红 */
  pulseGate(color?: number): void {
    this.gatePulse = 1;
    this.flashColor.setHex(color ?? this.gateColor.getHex());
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

    // 流向箭头：亮度 8%–20%，亮带沿前进方向流动
    const arr = this.arrowColors.array as Float32Array;
    const c = this.arrowColor;
    for (let i = 0; i < PATH_LENGTH; i++) {
      const w = 0.5 + 0.5 * Math.sin(TAU * (i / 6 - time * 0.5));
      const b = ARROW_BRIGHTNESS * (0.4 + 0.6 * w * w);
      for (let v = 0; v < 8; v++) {
        const o = (i * 8 + v) * 3;
        arr[o] = c.r * b;
        arr[o + 1] = c.g * b;
        arr[o + 2] = c.b * b;
      }
    }
    this.arrowColors.needsUpdate = true;

    const zoneTarget = this.zoneChance > 0 ? 0.2 + Math.min(0.45, this.zoneChance * 0.7) + Math.sin(time * 3.2) * 0.06 : 0;
    this.zoneMat.opacity += (zoneTarget - this.zoneMat.opacity) * k;
    this.zone.visible = this.zoneMat.opacity > 0.01;

    const rangeTarget = this.rangeSlot >= 0 ? 0.55 + Math.sin(time * 4) * 0.14 : 0;
    this.rangeMat.opacity += (rangeTarget - this.rangeMat.opacity) * k;
    this.rangeRing.visible = this.rangeMat.opacity > 0.01;

    // 门：幕面扫描线上行；出怪闪侧色，漏怪整座门闪危险红
    scanTexture().offset.y -= dt * 0.12;
    this.gatePulse = Math.max(0, this.gatePulse - dt * 2.2);
    const p = this.gatePulse;
    this.curtainMat.color.copy(this.curtainBase).lerp(this.flashColor, p * 0.9).multiplyScalar(1 + p * 0.8);
    for (const m of this.tubeMats) {
      m.emissive.copy(this.flashColor);
      m.emissiveIntensity = GLOW_LEVEL.L0 + p * (GLOW_LEVEL.L3 - GLOW_LEVEL.L0);
    }
    for (const m of this.gateMats) {
      m.emissive.copy(this.flashColor);
      m.emissiveIntensity = p * GLOW_LEVEL.L3;
    }
    this.gateMat.color.copy(p > 0 ? this.flashColor : this.gateColor);
    this.gateMat.opacity = 0.34 + Math.sin(time * 2.4) * 0.1 + p * 0.6;
    const s = 1 + p * 0.35;
    this.gateGlow.scale.set(s, 1, s);

    if (this.dust) {
      this.dust.rotation.y = time * 0.012;
      this.dust.position.y = Math.sin(time * 0.4) * 0.15;
    }
  }
}
