// 骰子的 3D 表现：forma 导出的四个稀有度骰胚 + 运行时绘制的点数顶面、徽记正面、
// 稀有度底光与状态环（ART.md 3.1）。
import * as THREE from 'three';
import { GRAVITY_DELAY, METEOR_DELAY } from '../core/balance';
import { DICE } from '../core/diceData';
import { GLOW_LEVEL, RARITY_HEX, STATUS_HEX } from '../core/palette';
import type { DiceId, Rarity, Side } from '../core/types';
import type { IconName } from '../ui/icons';
import { Assets } from './assets';
import { glowTexture } from './arenaView';
import { frontFace, statusIconTexture, topFace } from './diceFace';
import { WorldXZ, slotWorld } from './layout';

const TAU = Math.PI * 2;
const GRAY = new THREE.Color(0x4a4f5e);
const tmpXZ: WorldXZ = { x: 0, z: 0, angle: 0 };

function hex(c: string): number {
  return parseInt(c.slice(1), 16);
}

const NO_STATUS: DieStatus = {
  silence: 0,
  hacked: false,
  gravity: 0,
  meteor: 0,
  exhaust: 0,
  stored: 0,
  berserk: 0,
  barriers: 0,
  marks: 0,
  dormant: false,
  active: false,
  ember: 0,
  timeDown: 0,
  bubbles: 0,
  phase: 0,
};

type Ctx = CanvasRenderingContext2D;

// 骰面贴图（点数、徽记、状态图标）在 diceFace.ts 里生成。

// —— 几何 ——

const TOP_GEO = new THREE.PlaneGeometry(0.66, 0.66).rotateX(-Math.PI / 2).translate(0, 0.7225, 0);
const FRONT_GEO = new THREE.PlaneGeometry(0.62, 0.57).translate(0, 0.36, 0.3915);
/** 稀有度底光：贴在格位上的加色径向渐变平片 */
const BASE_GLOW_GEO = new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2);
/** 状态环：贴地，内环半径 0.50、外环 0.58，线宽 0.05 */
const RING_INNER_GEO = new THREE.RingGeometry(0.475, 0.525, 40).rotateX(-Math.PI / 2);
const RING_OUTER_GEO = new THREE.RingGeometry(0.555, 0.605, 44).rotateX(-Math.PI / 2);
/** 陨石落点圈 */
const METEOR_GEO = new THREE.RingGeometry(0.47, 0.53, 40).rotateX(-Math.PI / 2);
/** 孤独：点数最高、正在出手的那枚脚下的光环 */
const HALO_GEO = new THREE.TorusGeometry(0.66, 0.03, 6, 32).rotateX(Math.PI / 2);
/** 烈焰：绕在骰子腰上的余烬环，余烬越足环越大越亮 */
const EMBER_GEO = new THREE.TorusGeometry(0.5, 0.035, 6, 28).rotateX(Math.PI / 2);
const EMBER_HOT = new THREE.Color(DICE.flame.color);
const EMBER_COOL = new THREE.Color(0x6b2f1a);
/** 泡泡：罩在骰子上的半透明球 */
const BUBBLE_GEO = new THREE.SphereGeometry(0.62, 18, 12);
/** 台风：一阶段与二阶段绕着骰子旋转的风环（一段圆弧，转起来才看得出来） */
const WIND_GEO = new THREE.TorusGeometry(0.6, 0.03, 6, 22, Math.PI * 1.35).rotateX(Math.PI / 2);
/** 台风：一阶段的风色与二阶段的金色 */
const TYPHOON_TINT1 = new THREE.Color(DICE.typhoon.color);
const TYPHOON_TINT2 = new THREE.Color(RARITY_HEX.legendary);

/** 耗尽：被对手的耗尽命中时的染色 */
const EXHAUST_TINT = new THREE.Color(STATUS_HEX.absorb);
/** 时间：被对手的时间骰降低攻速时的淡蓝染色 */
const TIME_TINT = new THREE.Color(STATUS_HEX.frost);

/** 狂战士爆发期间的染色 */
const BERSERK_TINT = new THREE.Color(STATUS_HEX.burn);
/** 被篡改的染色 */
const HACK_TINT = new THREE.Color(STATUS_HEX.hacked);

