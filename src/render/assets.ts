// GLB 模型加载与实例化。模型由 assets/models/src/*.forma 经 forma 导出，
// 加载失败时退回到同尺寸的基础几何体，保证游戏仍可运行（同时在控制台告警）。
// 节点名约定见 ART.md 第 8 节：骰胚 dice_body / dice_frame / dice_stud / dice_glow；
// 怪物 body / dark / core / halo / accent / accent2；滚石 rock / crack；场地见 fallbackArena。
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BASE_HEX, BOSS_SKILL_HEX, ENEMY_HEX, RARITY_HEX, SIDE_HEX } from '../core/palette';
import type { BossId, Rarity } from '../core/types';

export const MODEL_NAMES = [
  'arena',
  'dice_common',
  'dice_rare',
  'dice_unique',
  'dice_legendary',
  'enemy_common',
  'enemy_speed',
  'enemy_big',
  'enemy_ghost',
  'boss_snake',
  'boss_silence',
  'boss_knight',
  'boss_magician',
  'boss_leon',
  'boss_ix10',
  'boss_basilisk',
  'boss_slime',
  'boss_gravitor',
  'boss_nimbus',
  'boulder',
] as const;

export type ModelName = (typeof MODEL_NAMES)[number];

/** 不投影的节点：发光体、幕面、假泛光壳 */
const NO_SHADOW = /^(halo|curtain|.*_glow|.*_tube|.*_trim|board_edge|track_glow|env_grid)$/;

function hex(c: string): number {
  return parseInt(c.slice(1), 16);
}

function prepare(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const lit = !NO_SHADOW.test(m.name) && !NO_SHADOW.test(m.parent?.name ?? '');
    m.castShadow = lit;
    m.receiveShadow = lit;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        (mat as THREE.MeshStandardMaterial).flatShading = true;
      }
    }
  });
}

function std(color: number, emissive = 0x000000, roughness = 0.8): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, emissive, roughness, flatShading: true });
}

function mesh(name: string, geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** 替身骰胚：尺寸与节点名和正式模型一致 */
function fallbackDice(rarity: Rarity): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh('dice_body', new THREE.BoxGeometry(0.78, 0.72, 0.78).translate(0, 0.36, 0), std(0x5a6a9a)));
  const rc = hex(RARITY_HEX[rarity]);
  if (rarity === 'rare' || rarity === 'legendary') {
    g.add(mesh('dice_frame', new THREE.BoxGeometry(0.8, 0.06, 0.8).translate(0, 0.03, 0), std(rc, 0, 0.4)));
  }
  if (rarity === 'unique' || rarity === 'legendary') {
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        g.add(mesh('dice_stud', new THREE.OctahedronGeometry(0.06).translate(sx * 0.35, 0.72, sz * 0.35), std(rc, rc, 0.25)));
      }
    }
  }
  if (rarity === 'legendary') {
    g.add(mesh('dice_glow', new THREE.BoxGeometry(0.82, 0.03, 0.82).translate(0, 0.045, 0), std(rc, rc, 0.4)));
  }
  return g;
}

/** 替身怪物：宽 × 高 × 深，按 ART.md 3.2 / 3.3 的尺寸表 */
const FALLBACK_ENEMY: Record<string, [number, number, number]> = {
  enemy_common: [0.5, 0.55, 0.5],
  enemy_speed: [0.42, 0.4, 0.6],
  enemy_big: [0.72, 0.85, 0.6],
  enemy_ghost: [0.46, 0.62, 0.46],
  boss_snake: [0.66, 1.3, 0.66],
  boss_silence: [0.6, 1.55, 0.5],
  boss_knight: [0.78, 1.5, 0.6],
  boss_magician: [0.62, 1.55, 0.5],
  boss_leon: [0.8, 1.05, 1.2],
  boss_ix10: [0.7, 1.5, 0.4],
  boss_basilisk: [0.78, 1.45, 0.7],
  boss_slime: [0.8, 0.95, 0.8],
  boss_gravitor: [0.7, 1.4, 0.7],
  boss_nimbus: [0.8, 1.0, 0.7],
};

