// 场地里由视图代码生成的贴图与几何体：门内幕面扫描线、中线带、致命地带光带、
// 柔光贴图、地面网格与漂浮光尘。
import * as THREE from 'three';
import { BASE_HEX, SIDE_HEX } from '../core/palette';
import { PATH_CORNERS, pathPoint } from '../game/path';

/** 世界地面顶面高度（与场地模型的 env_floor 顶面一致） */
export const FLOOR_TOP = -0.56;

let scanTex: THREE.CanvasTexture | null = null;
let glowTex: THREE.CanvasTexture | null = null;
let rectTex: THREE.CanvasTexture | null = null;
let gridTex: THREE.CanvasTexture | null = null;
let fadeTex: THREE.CanvasTexture | null = null;

/** 门内幕面：深色底 + 横向扫描线；贴图纵向滚动就是扫描线上行 */
export function scanTexture(): THREE.CanvasTexture {
  if (scanTex) return scanTex;
  const cv = document.createElement('canvas');
  cv.width = 32;
  cv.height = 64;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.fillStyle = 'rgba(120,128,170,0.9)';
  c.fillRect(0, 0, 32, 64);
  for (let y = 0; y < 64; y += 16) {
    const g = c.createLinearGradient(0, y, 0, y + 16);
    g.addColorStop(0, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.2, 'rgba(255,255,255,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, y, 32, 16);
  }
  scanTex = new THREE.CanvasTexture(cv);
  scanTex.colorSpace = THREE.SRGBColorSpace;
  scanTex.wrapS = THREE.RepeatWrapping;
  scanTex.wrapT = THREE.RepeatWrapping;
  return scanTex;
}

/** 圆形柔光：中心亮、边缘透明 */
export function glowTexture(): THREE.CanvasTexture {
  if (glowTex) return glowTex;
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  const g = c.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(cv);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

/** 圆角矩形柔光：中间一块亮区，向外 16 层描边叠出衰减（不依赖 ctx.filter） */
export function rectGlowTexture(): THREE.CanvasTexture {
  if (rectTex) return rectTex;
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  const path = (inset: number, r: number): void => {
    const x = inset;
    const y = inset;
    const w = S - inset * 2;
    const h = S - inset * 2;
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  };
  c.lineJoin = 'round';
  for (let i = 16; i >= 1; i--) {
    c.strokeStyle = 'rgba(255,255,255,0.07)';
    c.lineWidth = i * 4;
    path(36, 18);
    c.stroke();
  }
  c.fillStyle = 'rgba(255,255,255,0.9)';
  path(36, 18);
  c.fill();
  rectTex = new THREE.CanvasTexture(cv);
  rectTex.colorSpace = THREE.SRGBColorSpace;
  return rectTex;
}

/** 地面网格：一张贴图一个格子，线画在格子边界上（外加一圈辉光） */
export function gridTexture(): THREE.CanvasTexture {
  if (gridTex) return gridTex;
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  for (const [w, a] of [[26, 0.14], [7, 0.85]] as const) {
    c.fillStyle = 'rgba(255,255,255,' + a + ')';
    c.fillRect(0, 0, S, w / 2);
    c.fillRect(0, S - w / 2, S, w / 2);
    c.fillRect(0, 0, w / 2, S);
    c.fillRect(S - w / 2, 0, w / 2, S);
  }
  gridTex = new THREE.CanvasTexture(cv);
  gridTex.colorSpace = THREE.SRGBColorSpace;
  gridTex.wrapS = THREE.RepeatWrapping;
  gridTex.wrapT = THREE.RepeatWrapping;
  gridTex.anisotropy = 4;
  return gridTex;
}

/** 径向淡出：中心白、边缘黑；用作 alphaMap（取绿色通道） */
export function fadeTexture(): THREE.CanvasTexture {
  if (fadeTex) return fadeTex;
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.fillStyle = '#000';
  c.fillRect(0, 0, S, S);
  const g = c.createRadialGradient(S / 2, S / 2, S * 0.1, S / 2, S / 2, S * 0.5);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.4, '#a8a8a8');
  g.addColorStop(0.75, '#303030');
  g.addColorStop(1, '#000000');
  c.fillStyle = g;
  c.fillRect(0, 0, S, S);
  fadeTex = new THREE.CanvasTexture(cv);
  return fadeTex;
}

/** 地面网格：w × d 的加色平面，格子边长 cell，向四周淡出 */
export function buildGrid(w: number, d: number, cell: number, color: THREE.Color, opacity: number): THREE.Mesh {
  const map = gridTexture();
  map.repeat.set(w / cell, d / cell);
  const mat = new THREE.MeshBasicMaterial({
    map,
    alphaMap: fadeTexture(),
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat);
  mesh.renderOrder = -2;
  return mesh;
}

/** 漂浮光尘：加色点云；位置固定，整体缓慢绕 Y 轴转动即可 */
export function buildDust(count: number): THREE.Points {
  let seed = 20261206;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const tint = [new THREE.Color(SIDE_HEX[0]), new THREE.Color(SIDE_HEX[1]), new THREE.Color('#b9a8ff'), new THREE.Color('#ffffff')];
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rnd() - 0.5) * 26;
    pos[i * 3 + 1] = 0.4 + rnd() * 5.4;
    pos[i * 3 + 2] = (rnd() - 0.5) * 22;
    const c = tint[Math.floor(rnd() * tint.length)];
    const k = 0.3 + rnd() * 0.7;
    col[i * 3] = c.r * k;
    col[i * 3 + 1] = c.g * k;
    col[i * 3 + 2] = c.b * k;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.2,
    map: glowTexture(),
    vertexColors: true,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return points;
}

/** 中线带：两块棋盘之间的暗色平台 + 交错菱形灯片（亮度 15%），只建一份 */
export function buildMidline(): THREE.Group {
  const g = new THREE.Group();
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(7.8, 0.05, 1.1).translate(0, -0.03, 0),
    new THREE.MeshStandardMaterial({ color: BASE_HEX.track, roughness: 0.92, metalness: 0, flatShading: true }),
  );
  plate.receiveShadow = true;
  g.add(plate);

  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const hw = 0.2;
  const hd = 0.12;
  for (let row = 0; row < 2; row++) {
    // 近侧一排用我方主色，远侧一排用对手主色
    const z = row === 0 ? 0.27 : -0.27;
    const c = new THREE.Color(row === 0 ? SIDE_HEX[0] : SIDE_HEX[1]).multiplyScalar(0.15);
    const n = row === 0 ? 9 : 10;
    const x0 = row === 0 ? -3.2 : -3.6;
    for (let i = 0; i < n; i++) {
      const x = x0 + i * 0.8;
      const base = pos.length / 3;
      pos.push(x - hw, 0, z, x, 0, z - hd, x + hw, 0, z, x, 0, z + hd);
      for (let v = 0; v < 4; v++) col.push(c.r, c.g, c.b);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  const lamps = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
  );
  lamps.position.y = 0.002;
  g.add(lamps);
  return g;
}

/** 致命地带：沿路径从 from 到 to 铺一条等宽光带，拐角处按直线段切开 */
export function zoneRibbon(from: number, to: number, width: number): THREE.BufferGeometry {
  const cuts = [from];
  for (const c of PATH_CORNERS) if (c > from + 1e-6 && c < to - 1e-6) cuts.push(c);
  cuts.push(to);
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = pathPoint(cuts[i]);
    const b = pathPoint(cuts[i + 1]);
    const m = pathPoint((cuts[i] + cuts[i + 1]) / 2);
    const nx = Math.cos(m.angle) * width * 0.5;
    const nz = -Math.sin(m.angle) * width * 0.5;
    const base = pos.length / 3;
    pos.push(a.x - nx, 0, a.z - nz, a.x + nx, 0, a.z + nz, b.x + nx, 0, b.z + nz, b.x - nx, 0, b.z - nz);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  return geo;
}