/** 骰子右上角的数量徽标：传送存储 / 屏障层数 / 赏金标记，按（种类、数字）缓存 */
type BadgeKind = 'stored' | 'barrier' | 'marks';
const BADGE_RING: Record<BadgeKind, string> = { stored: DICE.teleport.color, barrier: STATUS_HEX.shield, marks: DICE.bounty.color };
const badgeCache = new Map<string, THREE.CanvasTexture>();
/** 三种角标的外框形状各不相同：圆（传送存储）、六边形（屏障）、菱形（赏金标记），不只靠颜色区分 */
function badgePath(c: Ctx, kind: BadgeKind): void {
  if (kind === 'barrier') {
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3;
      const x = 32 + Math.cos(a) * 29;
      const y = 32 + Math.sin(a) * 29;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
  } else if (kind === 'marks') {
    c.moveTo(32, 2);
    c.lineTo(62, 32);
    c.lineTo(32, 62);
    c.lineTo(2, 32);
  } else {
    c.arc(32, 32, 27, 0, Math.PI * 2);
  }
}
function badgeTexture(kind: BadgeKind, n: number): THREE.CanvasTexture {
  const key = kind + n;
  let tex = badgeCache.get(key);
  if (!tex) {
    const cv = document.createElement('canvas');
    cv.width = 64;
    cv.height = 64;
    const c = cv.getContext('2d');
    if (c) {
      c.fillStyle = 'rgba(10, 14, 24, 0.9)';
      c.strokeStyle = BADGE_RING[kind];
      c.lineWidth = 6;
      c.lineJoin = 'round';
      c.beginPath();
      badgePath(c, kind);
      c.closePath();
      c.fill();
      c.stroke();
      c.fillStyle = '#ffffff';
      c.font = 'bold 30px sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(n), 32, 34);
    }
    tex = new THREE.CanvasTexture(cv);
    badgeCache.set(key, tex);
  }
  return tex;
}

function easeOutBounce(t: number): number {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
}

export interface DieStatus {
  silence: number;
  hacked: boolean;
  /** 引力标记剩余时间；0 表示没有 */
  gravity: number;
  /** 陨石锁定剩余时间；0 表示没有 */
  meteor: number;
  /** 耗尽剩余时间；0 表示没有 */
  exhaust: number;
  /** 传送：存进骰子里的敌人数量 */
  stored: number;
  /** 狂战士爆发剩余时间；0 表示不在爆发 */
  berserk: number;
  /** 屏障：当前层数 */
  barriers: number;
  /** 赏金：身上的标记层数 */
  marks: number;
  /** 孤独：点数不是最高，处于休眠 */
  dormant: boolean;
  /** 孤独：点数最高，正在出手 */
  active: boolean;
  /** 烈焰：余烬（1 = 满，0 = 已熄灭） */
  ember: number;
  /** 时间：被对手的时间骰降低攻速的比例；0 表示不受影响 */
  timeDown: number;
  /** 泡泡：当前层数 */
  bubbles: number;
  /** 台风：当前阶段（0 基本 / 1 一阶段 / 2 二阶段） */
  phase: number;
}

export class DieView {
  readonly group = new THREE.Group();
  id = -1;
  type: DiceId;
  pips: number;
  slot: number;
  readonly side: Side;
  /** 离场动画播完 */
  done = false;