function fallbackEnemy(name: string): THREE.Group {
  const [w, h, d] = FALLBACK_ENEMY[name] ?? [0.5, 0.55, 0.5];
  const float = name === 'enemy_ghost' || name === 'boss_gravitor' || name === 'boss_ix10' || name === 'boss_nimbus';
  const g = new THREE.Group();
  g.add(mesh('body', new THREE.BoxGeometry(w, h * 0.82, d).translate(0, h * 0.41 + (float ? h * 0.18 : 0), 0), std(hex(ENEMY_HEX.body))));
  g.add(mesh('dark', new THREE.BoxGeometry(w * 0.8, h * 0.14, d * 0.8).translate(0, h * 0.07, 0), std(hex(ENEMY_HEX.dark))));
  const core = hex(ENEMY_HEX.core);
  const r = Math.min(w, h) * 0.16;
  g.add(mesh('core', new THREE.SphereGeometry(r, 8, 6).translate(0, h * 0.62, d * 0.5), std(core, core, 0.4)));
  g.add(
    mesh(
      'halo',
      new THREE.SphereGeometry(r * 1.7, 8, 6).translate(0, h * 0.62, d * 0.5),
      new THREE.MeshBasicMaterial({ color: core, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }),
    ),
  );
  if (name.startsWith('boss_')) {
    const skill = BOSS_SKILL_HEX[name.slice(5) as BossId];
    const a = hex(skill.a);
    g.add(mesh('accent', new THREE.BoxGeometry(w * 0.3, h * 0.1, 0.1).translate(0, h * 0.9, d * 0.3), std(a, a, 0.4)));
    if (skill.b) {
      const b = hex(skill.b);
      g.add(mesh('accent2', new THREE.BoxGeometry(w * 0.16, h * 0.08, 0.1).translate(w * 0.3, h * 0.8, d * 0.3), std(b, b, 0.4)));
    }
  }
  return g;
}

