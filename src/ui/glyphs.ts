// 25 枚骰子的矢量徽记：全部用 Canvas 2D 路径自绘，不使用任何外部图片。
// 坐标系统一为 100×100 的设计框，drawGlyph 负责平移与缩放。
import type { DiceId } from '../core/types';

type Ctx = CanvasRenderingContext2D;
type Glyph = (c: Ctx) => void;

function P(d: string): Path2D {
  return new Path2D(d);
}

function circ(x: number, y: number, r: number): Path2D {
  const p = new Path2D();
  p.arc(x, y, r, 0, Math.PI * 2);
  return p;
}

function line(c: Ctx, x1: number, y1: number, x2: number, y2: number, w = 8): void {
  c.lineWidth = w;
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.stroke();
}

function dot(c: Ctx, x: number, y: number, r: number): void {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

const TAU = Math.PI * 2;

const GLYPHS: Record<DiceId, Glyph> = {
  fire(c) {
    const p = P('M50 6 C60 24 80 38 78 62 C77 80 64 94 50 94 C36 94 23 80 22 62 C21 50 27 42 32 32 C35 42 40 45 43 40 C46 30 44 18 50 6 Z');
    p.addPath(P('M50 54 C57 64 61 70 59 79 C58 85 54 89 50 89 C46 89 42 85 41 79 C39 70 45 64 50 54 Z'));
    c.fill(p, 'evenodd');
  },
  electric(c) {
    c.fill(P('M60 4 L20 56 H44 L36 96 L80 40 H55 Z'));
  },
  wind(c) {
    c.lineWidth = 9;
    c.stroke(P('M12 34 H60 A13 13 0 1 0 47 21'));
    c.stroke(P('M8 54 H78 A14 14 0 1 1 64 68'));
    c.stroke(P('M20 74 H48 A10 10 0 1 1 38 84'));
  },
  poison(c) {
    const p = P('M50 6 C50 6 20 42 20 63 A30 30 0 0 0 80 63 C80 42 50 6 50 6 Z');
    p.addPath(circ(41, 64, 6));
    p.addPath(circ(60, 72, 4.5));
    c.fill(p, 'evenodd');
  },
  ice(c) {
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 2 + (Math.PI / 3) * i;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      line(c, 50 - dx * 40, 50 - dy * 40, 50 + dx * 40, 50 + dy * 40, 8);
      for (const s of [-1, 1]) {
        for (const t of [-1, 1]) {
          const b = a + (s === 1 ? 0 : Math.PI) + (t * Math.PI) / 3;
          line(c, 50 + s * dx * 26, 50 + s * dy * 26, 50 + Math.cos(b) * 38, 50 + Math.sin(b) * 38, 7);
        }
      }
    }
  },
  iron(c) {
    const p = P('M50 6 L86 18 V48 C86 72 70 88 50 96 C30 88 14 72 14 48 V18 Z');
    p.addPath(P('M24 40 H76 V48 H24 Z'));
    c.fill(p, 'evenodd');
  },
  broken(c) {
    c.lineWidth = 8;
    c.stroke(P('M18 18 H82 V82 H18 Z'));
    c.stroke(P('M60 18 L46 38 L60 52 L42 66 L52 82'));
    c.fill(P('M70 60 L84 66 L74 78 Z'));
  },
  gamble(c) {
    c.lineWidth = 8;
    c.stroke(P('M26 14 H74 A12 12 0 0 1 86 26 V74 A12 12 0 0 1 74 86 H26 A12 12 0 0 1 14 74 V26 A12 12 0 0 1 26 14 Z'));
    c.lineWidth = 9;
    c.stroke(P('M38 40 C38 26 62 26 62 40 C62 50 50 50 50 62'));
    dot(c, 50, 74, 5);
  },
  lock(c) {
    c.lineWidth = 10;
    c.stroke(P('M33 46 V32 A17 17 0 0 1 67 32 V46'));
    const p = P('M28 44 H72 A6 6 0 0 1 78 50 V84 A6 6 0 0 1 72 90 H28 A6 6 0 0 1 22 84 V50 A6 6 0 0 1 28 44 Z');
    p.addPath(circ(50, 62, 7));
    p.addPath(P('M46 64 H54 V80 H46 Z'));
    c.fill(p, 'evenodd');
  },
  mine(c) {
    c.lineWidth = 9;
    c.stroke(P('M22 84 L66 34'));
    c.lineWidth = 11;
    c.stroke(P('M28 26 C48 12 74 18 86 42'));
    c.fill(P('M62 60 L82 66 L74 88 L54 80 Z'));
  },
  light(c) {
    dot(c, 50, 50, 17);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      line(c, 50 + Math.cos(a) * 28, 50 + Math.sin(a) * 28, 50 + Math.cos(a) * 40, 50 + Math.sin(a) * 40, 8);
    }
  },
  thorn(c) {
    c.fill(P('M8 88 L25 40 L40 88 Z'));
    c.fill(P('M34 88 L52 10 L70 88 Z'));
    c.fill(P('M62 88 L78 46 L92 88 Z'));
  },
  sacrifice(c) {
    const p = P('M50 92 C18 68 8 46 18 30 C27 16 44 18 50 32 C56 18 73 16 82 30 C92 46 82 68 50 92 Z');
    p.addPath(P('M50 38 L66 56 H57 V76 H43 V56 H34 Z'));
    c.fill(p, 'evenodd');
  },
  crack(c) {
    c.lineWidth = 9;
    c.stroke(P('M52 6 L42 32 L62 46 L40 62 L56 78 L48 94'));
    c.lineWidth = 7;
    c.stroke(P('M42 32 L22 38'));
    c.stroke(P('M62 46 L82 38'));
    c.stroke(P('M40 62 L20 72'));
  },
  mimic(c) {
    c.lineWidth = 8;
    c.stroke(P('M14 14 H62 V62 H14 Z'));
    const p = P('M38 38 H86 V86 H38 Z');
    p.addPath(circ(52, 56, 5));
    p.addPath(circ(72, 56, 5));
    p.addPath(P('M48 72 H76 V77 H48 Z'));
    c.fill(p, 'evenodd');
  },
  infect(c) {
    dot(c, 50, 50, 18);
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3;
      line(c, 50 + Math.cos(a) * 20, 50 + Math.sin(a) * 20, 50 + Math.cos(a) * 34, 50 + Math.sin(a) * 34, 7);
      dot(c, 50 + Math.cos(a) * 38, 50 + Math.sin(a) * 38, 6);
    }
  },
  absorb(c) {
    dot(c, 50, 50, 10);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      line(c, 50 + dx * 44, 50 + dy * 44, 50 + dx * 20, 50 + dy * 20, 8);
      c.lineWidth = 8;
      c.beginPath();
      c.moveTo(50 + dx * 34 - dy * 12, 50 + dy * 34 + dx * 12);
      c.lineTo(50 + dx * 20, 50 + dy * 20);
      c.lineTo(50 + dx * 34 + dy * 12, 50 + dy * 34 - dx * 12);
      c.stroke();
    }
  },
  mightywind(c) {
    const rows = [[14, 86, 16], [22, 74, 32], [32, 68, 48], [40, 62, 64], [46, 58, 80]];
    for (const [x1, x2, y] of rows) line(c, x1, y, x2, y, 10);
  },
  gear(c) {
    const p = new Path2D();
    const n = 8;
    const step = TAU / n;
    let first = true;
    for (let i = 0; i < n; i++) {
      const a0 = i * step;
      const pts: [number, number][] = [
        [a0 - step * 0.22, 31],
        [a0 - step * 0.14, 44],
        [a0 + step * 0.14, 44],
        [a0 + step * 0.22, 31],
      ];
      for (const [a, r] of pts) {
        const x = 50 + Math.cos(a) * r;
        const y = 50 + Math.sin(a) * r;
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
  growth(c) {
    c.lineWidth = 9;
    c.stroke(P('M50 92 V52'));
    c.fill(P('M50 60 C30 60 18 48 18 30 C38 30 50 42 50 60 Z'));
    c.fill(P('M50 48 C50 30 62 16 82 16 C82 36 70 48 50 48 Z'));
  },
  joker(c) {
    c.fill(P('M12 72 C12 44 26 34 34 14 C44 36 56 36 66 14 C74 34 88 44 88 72 Z'));
    c.fill(P('M12 76 H88 V88 H12 Z'));
    dot(c, 34, 12, 7);
    dot(c, 66, 12, 7);
    dot(c, 50, 40, 6);
  },
  summoner(c) {
    c.lineWidth = 7;
    c.beginPath();
    c.arc(50, 50, 38, 0, TAU);
    c.stroke();
    c.fill(P('M50 16 L59 41 L84 50 L59 59 L50 84 L41 59 L16 50 L41 41 Z'));
  },
  assassin(c) {
    c.lineWidth = 7;
    c.beginPath();
    c.arc(50, 50, 27, 0, TAU);
    c.stroke();
    line(c, 50, 4, 50, 22, 7);
    line(c, 50, 78, 50, 96, 7);
    line(c, 4, 50, 22, 50, 7);
    line(c, 78, 50, 96, 50, 7);
    dot(c, 50, 50, 7);
  },
  blizzard(c) {
    c.fill(P('M24 60 A15 15 0 0 1 28 32 A21 21 0 0 1 68 27 A17 17 0 0 1 76 60 Z'));
    for (const [x, y] of [[28, 78], [50, 86], [72, 78]] as const) {
      for (let i = 0; i < 3; i++) {
        const a = Math.PI / 2 + (i * Math.PI) / 3;
        line(c, x - Math.cos(a) * 8, y - Math.sin(a) * 8, x + Math.cos(a) * 8, y + Math.sin(a) * 8, 4);
      }
    }
  },
  hell(c) {
    const p = P('M24 46 A26 26 0 0 1 76 46 V62 C76 71 70 76 63 78 V90 H37 V78 C30 76 24 71 24 62 Z');
    p.addPath(circ(39, 54, 7));
    p.addPath(circ(61, 54, 7));
    p.addPath(P('M50 64 L45 73 H55 Z'));
    c.fill(p, 'evenodd');
    c.fill(P('M24 40 C12 34 8 20 10 8 C20 14 30 22 36 30 Z'));
    c.fill(P('M76 40 C88 34 92 20 90 8 C80 14 70 22 64 30 Z'));
  },
};

/** 在 (x, y) 处画一枚徽记，size 为边长（像素） */
export function drawGlyph(c: Ctx, id: DiceId, x: number, y: number, size: number, color: string): void {
  c.save();
  c.translate(x, y);
  c.scale(size / 100, size / 100);
  c.fillStyle = color;
  c.strokeStyle = color;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  GLYPHS[id](c);
  c.restore();
}

export function glyphCanvas(id: DiceId, size: number, color: string): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const c = cv.getContext('2d');
  if (c) drawGlyph(c, id, 0, 0, size, color);
  return cv;
}

const urlCache = new Map<string, string>();

/** 徽记的 data URL，供 <img> 使用；按（类型、颜色）缓存 */
export function glyphUrl(id: DiceId, color: string, size = 96): string {
  const key = id + '|' + color + '|' + size;
  let url = urlCache.get(key);
  if (!url) {
    url = glyphCanvas(id, size, color).toDataURL('image/png');
    urlCache.set(key, url);
  }
  return url;
}

export function glyphImg(id: DiceId, color: string, cls = ''): HTMLImageElement {
  const img = document.createElement('img');
  img.src = glyphUrl(id, color);
  img.alt = '';
  img.draggable = false;
  if (cls) img.className = cls;
  return img;
}