  private readonly pivot = new THREE.Group();
  private readonly assets: Assets;
  private model: THREE.Group | null = null;
  private rarity: Rarity | null = null;
  private status: DieStatus = NO_STATUS;
  private faceKey = '';
  private iconName: string | null = null;
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly frameMat: THREE.MeshStandardMaterial;
  private readonly studMat: THREE.MeshStandardMaterial;
  private readonly glowMat: THREE.MeshStandardMaterial;
  private readonly topMat: THREE.MeshStandardMaterial;
  private readonly frontMat: THREE.MeshStandardMaterial;
  private readonly baseGlowMat: THREE.MeshBasicMaterial;
  private readonly baseGlow: THREE.Mesh;
  private readonly ringMatA: THREE.MeshBasicMaterial;
  private readonly ringMatB: THREE.MeshBasicMaterial;
  private readonly ringA: THREE.Mesh;
  private readonly ringB: THREE.Mesh;
  private readonly icon: THREE.Sprite;
  private readonly iconMat: THREE.SpriteMaterial;
  private readonly meteorRing: THREE.Mesh;
  private readonly halo: THREE.Mesh;
  private readonly emberRing: THREE.Mesh;
  private readonly emberMat: THREE.MeshBasicMaterial;
  private readonly bubble: THREE.Mesh;
  private readonly bubbleMat: THREE.MeshStandardMaterial;
  private readonly windRing: THREE.Mesh;
  private readonly windMat: THREE.MeshBasicMaterial;
  private readonly badge: THREE.Sprite;
  private readonly badgeMat: THREE.SpriteMaterial;
  private badgeCount = 0;
  private badgeKind: BadgeKind | null = null;
  private readonly baseColor = new THREE.Color();
  private readonly targetColor = new THREE.Color();
  homeX = 0;
  homeZ = 0;
  private dragX = 0;
  private dragZ = 0;
  private dragTX = 0;
  private dragTZ = 0;
  private lift = 0;
  private liftT = 0;
  private spawnT = 1;
  private popT = 0;
  private kickT = 0;
  private kickX = 0;
  private kickZ = 0;
  private spinT = 0;
  private readonly phase = Math.random() * TAU;
  private leave: { sx: number; sz: number; tx: number; tz: number; t: number; dur: number } | null = null;