/** 替身场地：世界层（ground / ground_step）在原点，棋盘层按正式尺寸 */
function fallbackArena(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh('ground', new THREE.BoxGeometry(13.6, 0.5, 18.8).translate(0, -0.31, 0), std(0x0c1026, 0, 0.95)));
  g.add(mesh('ground_step', new THREE.BoxGeometry(10.8, 0.1, 16.8).translate(0, -0.07, 0), std(0x0e1330, 0, 0.92)));
  g.add(mesh('board', new THREE.BoxGeometry(5.8, 0.3, 3.8).translate(0, -0.15, 0), std(hex(BASE_HEX.board), 0, 0.85)));
  const side = hex(SIDE_HEX[0]);
  const glow = std(side, side, 0.4);
  for (const sz of [-1, 1]) {
    g.add(mesh('board_edge', new THREE.BoxGeometry(5.8, 0.03, 0.05).translate(0, 0.015, sz * 1.875), glow));
  }
  for (const sx of [-1, 1]) {
    g.add(mesh('board_edge', new THREE.BoxGeometry(0.05, 0.03, 3.8).translate(sx * 2.875, 0.015, 0), glow));
  }
  g.add(mesh('slot', new THREE.BoxGeometry(4.8, 0.02, 2.8).translate(0, 0.01, 0), std(hex(BASE_HEX.slot), 0, 0.8)));
  const track = std(hex(BASE_HEX.track), 0, 0.85);
  for (const sz of [-1, 1]) {
    g.add(mesh('track', new THREE.BoxGeometry(7.84, 0.1, 0.84).translate(0, -0.05, sz * 2.5), track));
    g.add(mesh('track_glow', new THREE.BoxGeometry(7.08, 0.03, 0.08).translate(0, 0.015, sz * 2.5), glow));
  }
  for (const sx of [-1, 1]) {
    g.add(mesh('track', new THREE.BoxGeometry(0.84, 0.1, 5.84).translate(sx * 3.5, -0.05, 0), track));
    g.add(mesh('track_glow', new THREE.BoxGeometry(0.08, 0.03, 5.08).translate(sx * 3.5, 0.015, 0), glow));
  }
  const gate = std(0x2a2f4a, 0, 0.5);
  for (const z of [1.9, 3.1]) {
    g.add(mesh('gate', new THREE.BoxGeometry(0.3, 1.9, 0.28).translate(-1.5, 0.95, z), gate));
    g.add(mesh('gate_tube', new THREE.BoxGeometry(0.08, 1.6, 0.05).translate(-1.5, 0.85, z === 1.9 ? 2.06 : 2.94), glow));
  }
  g.add(mesh('gate', new THREE.BoxGeometry(0.34, 0.35, 1.48).translate(-1.5, 1.875, 2.5), gate));
  // 朝镜头的灯条：立柱外侧面、横梁端面与顶面（±z 两侧对称）
  for (const sz of [-1, 1]) {
    const zf = 2.5 + sz * 0.755;
    g.add(mesh('gate_tube', new THREE.BoxGeometry(0.12, 1.5, 0.03).translate(-1.5, 0.9, zf), glow));
    g.add(mesh('gate_tube', new THREE.BoxGeometry(0.24, 0.1, 0.03).translate(-1.5, 1.875, zf), glow));
  }
  g.add(mesh('gate_tube', new THREE.BoxGeometry(0.14, 0.03, 1.3).translate(-1.5, 2.065, 2.5), glow));
  g.add(
    mesh(
      'curtain',
      new THREE.PlaneGeometry(1.1, 1.65).rotateY(Math.PI / 2).translate(-1.5, 0.85, 2.5),
      new THREE.MeshBasicMaterial({ color: 0x0b0f24, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }),
    ),
  );
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.add(mesh('lamp', new THREE.CylinderGeometry(0.1, 0.13, 0.5, 5).translate(sx * 4.25, 0.25, sz * 3.25), std(0x232845)));
      g.add(mesh('lamp_glow', new THREE.OctahedronGeometry(0.16).translate(sx * 4.25, 1.38, sz * 3.25), glow));
    }
  }
  // 轨道护栏与外沿描边（棋盘层）
  const rail = std(hex(BASE_HEX.rail), 0, 0.55);
  for (const s of [-1, 1]) {
    g.add(mesh('track_rail', new THREE.BoxGeometry(7.84, 0.05, 0.08).translate(0, 0.025, s * 2.88), rail));
    g.add(mesh('board_trim', new THREE.BoxGeometry(8.0, 0.03, 0.05).translate(0, -0.005, s * 2.975), glow));
    g.add(mesh('track_rail', new THREE.BoxGeometry(0.08, 0.05, 5.84).translate(s * 3.88, 0.025, 0), rail));
    g.add(mesh('board_trim', new THREE.BoxGeometry(0.05, 0.03, 6.0).translate(s * 3.975, -0.005, 0), glow));
  }
  // 世界层：大地面、台阶描边、场边能量塔与晶簇（中心在世界原点）
  const floor = mesh('env_floor', new THREE.BoxGeometry(48, 0.14, 44).translate(0, -0.63, 0), std(hex(BASE_HEX.floor), 0, 0.9));
  floor.castShadow = false;
  g.add(floor);
  const trims = new THREE.Group();
  trims.name = 'base_trim';
  const rimGlow = std(hex('#8f7bff'), hex('#8f7bff'), 0.4);
  const trim = (w: number, h: number, d: number, x: number, y: number, z: number): void => {
    const m = mesh('base_trim', new THREE.BoxGeometry(w, h, d).translate(x, y, z), rimGlow);
    m.castShadow = false;
    m.receiveShadow = false;
    trims.add(m);
  };
  for (const s of [-1, 1]) {
    trim(10.6, 0.02, 0.05, 0, -0.01, s * 8.3);
    trim(13.4, 0.02, 0.05, 0, -0.05, s * 9.3);
    trim(0.05, 0.02, 16.6, s * 5.3, -0.01, 0);
    trim(0.05, 0.02, 18.6, s * 6.7, -0.05, 0);
  }
  g.add(trims);
  const pylons = new THREE.Group();
  pylons.name = 'env_pylon';
  const crystalsA = new THREE.Group();
  crystalsA.name = 'env_crystal_a';
  const crystalsB = new THREE.Group();
  crystalsB.name = 'env_crystal_b';
  const pylonMat = std(hex(BASE_HEX.pylon), 0, 0.7);
  const gemA = std(hex(SIDE_HEX[0]), hex(SIDE_HEX[0]), 0.3);
  const gemB = std(hex(SIDE_HEX[1]), hex(SIDE_HEX[1]), 0.3);
  const spots: [number, number, number][] = [[-8.3, -6.2, 2.3], [-9.1, -2.6, 1.7], [-8.0, 1.9, 2.0], [-8.9, 6.1, 1.6], [8.4, -6.0, 2.1], [9.2, -2.2, 1.8], [8.1, 2.3, 2.4], [8.8, 6.3, 1.5]];
  spots.forEach(([x, z, h], i) => {
    pylons.add(mesh('env_pylon_' + (i + 1), new THREE.CylinderGeometry(0.13, 0.21, h, 6).translate(x, -0.42 + h / 2, z), pylonMat));
    (z < 0 ? crystalsB : crystalsA).add(mesh((z < 0 ? 'env_crystal_b_' : 'env_crystal_a_') + (i + 1), new THREE.OctahedronGeometry(0.2).translate(x, -0.42 + h + 0.3, z), z < 0 ? gemB : gemA));
  });
  g.add(pylons, crystalsA, crystalsB);
  return g;
}

