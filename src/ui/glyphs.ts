// 66 枚骰子的矢量徽记：全部用 Canvas 2D 路径自绘，不使用任何外部图片。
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
  // 线宽统一在 8–9 之间（ART.md 6.2），细部不得比主轮廓更弱
  c.lineWidth = w < 8 ? 8 : w > 9 ? 9 : w;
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
    c.lineWidth = 9;
    c.stroke(P('M33 46 V32 A17 17 0 0 1 67 32 V46'));
    const p = P('M28 44 H72 A6 6 0 0 1 78 50 V84 A6 6 0 0 1 72 90 H28 A6 6 0 0 1 22 84 V50 A6 6 0 0 1 28 44 Z');
    p.addPath(circ(50, 62, 7));
    p.addPath(P('M46 64 H54 V80 H46 Z'));
    c.fill(p, 'evenodd');
  },
  mine(c) {
    c.lineWidth = 9;
    c.stroke(P('M22 84 L66 34'));
    c.lineWidth = 9;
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
    c.lineWidth = 8;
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
    c.lineWidth = 8;
    c.beginPath();
    c.arc(50, 50, 38, 0, TAU);
    c.stroke();
    c.fill(P('M50 16 L59 41 L84 50 L59 59 L50 84 L41 59 L16 50 L41 41 Z'));
  },
  assassin(c) {
    c.lineWidth = 8;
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
  critical(c) {
    const p = new Path2D();
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8 - Math.PI / 2;
      const r = i % 2 === 0 ? 44 : 17;
      const x = 50 + Math.cos(a) * r;
      const y = 50 + Math.sin(a) * r;
      if (i === 0) p.moveTo(x, y);
      else p.lineTo(x, y);
    }
    p.closePath();
    p.addPath(circ(50, 50, 8));
    c.fill(p, 'evenodd');
  },
  energy(c) {
    c.lineWidth = 8;
    c.stroke(P('M30 22 H70 A8 8 0 0 1 78 30 V70 A8 8 0 0 1 70 78 H30 A8 8 0 0 1 22 70 V30 A8 8 0 0 1 30 22 Z'));
    c.fill(P('M52 30 L36 52 H48 L44 70 L64 46 H51 Z'));
    c.fill(P('M40 10 H60 V18 H40 Z'));
  },
  arrow(c) {
    c.lineWidth = 8;
    c.stroke(P('M16 84 L70 30'));
    c.fill(P('M88 12 L82 46 L54 18 Z'));
    c.stroke(P('M16 84 L14 66'));
    c.stroke(P('M16 84 L34 86'));
  },
  slingshot(c) {
    c.lineWidth = 9;
    c.stroke(P('M50 94 V56'));
    c.stroke(P('M50 56 L26 20'));
    c.stroke(P('M50 56 L74 20'));
    c.lineWidth = 8;
    c.stroke(P('M26 20 Q50 44 74 20'));
    dot(c, 50, 34, 9);
  },
  randomgrowth(c) {
    c.lineWidth = 8;
    c.stroke(P('M78 36 A32 32 0 1 0 82 58'));
    c.fill(P('M78 12 L82 40 L56 34 Z'));
    c.fill(P('M50 76 C36 76 28 68 28 56 C42 56 50 64 50 76 Z'));
    c.fill(P('M50 66 C50 54 58 46 72 46 C72 58 64 66 50 66 Z'));
  },
  sword(c) {
    c.fill(P('M26 68 L70 24 L92 8 L76 30 L32 74 Z'));
    line(c, 16, 59, 40, 83, 10);
    line(c, 28, 71, 12, 87, 9);
    dot(c, 11, 88, 6.5);
  },
  smite(c) {
    line(c, 16, 84, 46, 54, 9);
    line(c, 44, 56, 80, 20, 24);
    dot(c, 14, 86, 6.5);
    c.lineWidth = 8;
    c.stroke(circ(32, 30, 13));
    c.lineWidth = 8;
    c.stroke(P('M24 22 Q35 30 26 40'));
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
  death(c) {
    const p = P('M50 8 C27 8 14 25 14 44 C14 57 21 65 30 69 V81 A7 7 0 0 0 37 88 H63 A7 7 0 0 0 70 81 V69 C79 65 86 57 86 44 C86 25 73 8 50 8 Z');
    p.addPath(circ(36, 44, 9));
    p.addPath(circ(64, 44, 9));
    p.addPath(P('M50 54 L44 64 H56 Z'));
    c.fill(p, 'evenodd');
  },
  modifiedelectric(c) {
    c.fill(P('M58 6 L22 52 H44 L36 94 L78 44 H54 Z'));
    c.lineWidth = 8;
    c.stroke(circ(77, 76, 13));
    c.lineWidth = 8;
    c.stroke(P('M71 76 H83 M77 70 V82'));
  },
  crackedgrowth(c) {
    c.lineWidth = 9;
    c.stroke(P('M50 92 V52'));
    c.fill(P('M50 60 C30 60 18 48 18 30 C38 30 50 42 50 60 Z'));
    c.fill(P('M50 48 C50 30 62 16 82 16 C82 36 70 48 50 48 Z'));
    c.lineWidth = 8;
    c.stroke(P('M60 94 L72 82 L64 72 L76 62'));
  },
  snowball(c) {
    c.lineWidth = 8;
    c.stroke(circ(50, 50, 37));
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 3;
      line(c, 50 - Math.cos(a) * 22, 50 - Math.sin(a) * 22, 50 + Math.cos(a) * 22, 50 + Math.sin(a) * 22, 6);
    }
  },
  wave(c) {
    // 三道正弦波，中间一道错开半个周期
    c.lineWidth = 9;
    c.stroke(P('M8 26 Q18 16 28 26 T48 26 T68 26 T88 26'));
    c.stroke(P('M8 50 Q18 60 28 50 T48 50 T68 50 T88 50'));
    c.stroke(P('M8 74 Q18 64 28 74 T48 74 T68 74 T88 74'));
  },
  clone(c) {
    // 两枚叠在一起的圆盘：左上是母体（两点），右下是复制体（一点），中间留一道月牙缝
    const p = circ(36, 36, 28);
    p.addPath(circ(66, 66, 26));
    p.addPath(circ(24, 24, 5.5));
    p.addPath(circ(38, 38, 5.5));
    p.addPath(circ(72, 72, 6));
    c.fill(p, 'evenodd');
  },
  pinball(c) {
    // 带高光的弹珠 + 折线弹跳轨迹
    const p = circ(67, 68, 22);
    p.addPath(circ(59, 60, 6));
    c.fill(p, 'evenodd');
    c.lineWidth = 8;
    c.stroke(P('M10 20 L42 28 L22 52 L46 58'));
    dot(c, 10, 20, 6);
    dot(c, 42, 28, 5);
    dot(c, 22, 52, 5);
  },
  laser(c) {
    // 一道光束射向右侧的四芒星，两侧各一道细光
    line(c, 6, 50, 60, 50, 12);
    c.fill(P('M76 12 L80 44 L96 50 L80 56 L76 88 L72 56 L56 50 L72 44 Z'));
    line(c, 14, 28, 38, 28, 5);
    line(c, 14, 72, 38, 72, 5);
  },
  switch(c) {
    // 两道首尾相接的弧形箭头：互相交换位置
    c.lineWidth = 9;
    c.stroke(P('M20 42 A32 32 0 0 1 76 32'));
    c.fill(P('M72 10 L94 34 L66 42 Z'));
    c.stroke(P('M80 58 A32 32 0 0 1 24 68'));
    c.fill(P('M28 90 L6 66 L34 58 Z'));
  },
  teleport(c) {
    // 三圈自上而下收束的椭圆环 + 底部一个点
    c.lineWidth = 8;
    for (const [rx, ry, y] of [[38, 15, 26], [26, 10, 50], [14, 6, 72]] as const) {
      c.beginPath();
      c.ellipse(50, y, rx, ry, 0, 0, TAU);
      c.stroke();
    }
    dot(c, 50, 90, 5);
  },
  speedgun(c) {
    // 准星 + 左侧三道速度线
    c.lineWidth = 8;
    c.stroke(circ(66, 50, 22));
    line(c, 66, 14, 66, 32, 8);
    line(c, 66, 68, 66, 86, 8);
    line(c, 8, 30, 34, 30, 7);
    line(c, 4, 50, 30, 50, 7);
    line(c, 8, 70, 34, 70, 7);
    dot(c, 66, 50, 6);
  },
  exhaust(c) {
    // 向下的箭头压在一格快空的电量上
    c.fill(P('M50 6 L76 38 H59 V56 H41 V38 H24 Z'));
    c.lineWidth = 8;
    c.stroke(P('M20 68 H80 V92 H20 Z'));
    line(c, 30, 80, 46, 80, 6);
  },
  berserker(c) {
    // 交叉双斧：两根斧柄在中心交叉，两片斧刃朝外
    const axe = (flip: number, angle: number): void => {
      c.save();
      c.translate(50, 50);
      c.rotate(angle);
      c.scale(flip * 0.92, 0.92);
      line(c, 0, 44, 0, -32, 8);
      c.fill(P('M0 -40 C4 -46 16 -47 26 -36 C24 -24 12 -18 0 -22 Z'));
      c.restore();
    };
    axe(1, Math.PI / 4);
    axe(-1, -Math.PI / 4);
  },
  solitude(c) {
    // 一弯残月 + 月牙缺口里的一颗孤星
    const p = new Path2D();
    p.arc(46, 54, 38, -1.5442, 0.2572, true);
    p.arc(62, 42, 30, 0.8061, -2.0936, false);
    p.closePath();
    c.fill(p);
    c.fill(P('M72 14 L75.5 24.5 L86 28 L75.5 31.5 L72 42 L68.5 31.5 L58 28 L68.5 24.5 Z'));
  },
  barrier(c) {
    // 外圈护盾环 + 环内一面实心盾
    c.lineWidth = 8;
    c.stroke(circ(50, 50, 43));
    c.fill(P('M50 23 L73 31 V50 C73 64 63 73 50 78 C37 73 27 64 27 50 V31 Z'));
  },
  bounty(c) {
    // 金币外环 + 环内一颗五角星
    c.lineWidth = 8;
    c.stroke(circ(50, 50, 41));
    const p = new Path2D();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 === 0 ? 28 : 11.5;
      const x = 50 + Math.cos(a) * r;
      const y = 50 + Math.sin(a) * r;
      if (i === 0) p.moveTo(x, y);
      else p.lineTo(x, y);
    }
    p.closePath();
    c.fill(p);
  },
  flame(c) {
    // 喷火器：左侧喷口 + 向右张开的火舌，火舌里挖出一块内焰
    c.fill(P('M6 38 H26 V62 H6 Z'));
    const p = P('M22 50 C32 24 58 12 94 18 C80 28 76 40 80 50 C76 60 80 72 94 82 C58 88 32 76 22 50 Z');
    p.addPath(P('M42 50 C50 38 62 34 76 36 C66 42 64 50 70 58 C60 66 48 62 42 50 Z'));
    c.fill(p, 'evenodd');
  },
  rock(c) {
    // 一颗八边形圆石（挖出一块高光）+ 左侧三道滚动线 + 地面
    const p = P('M56 14 L80 24 L88 48 L80 72 L56 82 L32 72 L24 48 L32 24 Z');
    p.addPath(P('M44 34 L62 28 L68 42 L50 48 Z'));
    c.fill(p, 'evenodd');
    line(c, 4, 30, 16, 30, 6);
    line(c, 2, 48, 12, 48, 6);
    line(c, 4, 66, 16, 66, 6);
    line(c, 10, 92, 94, 92, 7);
  },
  healing(c) {
    // 圆环 + 环内一个粗十字
    c.lineWidth = 8;
    c.stroke(circ(50, 50, 41));
    c.fill(P('M40 22 H60 V40 H78 V60 H60 V78 H40 V60 H22 V40 H40 Z'));
  },
  silence(c) {
    // 喇叭 + 一道叉（禁声）
    c.fill(P('M12 38 H30 L52 20 V80 L30 62 H12 Z'));
    line(c, 62, 36, 90, 64, 9);
    line(c, 90, 36, 62, 64, 9);
  },
  royal(c) {
    // 五尖王冠 + 冠带 + 三颗宝石
    c.fill(P('M10 74 L18 30 L38 52 L50 18 L62 52 L82 30 L90 74 Z'));
    c.fill(P('M10 80 H90 V90 H10 Z'));
    dot(c, 50, 12, 6);
    dot(c, 18, 24, 5);
    dot(c, 82, 24, 5);
  },
  combo(c) {
    // 三道上扬的 V 形箭（连击层数）
    c.lineWidth = 9;
    c.stroke(P('M14 44 L50 14 L86 44'));
    c.stroke(P('M14 68 L50 38 L86 68'));
    c.stroke(P('M14 92 L50 62 L86 92'));
  },
  time(c) {
    // 表盘 + 指针
    c.lineWidth = 8;
    c.stroke(circ(50, 50, 40));
    line(c, 50, 50, 50, 24, 8);
    line(c, 50, 50, 70, 62, 8);
    dot(c, 50, 50, 6);
  },
  flow(c) {
    // 两道波浪线 + 向右的箭头（加速的急流）
    c.lineWidth = 9;
    c.stroke(P('M6 32 Q20 18 34 32 T62 32'));
    c.stroke(P('M6 68 Q20 54 34 68 T62 68'));
    c.lineWidth = 9;
    c.stroke(P('M66 22 L90 50 L66 78'));
  },
  nuclear(c) {
    // 蘑菇云：云状蘑菇顶 + 收窄的烟柱 + 地面
    c.fill(P('M50 6 C37 6 27 13 24 23 C12 25 6 35 10 45 C13 52 20 55 28 55 H72 C80 55 87 52 90 45 C94 35 88 25 76 23 C73 13 63 6 50 6 Z'));
    c.fill(P('M38 50 H62 C63 64 70 74 78 84 H22 C30 74 37 64 38 50 Z'));
    c.fill(P('M10 86 H90 V94 H10 Z'));
  },
  landmine(c) {
    // 圆盘地雷 + 五向尖刺 + 上方引信
    dot(c, 50, 58, 20);
    c.lineWidth = 9;
    c.stroke(P('M50 58 L79 75 M50 58 L50 92 M50 58 L21 75 M50 58 L21 41 M50 58 L79 41'));
    c.lineWidth = 8;
    c.stroke(P('M50 38 C56 26 66 20 76 18'));
    dot(c, 80, 15, 7);
  },
  sand(c) {
    // 沙漏：上下沙囊 + 细颈 + 落沙
    c.lineWidth = 8;
    c.stroke(P('M26 12 H74 L54 50 L74 88 H26 L46 50 Z'));
    c.fill(P('M36 22 H64 L52 42 H48 Z'));
    c.fill(P('M36 86 H64 L54 72 H46 Z'));
    line(c, 50, 44, 50, 66, 5);
  },
  typhoon(c) {
    // 台风气旋：中心台风眼 + 两条反向卷起的旋臂
    c.lineWidth = 9;
    c.stroke(P('M50 50 C50 40 38 36 32 44 C25 53 34 68 48 68'));
    c.stroke(P('M50 50 C50 60 62 64 68 56 C75 47 66 32 52 32'));
    dot(c, 50, 50, 8);
  },
  bubble(c) {
    // 三颗大小不一的泡泡 + 左上角高光点
    c.lineWidth = 8;
    c.stroke(circ(34, 40, 21));
    c.stroke(circ(68, 72, 13));
    c.stroke(circ(72, 25, 8));
    dot(c, 26, 32, 5);
    dot(c, 64, 68, 3);
  },
  shield(c) {
    // 盾牌轮廓 + 中间的十字
    c.lineWidth = 9;
    c.stroke(P('M50 8 L86 20 V48 C86 72 70 88 50 95 C30 88 14 72 14 48 V20 Z'));
    line(c, 50, 28, 50, 74, 10);
    line(c, 28, 48, 72, 48, 10);
  },
  atomic(c) {
    // 原子核 + 两条交叉的椭圆轨道
    dot(c, 50, 50, 10);
    c.lineWidth = 8;
    for (const rot of [-0.6, 0.6]) {
      c.beginPath();
      c.ellipse(50, 50, 44, 17, rot, 0, TAU);
      c.stroke();
    }
  },
  rage(c) {
    // 愤怒纹：四道弯钩围成十字（漫画里的怒气符号）
    c.lineWidth = 9;
    c.stroke(P('M20 20 C36 20 46 30 46 46'));
    c.stroke(P('M80 20 C64 20 54 30 54 46'));
    c.stroke(P('M20 80 C36 80 46 70 46 54'));
    c.stroke(P('M80 80 C64 80 54 70 54 54'));
  },
  medusa(c) {
    // 蛇发：三条蛇形发丝 + 头部轮廓 + 双眼
    c.lineWidth = 8;
    c.stroke(P('M50 38 C38 28 62 22 50 6'));
    c.stroke(P('M30 46 C16 38 30 26 16 12'));
    c.stroke(P('M70 46 C84 38 70 26 84 12'));
    c.stroke(circ(50, 64, 26));
    dot(c, 40, 60, 5);
    dot(c, 60, 60, 5);
  },
  tsunami(c) {
    // 海啸：卷起的浪头 + 底部的浪线
    c.fill(P('M6 88 C8 52 30 22 62 18 C82 16 94 30 92 46 C86 36 72 36 64 44 C56 52 58 66 72 70 C52 78 30 86 6 88 Z'));
    c.lineWidth = 8;
    c.stroke(P('M46 92 H94'));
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
