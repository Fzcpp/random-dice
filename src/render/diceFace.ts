// 骰面贴图：顶面点数、正面徽记。256² Canvas，运行时生成并缓存。
// 底板用深色，点数 / 徽记用元素发光色；另出一张只画发光部分的 emissive 贴图。
import * as THREE from 'three';
import { BASE_HEX, STATUS_HEX } from '../core/palette';
import type { DiceId } from '../core/types';
import { drawGlyph } from '../ui/glyphs';
import { drawIcon, type IconName } from '../ui/icons';

const TEX = 256;
const TAU = Math.PI * 2;
type Ctx = CanvasRenderingContext2D;

export interface FaceTextures {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

const PIP_LAYOUT: Record<number, [number, number][]> = {
  1: [[128, 128]],
  2: [[64, 64], [192, 192]],
  3: [[64, 64], [128, 128], [192, 192]],
  4: [[64, 64], [192, 64], [64, 192], [192, 192]],
  5: [[64, 64], [192, 64], [128, 128], [64, 192], [192, 192]],
  6: [[64, 56], [192, 56], [64, 128], [192, 128], [64, 200], [192, 200]],
  7: [[64, 56], [192, 56], [64, 128], [192, 128], [64, 200], [192, 200], [128, 128]],
};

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

function canvas(): [HTMLCanvasElement, Ctx] {
  const cv = document.createElement('canvas');
  cv.width = TEX;
  cv.height = TEX;
  return [cv, cv.getContext('2d') as Ctx];
}

function toTexture(cv: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 底板：深色圆角板加一圈发光色细边 */
function plate(c: Ctx, x: number, y: number, w: number, h: number, r: number, glow: string): void {
  roundRect(c, x, y, w, h, r);
  c.fillStyle = BASE_HEX.plate;
  c.fill();
  c.lineWidth = 6;
  c.strokeStyle = glow;
  c.globalAlpha = 0.4;
  c.stroke();
  c.globalAlpha = 1;
}

/** 被篡改：品红扫描线 */
function scanlines(c: Ctx): void {
  c.strokeStyle = STATUS_HEX.hacked;
  c.lineWidth = 4;
  c.globalAlpha = 0.6;
  c.beginPath();
  for (let y = 22; y < TEX - 10; y += 18) {
    c.moveTo(14, y);
    c.lineTo(TEX - 14, y);
  }
  c.stroke();
  c.globalAlpha = 1;
}

function pip(c: Ctx, x: number, y: number, r: number, glow: string): void {
  // 柔光只贴到圆点外沿一圈：范围再大，相邻点会连成一片，点数就数不清了
  const g = c.createRadialGradient(x, y, r * 0.85, x, y, r * 1.7);
  g.addColorStop(0, glow);
  g.addColorStop(1, glow + '00');
  c.globalAlpha = 0.32;
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r * 1.7, 0, TAU);
  c.fill();
  c.globalAlpha = 1;
  c.fillStyle = glow;
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.3)';
  c.beginPath();
  c.arc(x, y, r * 0.45, 0, TAU);
  c.fill();
}

/** 徽记加粗一档：中心加四个偏移各画一次 */
function glyph(c: Ctx, id: DiceId, color: string): void {
  const size = 168;
  const x = (TEX - size) / 2;
  const y = (TEX - size) / 2;
  for (const [dx, dy] of [[0, 0], [-2, 0], [2, 0], [0, -2], [0, 2]]) {
    drawGlyph(c, id, x + dx, y + dy, size, color);
  }
}

/** 噤声：罩在正面上的灰叉 */
function cross(c: Ctx, color: string, alpha: number): void {
  c.globalAlpha = alpha;
  c.strokeStyle = color;
  c.lineWidth = 18;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(40, 44);
  c.lineTo(216, 212);
  c.moveTo(216, 44);
  c.lineTo(40, 212);
  c.stroke();
  c.globalAlpha = 1;
}

const cache = new Map<string, FaceTextures>();

function build(key: string, draw: (map: Ctx, lit: Ctx) => void): FaceTextures {
  let tex = cache.get(key);
  if (tex) return tex;
  const [cv1, c1] = canvas();
  const [cv2, c2] = canvas();
  draw(c1, c2);
  tex = { map: toTexture(cv1), emissiveMap: toTexture(cv2) };
  cache.set(key, tex);
  return tex;
}

/** 顶面：深色底板 + 发光点数；hacked 为真时加品红扫描线 */
export function topFace(pips: number, glow: string, hacked = false): FaceTextures {
  return build('top:' + pips + ':' + glow + ':' + (hacked ? 1 : 0), (map, lit) => {
    plate(map, 12, 12, 232, 232, 34, glow);
    const r = pips === 1 ? 40 : pips === 7 ? 21 : pips === 6 ? 23 : pips === 5 ? 25 : 27;
    for (const [x, y] of PIP_LAYOUT[pips] ?? PIP_LAYOUT[1]) {
      pip(map, x, y, r, glow);
      pip(lit, x, y, r, glow);
    }
    if (hacked) {
      scanlines(map);
      scanlines(lit);
    }
  });
}

/** 正面：深色底板 + 发光徽记；silenced 为真时徽记变灰并罩灰叉 */
export function frontFace(id: DiceId, glow: string, silenced = false): FaceTextures {
  return build('front:' + id + ':' + glow + ':' + (silenced ? 1 : 0), (map, lit) => {
    plate(map, 14, 16, 228, 224, 30, glow);
    if (silenced) {
      const g = STATUS_HEX.silence;
      glyph(map, id, g);
      cross(map, g, 1);
      glyph(lit, id, g);
      cross(lit, g, 0.8);
    } else {
      glyph(map, id, glow);
      glyph(lit, id, glow);
    }
  });
}

const iconCache = new Map<string, THREE.CanvasTexture>();

/** 状态图标：深色圆底加形状各异的图标，颜色只作辅助 */
export function statusIconTexture(name: IconName, color: string): THREE.CanvasTexture {
  const key = name + color;
  let tex = iconCache.get(key);
  if (tex) return tex;
  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 64;
  const c = cv.getContext('2d') as Ctx;
  c.fillStyle = 'rgba(10,12,24,0.9)';
  c.beginPath();
  c.arc(32, 32, 30, 0, TAU);
  c.fill();
  c.lineWidth = 4;
  c.strokeStyle = color;
  c.stroke();
  drawIcon(c, name, 12, 12, 40, color);
  tex = toTexture(cv);
  iconCache.set(key, tex);
  return tex;
}