function fallbackBoulder(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh('rock', new THREE.IcosahedronGeometry(0.42, 1), std(0x4a4f78, 0, 0.85)));
  const c = hex('#ff7b3d');
  g.add(mesh('crack', new THREE.TorusGeometry(0.3, 0.025, 4, 10).rotateX(0.9), std(c, c, 0.4)));
  return g;
}

/** 没有 GLB 时的替身：只保证尺寸、节点名与朝向一致 */
function fallback(name: string): THREE.Group {
  if (name === 'arena') return fallbackArena();
  if (name === 'boulder') return fallbackBoulder();
  if (name.startsWith('dice_')) return fallbackDice(name.slice(5) as Rarity);
  return fallbackEnemy(name);
}

const nodeRe = (name: string): RegExp => new RegExp('^' + name + '(?:[._]\\d+)?$');

/** 节点下的全部网格（含节点本身）；允许导出器给重名节点加的数字后缀。节点不存在时返回空数组 */
export function nodeMeshes(root: THREE.Object3D | undefined, name: string): THREE.Mesh[] {
  const re = nodeRe(name);
  const out: THREE.Mesh[] = [];
  root?.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && (re.test(m.name) || (m.parent !== null && re.test(m.parent.name)))) out.push(m);
  });
  return out;
}

export class Assets {
  private readonly templates = new Map<string, THREE.Group>();
  /** 加载失败、正在使用替身的模型名 */
  readonly failed: string[] = [];
  loaded = false;

  async load(base: string, onProgress?: (done: number, total: number) => void): Promise<void> {
    const loader = new GLTFLoader();
    let done = 0;
    await Promise.all(
      MODEL_NAMES.map(async (name) => {
        try {
          const gltf = await loader.loadAsync(base + name + '.glb');
          prepare(gltf.scene);
          this.templates.set(name, gltf.scene);
        } catch (err) {
          this.failed.push(name);
          console.warn('[random-dice] 模型加载失败，改用基础几何体：' + name + '.glb', err);
          this.templates.set(name, fallback(name));
        }
        done += 1;
        if (onProgress) onProgress(done, MODEL_NAMES.length);
      }),
    );
    this.loaded = true;
  }

  /** 取一份克隆实例；ownMaterials 为 true 时每个网格用独立材质，便于单独染色 */
  instance(name: string, ownMaterials = false): THREE.Group {
    const obj = (this.templates.get(name) ?? fallback(name)).clone(true);
    if (ownMaterials) {
      obj.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.material = (m.material as THREE.Material).clone();
      });
    }
    return obj;
  }

  /** 节点下的全部网格（含节点本身）；节点不存在时返回空数组 */
  static meshes(root: THREE.Object3D | undefined, name: string): THREE.Mesh[] {
    return nodeMeshes(root, name);
  }
}
