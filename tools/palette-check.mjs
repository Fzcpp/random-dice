#!/usr/bin/env node
/**
 * 色板校验：打印 66 枚骰子的两档色值，检查色相撞色，并输出色相分布图 assets/palette-hues.svg。
 *
 *   node tools/palette-check.mjs
 *
 * 规则（ART.md 2.4）：
 * - 11 个元素色族之间：色相差 ≥ 15°，或明度差 ≥ 0.12 / 饱和度差 ≥ 0.25（靠明度或饱和度区分）。
 * - 特殊色族与元素色族之间允许撞色相（靠徽记区分），只做提示。
 * - 稀有度色与元素色同色相时只做提示（稀有度只上边框）。
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const cacheDir = join(process.cwd(), 'node_modules', '.cache');
mkdirSync(cacheDir, { recursive: true });
const outfile = join(cacheDir, 'random-dice-palette.mjs');
await build({ entryPoints: ['src/core/palette.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' });
const { DICE_HEX, DICE_FAMILY, FAMILY_HEX, RARITY_HEX, SIDE_HEX, hsl } = await import(pathToFileURL(outfile).href + '?t=' + Date.now());

function toHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}
const hueDist = (a, b) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};
const similar = (a, b) => Math.abs(a.l - b.l) < 0.12 && Math.abs(a.s - b.s) < 0.25;

const mains = Object.keys(FAMILY_HEX);
const hard = [];
const soft = [];
for (let i = 0; i < mains.length; i++) {
  for (let j = i + 1; j < mains.length; j++) {
    const a = toHsl(FAMILY_HEX[mains[i]].glow);
    const b = toHsl(FAMILY_HEX[mains[j]].glow);
    const dh = hueDist(a.h, b.h);
    if (dh >= 15) continue;
    if (similar(a, b)) hard.push(mains[i] + ' × ' + mains[j] + '：色相差 ' + dh.toFixed(1) + '°');
    else soft.push(mains[i] + ' × ' + mains[j] + '：色相差 ' + dh.toFixed(1) + '°，靠明度 / 饱和度区分');
  }
}

const warns = [];
for (const [id, f] of Object.entries(DICE_FAMILY)) {
  if (f in FAMILY_HEX) continue;
  const s = toHsl(DICE_HEX[id].glow);
  for (const m of mains) {
    const a = toHsl(FAMILY_HEX[m].glow);
    const dh = hueDist(s.h, a.h);
    if (dh < 12 && similar(s, a)) warns.push(id + ' × ' + m + '：色相差 ' + dh.toFixed(1) + '°');
  }
}

const rarityNotes = [];
for (const [r, hex] of Object.entries(RARITY_HEX)) {
  const a = toHsl(hex);
  for (const m of mains) {
    const b = toHsl(FAMILY_HEX[m].glow);
    if (hueDist(a.h, b.h) < 10 && similar(a, b)) rarityNotes.push('稀有度 ' + r + ' × ' + m);
  }
  for (const [s, sh] of Object.entries(SIDE_HEX)) {
    const b = toHsl(sh);
    if (hueDist(a.h, b.h) < 10 && similar(a, b)) rarityNotes.push('稀有度 ' + r + ' × 侧色 ' + s);
  }
}

console.log('色族（胚体 / 发光 / 色相）');
for (const m of mains) {
  const t = FAMILY_HEX[m];
  console.log('  ' + m.padEnd(9) + t.body + ' / ' + t.glow + ' / ' + toHsl(t.glow).h.toFixed(0) + '°');
}
console.log('特殊色（胚体 / 发光 / 色相）');
for (const [id, f] of Object.entries(DICE_FAMILY)) {
  if (f in FAMILY_HEX) continue;
  const t = DICE_HEX[id];
  console.log('  ' + id.padEnd(9) + t.body + ' / ' + t.glow + ' / ' + toHsl(t.glow).h.toFixed(0) + '°');
}
console.log('骰子数：' + Object.keys(DICE_HEX).length);
console.log('元素色族撞色（必须为 0）：' + hard.length);
for (const s of hard) console.log('  ✗ ' + s);
console.log('元素色族靠明度 / 饱和度区分：' + soft.length);
for (const s of soft) console.log('  · ' + s);
console.log('特殊色与元素色族同色相（提示，靠徽记区分）：' + warns.length);
for (const s of warns) console.log('  · ' + s);
console.log('稀有度色与元素 / 侧色同色相（提示，靠位置区分）：' + rarityNotes.length);
for (const s of rarityNotes) console.log('  · ' + s);

// —— 色相分布图 ——
const W = 900;
const H = 1090;
const CX = 450;
const CY = 400;
const R = 320;
const rad = (h, r) => [CX + r * Math.cos((h * Math.PI) / 180), CY + r * Math.sin((h * Math.PI) / 180)];
let svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" font-family="sans-serif">';
svg += '<rect width="' + W + '" height="' + H + '" fill="#070a18"/>';
svg += '<text x="24" y="36" fill="#eaf0ff" font-size="18">《随机骰子 3D》色相分布：外圈 = 色相环，内侧 = 发光色（越靠内越亮）</text>';
for (let d = 0; d < 360; d += 3) {
  const [x1, y1] = rad(d, R + 6);
  const [x2, y2] = rad(d + 3, R + 6);
  svg += '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" stroke="' + hsl(d + 1.5, 1, 0.6) + '" stroke-width="14"/>';
}
const labeled = new Set();
for (const [id, f] of Object.entries(DICE_FAMILY)) {
  const t = DICE_HEX[id];
  const c = toHsl(t.glow);
  const r = R - 26 - (1 - c.l) * 170;
  const [x, y] = rad(c.h, r);
  svg += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="8" fill="' + t.glow + '" stroke="' + t.body + '" stroke-width="3"/>';
  if (!labeled.has(f)) {
    labeled.add(f);
    const [lx, ly] = rad(c.h, r - 22);
    svg += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" fill="#eaf0ff" font-size="12" text-anchor="middle">' + f + '</text>';
  }
}
const rows = [...mains.map((m) => [m, FAMILY_HEX[m]]), ...Object.entries(DICE_FAMILY).filter(([, f]) => !(f in FAMILY_HEX)).map(([id]) => [id, DICE_HEX[id]])];
rows.forEach(([name, t], i) => {
  const col = i < 10 ? 0 : 1;
  const y = 790 + (i % 10) * 28;
  const x = 40 + col * 430;
  svg += '<rect x="' + x + '" y="' + y + '" width="22" height="18" fill="' + t.body + '"/>';
  svg += '<rect x="' + (x + 26) + '" y="' + y + '" width="22" height="18" fill="' + t.glow + '"/>';
  svg += '<text x="' + (x + 58) + '" y="' + y + 14 + '" fill="#eaf0ff" font-size="13">' + name + '  ' + t.body + ' / ' + t.glow + '</text>';
});
svg += '</svg>';
writeFileSync(join('assets', 'palette-hues.svg'), svg);
console.log('已写出 assets/palette-hues.svg');
if (hard.length) process.exit(1);
