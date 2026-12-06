// 积木五：粒。小方块——命中、击杀、碎裂、拖尾、扬尘。
// 硬上限 600 个同屏粒子；关闭粒子后所有爆发都变成空操作。
import * as THREE from 'three';

/** 同屏粒子上限（ART.md 第 5 节） */
export const MAX_PARTICLES = 600;

/** 小方块贴图：边缘一格柔化，读起来是块而不是糊点 */
let squareTex: THREE.CanvasTexture | null = null;

function squareTexture(): THREE.CanvasTexture {
  if (squareTex) return squareTex;
  const cv = document.createElement('canvas');
  cv.width = 16;
  cv.height = 16;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.fillStyle = 'rgba(255,255,255,0)';
  c.fillRect(0, 0, 16, 16);
  c.fillStyle = 'rgba(255,255,255,0.55)';
  c.fillRect(0, 0, 16, 16);
  c.fillStyle = 'rgba(255,255,255,1)';
  c.fillRect(2, 2, 12, 12);
  squareTex = new THREE.CanvasTexture(cv);
  squareTex.colorSpace = THREE.SRGBColorSpace;
  return squareTex;
}

export class ParticleBlock {
  readonly points: THREE.Points;
  /** 关掉后所有粒子爆发都变成空操作（降级模式） */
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

  constructor(max: number = MAX_PARTICLES) {
    this.max = Math.min(max, MAX_PARTICLES);
    this.pos = new Float32Array(this.max * 3);
    this.vel = new Float32Array(this.max * 3);
    this.col = new Float32Array(this.max * 3);
    this.base = new Float32Array(this.max * 3);
    this.life = new Float32Array(this.max);
    this.ttl = new Float32Array(this.max);
    this.grav = new Float32Array(this.max);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.17,
      map: squareTexture(),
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
      const a = Math.random() * Math.PI * 2;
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