  constructor(assets: Assets, side: Side, slot: number, type: DiceId, pips: number) {
    this.side = side;
    this.slot = slot;
    this.type = type;
    this.pips = pips;
    slotWorld(side, slot, tmpXZ);
    this.homeX = tmpXZ.x;
    this.homeZ = tmpXZ.z;

    this.assets = assets;
    this.bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0, flatShading: true });
    this.frameMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.7, flatShading: true });
    this.studMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.1, flatShading: true });
    this.glowMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveIntensity: GLOW_LEVEL.L1, roughness: 0.4 });

    this.topMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: GLOW_LEVEL.L1, alphaTest: 0.5, roughness: 0.6 });
    const top = new THREE.Mesh(TOP_GEO, this.topMat);
    top.receiveShadow = true;
    this.pivot.add(top);

    this.frontMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: GLOW_LEVEL.L1, alphaTest: 0.5, roughness: 0.6 });
    this.pivot.add(new THREE.Mesh(FRONT_GEO, this.frontMat));

    this.group.add(this.pivot);

    // 稀有度底光：贴在格位上的加色平片
    this.baseGlowMat = new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    this.baseGlow = new THREE.Mesh(BASE_GLOW_GEO, this.baseGlowMat);
    this.baseGlow.position.y = 0.03;
    this.baseGlow.visible = false;
    this.baseGlow.renderOrder = 2;
    this.group.add(this.baseGlow);

    // 状态环：贴地，一内一外
    this.ringMatA = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.ringMatB = this.ringMatA.clone();
    this.ringA = new THREE.Mesh(RING_INNER_GEO, this.ringMatA);
    this.ringB = new THREE.Mesh(RING_OUTER_GEO, this.ringMatB);
    this.ringA.position.y = 0.04;
    this.ringB.position.y = 0.04;
    this.ringA.visible = false;
    this.ringB.visible = false;
    this.ringA.renderOrder = 3;
    this.ringB.renderOrder = 3;
    this.group.add(this.ringA, this.ringB);

    // 右上角状态图标：形状各不相同，不只靠颜色
    this.iconMat = new THREE.SpriteMaterial({ depthTest: false, transparent: true, toneMapped: false });
    this.icon = new THREE.Sprite(this.iconMat);
    this.icon.scale.set(0.22, 0.22, 1);
    this.icon.position.set(0.32, 1.02, 0.32);
    this.icon.visible = false;
    this.icon.renderOrder = 20;
    this.group.add(this.icon);

    // 陨石落点圈：危险红，收缩并闪烁
    this.meteorRing = new THREE.Mesh(
      METEOR_GEO,
      new THREE.MeshBasicMaterial({ color: STATUS_HEX.danger, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    this.meteorRing.position.y = 0.05;
    this.meteorRing.visible = false;
    this.meteorRing.renderOrder = 3;
    this.group.add(this.meteorRing);

    this.halo = new THREE.Mesh(HALO_GEO, new THREE.MeshBasicMaterial({ color: DICE.solitude.color }));
    this.halo.position.y = 0.12;
    this.halo.visible = false;
    this.group.add(this.halo);

    this.emberMat = new THREE.MeshBasicMaterial({ color: 0xffb347 });
    this.emberRing = new THREE.Mesh(EMBER_GEO, this.emberMat);
    this.emberRing.position.y = 0.4;
    this.emberRing.visible = false;
    this.group.add(this.emberRing);

    this.bubbleMat = new THREE.MeshStandardMaterial({
      color: DICE.bubble.color,
      emissive: DICE.bubble.color,
      emissiveIntensity: 0.25,
      transparent: true,
      opacity: 0.26,
      roughness: 0.15,
      depthWrite: false,
    });
    this.bubble = new THREE.Mesh(BUBBLE_GEO, this.bubbleMat);
    this.bubble.position.y = 0.42;
    this.bubble.visible = false;
    this.bubble.renderOrder = 4;
    this.group.add(this.bubble);

    this.windMat = new THREE.MeshBasicMaterial({ color: DICE.typhoon.color });
    this.windRing = new THREE.Mesh(WIND_GEO, this.windMat);
    this.windRing.position.y = 0.42;
    this.windRing.visible = false;
    this.group.add(this.windRing);

    this.badgeMat = new THREE.SpriteMaterial({ depthTest: false, transparent: true, toneMapped: false });
    this.badge = new THREE.Sprite(this.badgeMat);
    this.badge.scale.set(0.4, 0.4, 1);
    this.badge.position.set(-0.34, 0.98, 0.34);
    this.badge.visible = false;
    this.badge.renderOrder = 21;
    this.group.add(this.badge);

    this.applyType();
  }

  private applyType(): void {
    const def = DICE[this.type];
    this.baseColor.set(def.body);
    this.bodyMat.color.copy(this.baseColor);
    if (this.rarity !== def.rarity) this.buildModel(def.rarity);
    this.refreshFaces();
  }

  /** 按稀有度换骰胚：普通只有胚体，稀有加金属包边，独特加晶体角钉，传说再加底光槽 */
  private buildModel(rarity: Rarity): void {
    if (this.model) {
      this.pivot.remove(this.model);
      this.model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) (m.material as THREE.Material).dispose();
      });
    }
    const model = this.assets.instance('dice_' + rarity);
    for (const m of Assets.meshes(model, 'dice_body')) m.material = this.bodyMat;
    for (const m of Assets.meshes(model, 'dice_frame')) m.material = this.frameMat;
    for (const m of Assets.meshes(model, 'dice_stud')) m.material = this.studMat;
    for (const m of Assets.meshes(model, 'dice_glow')) m.material = this.glowMat;
    this.model = model;
    this.rarity = rarity;
    this.pivot.add(model);
  }

  /** 按当前点数、类型和状态换骰面贴图，并同步稀有度边框与底光 */
  private refreshFaces(): void {
    const def = DICE[this.type];
    const top = topFace(this.pips, def.color, this.status.hacked);
    const front = frontFace(this.type, def.color, this.status.silence > 0);
    if (this.topMat.map !== top.map) {
      this.topMat.map = top.map;
      this.topMat.emissiveMap = top.emissiveMap;
      this.topMat.needsUpdate = true;
    }
    if (this.frontMat.map !== front.map) {
      this.frontMat.map = front.map;
      this.frontMat.emissiveMap = front.emissiveMap;
      this.frontMat.needsUpdate = true;
    }
    const r = def.rarity;
    const rc = hex(RARITY_HEX[r]);
    this.baseGlow.visible = r !== 'common';
    this.baseGlowMat.color.set(RARITY_HEX[r]);
    this.frameMat.color.setHex(rc);
    this.studMat.color.setHex(rc);
    this.studMat.emissive.setHex(rc);
    this.studMat.emissiveIntensity = 0.3;
    this.glowMat.emissive.setHex(rc);
  }

  setType(type: DiceId): void {
    if (type === this.type) return;
    this.type = type;
    this.applyType();
  }

  setPips(pips: number): void {
    if (pips === this.pips) return;
    this.pips = pips;
    this.refreshFaces();
  }

  setSlot(slot: number): void {
    this.slot = slot;
    slotWorld(this.side, slot, tmpXZ);
    this.homeX = tmpXZ.x;
    this.homeZ = tmpXZ.z;
  }

  // ———————————————————————— 动画触发 ————————————————————————

  /** 从天而降的入场 */
  drop(): void {
    this.spawnT = 0;
  }

  /** 弹跳一下（合成、升点） */
  pop(): void {
    this.popT = 1;
  }

  /** 原地转一圈（变形） */
  spin(): void {
    this.spinT = 1;
  }

  /** 出手：朝目标方向顶一下 */
  kick(dx: number, dz: number): void {
    const len = Math.hypot(dx, dz) || 1;
    this.kickX = dx / len;
    this.kickZ = dz / len;
    this.kickT = 1;
  }

  /** 拖拽：目标偏移（相对格位）与抬起高度 */
  setDrag(dx: number, dz: number, lifted: boolean): void {
    this.dragTX = dx;
    this.dragTZ = dz;
    this.liftT = lifted ? 0.5 : 0;
  }

  /** 换位：从旧位置滑到当前格位 */
  glideFrom(x: number, z: number): void {
    this.dragX = x - this.homeX;
    this.dragZ = z - this.homeZ;
    this.dragTX = 0;
    this.dragTZ = 0;
  }

  /** 飞向某个世界坐标后消失（合成来源） */
  flyTo(x: number, z: number, dur: number): void {
    this.leave = { sx: this.homeX + this.dragX, sz: this.homeZ + this.dragZ, tx: x, tz: z, t: 0, dur };
  }

  /** 原地缩小消失（被摧毁） */
  shrink(dur: number): void {
    this.leave = { sx: this.homeX + this.dragX, sz: this.homeZ + this.dragZ, tx: this.homeX + this.dragX, tz: this.homeZ + this.dragZ, t: 0, dur };
  }

  get leaving(): boolean {
    return this.leave !== null;
  }

  update(dt: number, time: number, st: DieStatus): void {
    let y = 0.02 + Math.sin(time * 2.2 + this.phase) * 0.022;
    let s = 1;
    let x = this.homeX;
    let z = this.homeZ;

    if (this.leave) {
      const L = this.leave;
      L.t += dt / L.dur;
      const k = Math.min(1, L.t);
      const e = k * k * (3 - 2 * k);
      x = L.sx + (L.tx - L.sx) * e;
      z = L.sz + (L.tz - L.sz) * e;
      y = 0.02 + Math.sin(k * Math.PI) * 0.5;
      s = 1 - 0.45 * k;
      if (k >= 1) {
        this.done = true;
        this.group.visible = false;
      }
    } else {
      const follow = 1 - Math.exp(-dt * 26);
      this.dragX += (this.dragTX - this.dragX) * follow;
      this.dragZ += (this.dragTZ - this.dragZ) * follow;
      this.lift += (this.liftT - this.lift) * follow;

      if (this.spawnT < 1) {
        this.spawnT = Math.min(1, this.spawnT + dt / 0.45);
        y += (1 - easeOutBounce(this.spawnT)) * 2.6;
        s *= 0.35 + 0.65 * Math.min(1, this.spawnT * 2.4);
      }
      if (this.popT > 0) {
        this.popT = Math.max(0, this.popT - dt / 0.34);
        const k = Math.sin(this.popT * Math.PI);
        s *= 1 + 0.3 * k;
        y += 0.2 * k;
      }
      if (this.kickT > 0) {
        this.kickT = Math.max(0, this.kickT - dt / 0.16);
        const k = Math.sin(this.kickT * Math.PI);
        x += this.kickX * 0.1 * k;
        z += this.kickZ * 0.1 * k;
        s *= 1 + 0.08 * k;
      }
      x += this.dragX;
      z += this.dragZ;
      y += this.lift;
    }

    if (this.spinT > 0) {
      this.spinT = Math.max(0, this.spinT - dt / 0.42);
      this.pivot.rotation.y = (1 - this.spinT) * TAU;
      s *= 1 - 0.22 * Math.sin(this.spinT * Math.PI);
    } else {
      this.pivot.rotation.y = 0;
    }

    this.group.position.set(x, y, z);
    this.pivot.scale.setScalar(s);

    this.status = st;
    const faceKey = (st.hacked ? 'h' : '') + (st.silence > 0 ? 's' : '');
    if (faceKey !== this.faceKey) {
      this.faceKey = faceKey;
      this.refreshFaces();
    }

    // 状态染色：只染胚体，饱和度压低
    if (st.silence > 0) this.targetColor.copy(this.baseColor).lerp(GRAY, 0.8);
    else if (st.hacked) this.targetColor.copy(this.baseColor).lerp(HACK_TINT, 0.38 + Math.sin(time * 18) * 0.08);
    else if (st.exhaust > 0) this.targetColor.copy(this.baseColor).lerp(EXHAUST_TINT, 0.34 + Math.sin(time * 6) * 0.08);
    else if (st.timeDown > 0) this.targetColor.copy(this.baseColor).lerp(TIME_TINT, 0.3 + Math.sin(time * 4) * 0.08);
    else if (st.berserk > 0) this.targetColor.copy(this.baseColor).lerp(BERSERK_TINT, 0.38 + Math.sin(time * 10) * 0.1);
    else if (st.phase === 2) this.targetColor.copy(this.baseColor).lerp(TYPHOON_TINT2, 0.42 + Math.sin(time * 14) * 0.1);
    else if (st.phase === 1) this.targetColor.copy(this.baseColor).lerp(TYPHOON_TINT1, 0.28);
    else if (st.dormant) this.targetColor.copy(this.baseColor).lerp(GRAY, 0.7);
    else if (this.type === 'flame' && st.ember <= 0) this.targetColor.copy(this.baseColor).lerp(GRAY, 0.75);
    else this.targetColor.copy(this.baseColor);
    this.bodyMat.color.lerp(this.targetColor, 1 - Math.exp(-dt * 14));

    // 发光体：休眠 / 熄灭全灭，噤声压暗，其余 L1
    const dark = st.dormant || (this.type === 'flame' && st.ember <= 0);
    const glow = dark ? 0 : st.silence > 0 ? GLOW_LEVEL.L0 : GLOW_LEVEL.L1;
    const follow = 1 - Math.exp(-dt * 14);
    this.topMat.emissiveIntensity += (glow - this.topMat.emissiveIntensity) * follow;
    this.frontMat.emissiveIntensity += (glow - this.frontMat.emissiveIntensity) * follow;
    this.glowMat.emissiveIntensity = dark ? 0 : GLOW_LEVEL.L1;
    // 被篡改：边框改品红
    const hack = hex(STATUS_HEX.hacked);
    this.frameMat.color.setHex(st.hacked ? hack : hex(RARITY_HEX[DICE[this.type].rarity]));
    this.frameMat.emissive.setHex(st.hacked ? hack : 0x000000);
    this.frameMat.emissiveIntensity = st.hacked ? 0.6 : 0;

    // 稀有度底光：传说缓慢呼吸
    if (this.baseGlow.visible) {
      const r = DICE[this.type].rarity;
      const target = r === 'legendary' ? 0.5 + Math.sin(time * 1.6) * 0.1 : r === 'unique' ? 0.36 : 0.22;
      this.baseGlowMat.opacity += (target - this.baseGlowMat.opacity) * (1 - Math.exp(-dt * 10));
    }

    // 状态环：最多两个，一内一外；优先级 被篡改 > 噤声 > 引力
    const rings: number[] = [];
    if (st.hacked) rings.push(hack);
    if (st.silence > 0) rings.push(hex(STATUS_HEX.silence));
    if (st.gravity > 0) rings.push(hex(STATUS_HEX.gravity));
    this.ringA.visible = rings.length > 0;
    this.ringB.visible = rings.length > 1;
    if (rings.length > 0) this.ringMatA.color.setHex(rings[0]);
    if (rings.length > 1) this.ringMatB.color.setHex(rings[1]);
    const pulse = 1 + Math.sin(time * 5 + this.phase) * 0.03;
    this.ringA.scale.set(pulse, 1, pulse);
    this.ringB.scale.set(2 - pulse, 1, 2 - pulse);
    if (rings.length === 1 && st.gravity > 0) {
      // 引力：环从大收到标准半径
      const g = 1 + 0.7 * Math.min(1, st.gravity / GRAVITY_DELAY);
      this.ringA.scale.set(g, 1, g);
    }

    // 右上角图标：环上没显示的次要状态
    let icon: IconName | null = null;
    let iconColor: string = STATUS_HEX.danger;
    if (st.meteor > 0) icon = 'fire';
    else if (st.silence > 0 && rings.length === 0) {
      icon = 'cross';
      iconColor = STATUS_HEX.silence;
    } else if (st.exhaust > 0) {
      icon = 'lock';
      iconColor = STATUS_HEX.absorb;
    } else if (st.timeDown > 0) {
      icon = 'snowflake';
      iconColor = STATUS_HEX.frost;
    }
    if (icon !== this.iconName) {
      this.iconName = icon;
      if (icon) {
        this.iconMat.map = statusIconTexture(icon, iconColor);
        this.iconMat.needsUpdate = true;
      }
    }
    this.icon.visible = icon !== null;
    // 徽标优先级：传送存储 > 赏金标记 > 屏障层数
    let kind: BadgeKind | null = null;
    let count = 0;
    if (st.stored > 0) {
      kind = 'stored';
      count = st.stored;
    } else if (st.marks > 0) {
      kind = 'marks';
      count = st.marks;
    } else if (st.barriers > 0) {
      kind = 'barrier';
      count = st.barriers;
    }
    if (kind !== this.badgeKind || count !== this.badgeCount) {
      this.badgeKind = kind;
      this.badgeCount = count;
      if (kind) {
        this.badgeMat.map = badgeTexture(kind, count);
        this.badgeMat.needsUpdate = true;
      }
    }
    this.badge.visible = kind !== null;

    this.meteorRing.visible = st.meteor > 0;
    if (st.meteor > 0) {
      const m = 0.9 + 1.1 * Math.min(1, st.meteor / METEOR_DELAY);
      this.meteorRing.scale.set(m, 1, m);
      (this.meteorRing.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.4 * Math.abs(Math.sin(time * 12));
    }
    this.halo.visible = st.active;
    if (st.active) {
      const k = 1 + Math.sin(time * 4) * 0.06;
      this.halo.scale.set(k, 1, k);
    }
    // 泡泡：罩在骰子上的半透明球，层数越多越大越亮
    this.bubble.visible = st.bubbles > 0;
    if (st.bubbles > 0) {
      const k = (st.bubbles >= 2 ? 1.13 : 1) + Math.sin(time * 2.6 + this.phase) * 0.025;
      this.bubble.scale.set(k, k * 0.96, k);
      this.bubbleMat.opacity = st.bubbles >= 2 ? 0.42 : 0.26;
    }
    // 台风：风环随阶段加快，二阶段变金色
    const wind = this.type === 'typhoon' ? st.phase : 0;
    this.windRing.visible = wind > 0;
    if (wind > 0) {
      this.windRing.rotation.y = time * (wind === 2 ? 16 : 9);
      this.windMat.color.copy(wind === 2 ? TYPHOON_TINT2 : TYPHOON_TINT1);
      const k = wind === 2 ? 1.12 + Math.sin(time * 14) * 0.05 : 1;
      this.windRing.scale.set(k, 1, k);
    }
    // 余烬环：只有烈焰有，随余烬从满到熄灭逐渐收缩、变暗
    const ember = this.type === 'flame' ? st.ember : 0;
    this.emberRing.visible = ember > 0;
    if (ember > 0) {
      const k = 0.62 + 0.38 * ember + Math.sin(time * 9 + this.phase) * 0.015;
      this.emberRing.scale.set(k, 1, k);
      this.emberMat.color.copy(EMBER_COOL).lerp(EMBER_HOT, ember);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    if (this.model) {
      this.model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) (m.material as THREE.Material).dispose();
      });
    }
    this.bodyMat.dispose();
    this.frameMat.dispose();
    this.studMat.dispose();
    this.glowMat.dispose();
    this.topMat.dispose();
    this.frontMat.dispose();
    this.baseGlowMat.dispose();
    this.ringMatA.dispose();
    this.ringMatB.dispose();
    this.iconMat.dispose();
    (this.meteorRing.material as THREE.Material).dispose();
    (this.halo.material as THREE.Material).dispose();
    this.emberMat.dispose();
    this.bubbleMat.dispose();
    this.windMat.dispose();
    this.badgeMat.dispose();
  }
}
