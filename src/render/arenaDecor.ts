// 场地里由视图代码生成的贴图与几何体：门内幕面扫描线、中线带、致命地带光带。
import * as THREE from 'three';
import { BASE_HEX, SIDE_HEX } from '../core/palette';
import { PATH_CORNERS, pathPoint } from '../game/path';

let scanTex: THREE.CanvasTexture | null = null;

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
