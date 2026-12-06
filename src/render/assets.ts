// GLB 模型加载与实例化。模型由 assets/models/src/*.forma 经 forma 导出，
// 加载失败时退回到同尺寸的基础几何体，保证游戏仍可运行（同时在控制台告警）。
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const MODEL_NAMES = [
  'arena',
  'dice',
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

function prepare(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        (m as THREE.MeshStandardMaterial).flatShading = true;
      }
    }
  });
}

function std(color: number, emissive = 0x000000): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, emissive, roughness: 0.8, flatShading: true });
}

function mesh(name: string, geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** 没有 GLB 时的替身：只保证尺寸与朝向一致 */
function fallback(name: string): THREE.Group {
  const g = new THREE.Group();
  if (name === 'arena') {
    g.add(mesh('ground', new THREE.BoxGeometry(13, 0.5, 13).translate(0, -0.31, 0), std(0x0b0d13)));
    g.add(mesh('board', new THREE.BoxGeometry(5.8, 0.3, 3.8).translate(0, -0.15, 0), std(0x16181f)));
    g.add(mesh('slot', new THREE.BoxGeometry(4.8, 0.02, 2.8).translate(0, 0.01, 0), std(0x252c3c)));
    const track = std(0x1d202a);
    g.add(mesh('track', new THREE.BoxGeometry(7.84, 0.1, 0.84).translate(0, -0.05, 2.5), track));
    g.add(mesh('track', new THREE.BoxGeometry(7.84, 0.1, 0.84).translate(0, -0.05, -2.5), track));
    g.add(mesh('track', new THREE.BoxGeometry(0.84, 0.1, 5.84).translate(3.5, -0.05, 0), track));
    g.add(mesh('track', new THREE.BoxGeometry(0.84, 0.1, 5.84).translate(-3.5, -0.05, 0), track));
    const glow = std(0x3dd6f2, 0x2994ad);
    g.add(mesh('track_glow', new THREE.BoxGeometry(7.08, 0.03, 0.08).translate(0, 0.015, 2.5), glow));
    g.add(mesh('track_glow', new THREE.BoxGeometry(7.08, 0.03, 0.08).translate(0, 0.015, -2.5), glow));
    g.add(mesh('track_glow', new THREE.BoxGeometry(0.08, 0.03, 5.08).translate(3.5, 0.015, 0), glow));
    g.add(mesh('track_glow', new THREE.BoxGeometry(0.08, 0.03, 5.08).translate(-3.5, 0.015, 0), glow));
    g.add(mesh('gate', new THREE.BoxGeometry(0.3, 2, 0.28).translate(-1.5, 1, 1.9), std(0x52545f)));
    g.add(mesh('gate', new THREE.BoxGeometry(0.3, 2, 0.28).translate(-1.5, 1, 3.1), std(0x52545f)));
    g.add(mesh('gate', new THREE.BoxGeometry(0.34, 0.35, 1.48).translate(-1.5, 1.875, 2.5), std(0x52545f)));
  } else if (name === 'dice') {
    g.add(mesh('dice', new THREE.BoxGeometry(0.78, 0.72, 0.78).translate(0, 0.36, 0), std(0xf2e9d8)));
  } else if (name === 'boulder') {
    g.add(mesh('rock', new THREE.IcosahedronGeometry(0.42, 1), std(0x9a8873)));
  } else if (name.startsWith('boss_')) {
    g.add(mesh('body', new THREE.ConeGeometry(0.5, 1.2, 6).translate(0, 0.6, 0), std(0xffffff)));
  } else if (name === 'enemy_big') {
    g.add(mesh('body', new THREE.BoxGeometry(0.7, 0.86, 0.44).translate(0, 0.43, 0), std(0xffffff)));
  } else if (name === 'enemy_speed') {
    g.add(mesh('body', new THREE.ConeGeometry(0.2, 0.42, 6).translate(0, 0.21, 0), std(0xffffff)));
  } else {
    g.add(mesh('body', new THREE.SphereGeometry(0.26, 8, 6).translate(0, 0.26, 0), std(0xffffff)));
  }
  return g;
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

  /** 替换某个节点上的材质（按节点名） */
  static setMaterial(root: THREE.Object3D, nodeName: string, mat: THREE.Material): void {
    const node = root.getObjectByName(nodeName);
    const mesh = node as THREE.Mesh | undefined;
    if (mesh && mesh.isMesh) mesh.material = mat;
  }
}
