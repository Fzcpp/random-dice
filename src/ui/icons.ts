// 界面图标：全部用 Canvas 2D 路径自绘，不使用图片、图标字体或外部资源。
// 坐标系统一为 100×100 的设计框，与骰子徽记（glyphs.ts）共用同一套线宽（8–9）与圆头圆角风格。
// 颜色默认取自 src/core/palette.ts，调用方也可以自行传入。
import { BASE_HEX, SIDE_HEX, STATUS_HEX } from '../core/palette';

type Ctx = CanvasRenderingContext2D;
type Icon = (c: Ctx) => void;

/** 状态图标：雪花、水滴、盾、叉、火、骷髅、裂纹、锁、云、石、孢子、旋涡 */
export type StatusIconName =
  | 'snowflake'
  | 'droplet'
  | 'shield'
  | 'cross'
  | 'fire'
  | 'skull'
  | 'crack'
  | 'lock'
  | 'cloud'
  | 'stone'
  | 'spore'
  | 'vortex';

/** 资源与操作图标：心、SP、波次、首领、加速、设置、返回 */
export type ActionIconName = 'heart' | 'sp' | 'wave' | 'boss' | 'speed' | 'settings' | 'back';

export type IconName = StatusIconName | ActionIconName;

const TAU = Math.PI * 2;

function P(d: string): Path2D {
  return new Path2D(d);
}

function circ(x: number, y: number, r: number): Path2D {
  const p = new Path2D();
  p.arc(x, y, r, 0, TAU);
  return p;
}

function line(c: Ctx, x1: number, y1: number, x2: number, y2: number, w = 8): void {
  c.lineWidth = w;
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.stroke();
}

function stroke(c: Ctx, p: Path2D, w = 9): void {
  c.lineWidth = w;
  c.stroke(p);
}

const ICONS: Record<IconName, Icon> = {
  // ———————————————————————— 状态图标 ————————————————————————

  snowflake(c) {
    // 雪花：六条主轴 + 轴端分叉
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 2;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      line(c, 50, 50, 50 + dx * 44, 50 + dy * 44, 8);
      const bx = 50 + dx * 44;
      const by = 50 + dy * 44;
      line(c, bx, by, bx + Math.cos(a + 0.85) * 16, by + Math.sin(a + 0.85) * 16, 8);
      line(c, bx, by, bx + Math.cos(a - 0.85) * 16, by + Math.sin(a - 0.85) * 16, 8);
    }
  },

  droplet(c) {
    // 水滴：上尖下圆
    stroke(c, P('M50 8 C50 8 22 42 22 62 A28 28 0 0 0 78 62 C78 42 50 8 50 8 Z'), 9);
  },

  shield(c) {
    // 盾：倒角盾形轮廓
    stroke(c, P('M50 8 L86 20 V48 C86 72 70 88 50 96 C30 88 14 72 14 48 V20 Z'), 9);
  },

  cross(c) {
    // 叉：噤声标记
    line(c, 24, 24, 76, 76, 9);
    line(c, 76, 24, 24, 76, 9);
  },

  fire(c) {
    // 火：外焰轮廓 + 内焰
    stroke(c, P('M50 6 C60 24 80 38 78 62 C77 80 64 94 50 94 C36 94 23 80 22 62 C21 50 27 42 32 32 C35 42 40 45 43 40 C46 30 44 18 50 6 Z'), 9);
    stroke(c, P('M50 52 C57 62 61 69 59 78 C58 84 54 88 50 88 C46 88 42 84 41 78 C39 69 44 61 50 52 Z'), 8);
  },

  skull(c) {
    // 骷髅：颅顶 + 下颌 + 双眼
    stroke(c, P('M22 50 A28 28 0 1 1 78 50 C78 62 72 68 66 72 V82 C66 88 61 92 55 92 H45 C39 92 34 88 34 82 V72 C28 68 22 62 22 50 Z'), 9);
    stroke(c, circ(38, 46, 8), 9);
    stroke(c, circ(62, 46, 8), 9);
  },

  crack(c) {
    // 裂纹：折线 + 一条短分叉
    stroke(c, P('M64 8 L44 34 L60 48 L38 66 L52 92'), 9);
    stroke(c, P('M60 48 L76 60'), 8);
  },

  lock(c) {
    // 锁：锁梁 + 锁体 + 锁孔
    stroke(c, P('M34 48 V34 A16 16 0 0 1 66 34 V48'), 9);
    stroke(c, P('M26 48 H74 V86 H26 Z'), 9);
    line(c, 50, 60, 50, 76, 8);
  },

  cloud(c) {
    // 云：三团圆弧 + 底边，填充实心云朵
    const p = new Path2D();
    p.rect(16, 54, 68, 26);
    const lobes: [number, number, number][] = [
      [34, 56, 20],
      [54, 48, 26],
      [76, 58, 16],
    ];
    for (const [cx, cy, r] of lobes) {
      p.moveTo(cx + r, cy);
      p.arc(cx, cy, r, 0, TAU);
    }
    c.fill(p);
  },

  stone(c) {
    // 石：多面体轮廓 + 一道棱
    stroke(c, P('M16 76 L26 40 L52 18 L80 38 L86 76 Z'), 9);
    stroke(c, P('M26 40 L52 52 L80 38'), 8);
  },

  spore(c) {
    // 孢子：中心一颗 + 外圈六颗
    c.fill(circ(50, 50, 13));
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 2;
      c.fill(circ(50 + Math.cos(a) * 33, 50 + Math.sin(a) * 33, 8));
    }
  },

  vortex(c) {
    // 旋涡：一条向内收的螺旋线
    c.lineWidth = 8;
    c.beginPath();
    for (let i = 0; i <= 48; i++) {
      const t = i / 48;
      const a = t * TAU * 1.6 - Math.PI / 2;
      const r = 42 - 36 * t;
      const x = 50 + Math.cos(a) * r;
      const y = 50 + Math.sin(a) * r;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
  },

  // ———————————————————————— 资源与操作图标 ————————————————————————

  heart(c) {
    // 心：两瓣 + 底尖
    stroke(c, P('M50 86 C20 64 8 50 8 36 C8 24 17 15 29 15 C38 15 46 21 50 29 C54 21 62 15 71 15 C83 15 92 24 92 36 C92 50 80 64 50 86 Z'), 9);
  },

  sp(c) {
    // SP：四角星晶体
    c.fill(P('M50 6 C54 30 60 42 78 50 C60 58 54 70 50 94 C46 70 40 58 22 50 C40 42 46 30 50 6 Z'));
  },

  wave(c) {
    // 波次：两条推进的波纹
    stroke(c, P('M8 38 C20 22 32 22 44 38 C56 54 68 54 80 38 C85 30 90 29 93 32'), 8);
    stroke(c, P('M8 68 C20 52 32 52 44 68 C56 84 68 84 80 68 C85 60 90 59 93 62'), 8);
  },

  boss(c) {
    // 首领：王冠
    stroke(c, P('M18 72 L14 28 L38 46 L50 18 L62 46 L86 28 L82 72 Z'), 9);
    stroke(c, P('M24 86 H76'), 8);
  },

  speed(c) {
    // 加速：双箭头
    stroke(c, P('M20 24 L46 50 L20 76'), 9);
    stroke(c, P('M48 24 L74 50 L48 76'), 9);
  },

  settings(c) {
    // 设置：八齿齿轮 + 中心孔
    const p = new Path2D();
    const teeth = 8;
    const rIn = 30;
    const rOut = 43;
    let first = true;
    for (let i = 0; i < teeth; i++) {
      const a0 = (i * TAU) / teeth;
      const a1 = a0 + (TAU / teeth) * 0.26;
      const a2 = a0 + (TAU / teeth) * 0.74;
      const a3 = a0 + TAU / teeth;
      const pts: [number, number][] = [
        [50 + Math.cos(a0) * rIn, 50 + Math.sin(a0) * rIn],
        [50 + Math.cos(a1) * rOut, 50 + Math.sin(a1) * rOut],
        [50 + Math.cos(a2) * rOut, 50 + Math.sin(a2) * rOut],
        [50 + Math.cos(a3) * rIn, 50 + Math.sin(a3) * rIn],
      ];
      for (const [x, y] of pts) {
        if (first) {
          p.moveTo(x, y);
          first = false;
        } else {
          p.lineTo(x, y);
        }
      }
    }
    p.closePath();
    p.addPath(circ(50, 50, 13));
    c.fill(p, 'evenodd');
  },

  back(c) {
    // 返回：左箭头
    stroke(c, P('M84 50 H30'), 9);
    stroke(c, P('M52 26 L28 50 L52 74'), 9);
  },
};

