// 积木六：字。飘字——数值与关键词。
// 系统中文无衬线，数字等宽；颜色按 ART.md 2.5 取自色板；暴击金色加粗；
// 同一位置 3 帧内不叠两条。
import { DICE } from '../../core/diceData';
import { BASE_HEX, RARITY_HEX, STATUS_HEX } from '../../core/palette';

export const FLOATER_FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';

/** 同一位置多少帧内不叠第二条 */
export const FLOAT_DEDUP_FRAMES = 3;

/** 飘字配色：只取自色板（状态色 / 稀有度金 / 骰子元素发光色） */
const CLASS_COLOR: Record<string, string> = {
  dmg: BASE_HEX.text,
  crit: RARITY_HEX.legendary,
  heal: STATUS_HEX.heal,
  grow: STATUS_HEX.heal,
  wilt: STATUS_HEX.danger,
  shatter: STATUS_HEX.danger,
  homerun: RARITY_HEX.legendary,
  insta: STATUS_HEX.danger,
  amp: DICE.wave.color,
  clone: DICE.clone.color,
  swap: DICE.switch.color,
  teleport: DICE.teleport.color,
  release: DICE.teleport.color,
  exhaust: DICE.exhaust.color,
  berserk: DICE.berserker.color,
  barrier: DICE.barrier.color,
  bounty: RARITY_HEX.legendary,
  extinguish: STATUS_HEX.stone,
  rekindle: DICE.fire.color,
  boulder: DICE.rock.color,
  silence: STATUS_HEX.silence,
  royal: DICE.royal.color,
  combo: DICE.combo.color,
  comboDown: STATUS_HEX.danger,
  nuke: DICE.nuclear.color,
  bubble: DICE.bubble.color,
  block: DICE.bubble.color,
  mine: DICE.landmine.color,
  typhoon: DICE.typhoon.color,
  shield: DICE.shield.color,
  shock: DICE.shield.color,
  rage: DICE.rage.color,
  medusa: DICE.medusa.color,
  tsunami: DICE.tsunami.color,
};

/** 该飘字类别的颜色 */
export function floaterColor(cls: string): string {
  return CLASS_COLOR[cls] ?? BASE_HEX.text;
}

export class FloaterBlock {
  private readonly pool: HTMLElement[] = [];
  private cursor = 0;
  /** 最近的飘字位置：键是量化后的屏幕坐标，值是帧号 */
  private readonly recent = new Map<string, number[]>();
  private frame = 0;

  constructor(root: HTMLElement, count: number) {
    for (let i = 0; i < count; i++) {
      const el = document.createElement('div');
      el.className = 'floater';
      el.style.display = 'none';
      el.style.fontFamily = FLOATER_FONT;
      el.style.fontVariantNumeric = 'tabular-nums';
      root.appendChild(el);
      this.pool.push(el);
    }
  }

  /** 每帧推进一次，用于「3 帧内不叠两条」的判定 */
  tick(): void {
    this.frame += 1;
  }

  spawn(x: number, y: number, text: string, cls: string): void {
    // 同一位置 3 帧内已经有飘字就往上错开，不叠在一起
    const key = Math.round(x / 24) + ':' + Math.round(y / 24);
    const seen = this.recent.get(key);
    let overlap = 0;
    if (seen) {
      const fresh = seen.filter((f) => this.frame - f < FLOAT_DEDUP_FRAMES);
      overlap = fresh.length;
      this.recent.set(key, fresh);
    } else {
      this.recent.set(key, []);
    }
    const list = this.recent.get(key) as number[];
    list.push(this.frame);
    if (this.recent.size > 64) {
      for (const [k, frames] of this.recent) {
        const fresh = frames.filter((f) => this.frame - f < FLOAT_DEDUP_FRAMES);
        if (fresh.length === 0) this.recent.delete(k);
        else this.recent.set(k, fresh);
      }
    }

    const el = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.pool.length;
    el.className = 'floater ' + cls;
    el.textContent = text;
    el.style.color = floaterColor(cls);
    el.style.fontWeight = cls === 'crit' ? '900' : '';
    el.style.left = x.toFixed(1) + 'px';
    el.style.top = (y - overlap * 15).toFixed(1) + 'px';
    el.style.display = 'block';
    for (const a of el.getAnimations()) a.cancel();
    const anim = el.animate(
      [
        { transform: 'translate(-50%, -50%) translateY(0) scale(0.6)', opacity: 0 },
        { transform: 'translate(-50%, -50%) translateY(-12px) scale(1.12)', opacity: 1, offset: 0.16 },
        { transform: 'translate(-50%, -50%) translateY(-30px) scale(1)', opacity: 1, offset: 0.7 },
        { transform: 'translate(-50%, -50%) translateY(-40px) scale(0.95)', opacity: 0 },
      ],
      { duration: 780, easing: 'ease-out', fill: 'forwards' },
    );
    anim.onfinish = (): void => {
      el.style.display = 'none';
    };
  }

  clear(): void {
    for (const el of this.pool) {
      for (const a of el.getAnimations()) a.cancel();
      el.style.display = 'none';
    }
    this.recent.clear();
  }
}