/** 各图标的默认颜色：全部取自色板 */
export const ICON_COLOR: Record<IconName, string> = {
  snowflake: STATUS_HEX.frost,
  droplet: STATUS_HEX.frost,
  shield: STATUS_HEX.shield,
  cross: STATUS_HEX.silence,
  fire: STATUS_HEX.burn,
  skull: STATUS_HEX.gravity,
  crack: STATUS_HEX.crack,
  lock: STATUS_HEX.lock,
  cloud: STATUS_HEX.cloud,
  stone: STATUS_HEX.stone,
  spore: STATUS_HEX.infect,
  vortex: STATUS_HEX.absorb,
  heart: STATUS_HEX.danger,
  sp: SIDE_HEX[0],
  wave: SIDE_HEX[0],
  boss: STATUS_HEX.danger,
  speed: SIDE_HEX[0],
  settings: BASE_HEX.muted,
  back: SIDE_HEX[0],
};

/** 在 (x, y) 处画一枚图标，size 为边长（像素） */
export function drawIcon(c: Ctx, name: IconName, x: number, y: number, size: number, color: string): void {
  c.save();
  c.translate(x, y);
  c.scale(size / 100, size / 100);
  c.fillStyle = color;
  c.strokeStyle = color;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  ICONS[name](c);
  c.restore();
}

export function iconCanvas(name: IconName, size: number, color: string): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const c = cv.getContext('2d');
  if (c) drawIcon(c, name, 0, 0, size, color);
  return cv;
}

const urlCache = new Map<string, string>();

/** 图标的 data URL，供 <img> 使用；按（名称、颜色、尺寸）缓存 */
export function iconUrl(name: IconName, color: string, size = 24): string {
  const key = name + '|' + color + '|' + size;
  let url = urlCache.get(key);
  if (!url) {
    url = iconCanvas(name, size, color).toDataURL('image/png');
    urlCache.set(key, url);
  }
  return url;
}

export function iconImg(name: IconName, color: string, size = 24, cls = ''): HTMLImageElement {
  const img = document.createElement('img');
  img.src = iconUrl(name, color, size);
  img.alt = '';
  img.draggable = false;
  img.width = size;
  img.height = size;
  if (cls) img.className = cls;
  return img;
}
