// 对局 HUD：顶栏、对手面板、骰子信息、底栏（SP / 召唤 / 强化）、提示，以及鼠标 / 触屏 / 键盘交互。
import { audio } from '../audio';
import { BERSERK_WAVE, DEATH_WAVE, HEARTS, MAX_PIPS, SUDDEN_DEATH_AFTER } from '../core/balance';
import { DICE, RARITY_COLOR, RARITY_NAME, diceDps } from '../core/diceData';
import { BOSSES, DIFFICULTY_NAME } from '../core/enemyData';
import type { DiceId, Difficulty } from '../core/types';
import type { Battle, BattleEvent, Die, Enemy } from '../game/Battle';
import { BattleView } from '../render/battleView';
import type { Insets } from '../render/stage';
import { clear, fmt, fmtTime, h, pct, setClass, setText } from './dom';
import { glyphImg } from './glyphs';
import { STAT_LABEL, statText } from './statText';

export interface HudActions {
  summon(): void;
  power(index: number): void;
  merge(from: number, to: number): void;
  pause(): void;
  surrender(): void;
  speed(): void;
  /** HUD 占用屏幕的安全区，相机据此摆放 */
  insets(insets: Insets): void;
}

interface PowerBtn {
  root: HTMLButtonElement;
  lv: HTMLElement;
  cost: HTMLElement;
}

const SKILL_TEXT: Record<string, string> = {
  snake: '蛇召唤了小怪',
  silence: '沉默：骰子无法出手与合成',
  knight: '随机骑士：所有骰子变形',
  leon: '莱昂咆哮：骰子 −1 点',
  ix10: '篡改：骰子改为治疗敌人',
  basilisk: '蛇怪召唤了首领',
  gravitor: '引力：骰子将被强制合成',
  nimbus: '云魔：云下敌人受伤减半',
};

export class Hud {
  readonly root: HTMLElement;
  private readonly view: BattleView;
  private readonly actions: HudActions;
  private battle: Battle | null = null;
  private sel = -1;
  private hover = -1;
  private drag: { slot: number; id: number; x: number; y: number; moved: boolean; pointerId: number } | null = null;
  private locked = false;
  private inspectKey = '';
  /** 上次上报安全区时的底栏高度；变化后要重新上报 */
  private barH = 0;

  private readonly topbar: HTMLElement;
  private readonly meHearts: HTMLElement[] = [];
  private readonly oppHearts: HTMLElement[] = [];
  private readonly meWave: HTMLElement;
  private readonly meTime: HTMLElement;
  private readonly oppWave: HTMLElement;
  private readonly speedBtn: HTMLButtonElement;
  private readonly waveBar: HTMLElement;
  private readonly bossBox: HTMLElement;
  private readonly bossName: HTMLElement;
  private readonly bossFill: HTMLElement;
  private readonly bossDesc: HTMLElement;
  private readonly leftPanel: HTMLElement;
  private readonly oppDiff: HTMLElement;
  private readonly oppSp: HTMLElement;
  private readonly oppWave2: HTMLElement;
  private readonly oppDeck: HTMLElement;
  private readonly oppBoss: HTMLElement;
  private readonly oppBossName: HTMLElement;
  private readonly oppBossFill: HTMLElement;
  private readonly logBox: HTMLElement;
  private readonly inspector: HTMLElement;
  private readonly toasts: HTMLElement;
  private readonly tip: HTMLElement;
  private readonly bottombar: HTMLElement;
  private readonly sp: HTMLElement;
  private readonly spGain: HTMLElement;
  private readonly summonBtn: HTMLButtonElement;
  private readonly summonCost: HTMLElement;
  private readonly powers: HTMLElement;
  private powerBtns: PowerBtn[] = [];
  private oppChips: { lv: HTMLElement; type: DiceId }[] = [];

  constructor(parent: HTMLElement, view: BattleView, actions: HudActions) {
    this.view = view;
    this.actions = actions;

    this.root = h('div', 'hud hidden');
    parent.appendChild(this.root);

    // —— 顶栏 ——
    this.topbar = h('div', 'topbar');
    const me = h('div', 'tb-side me');
    me.append(h('span', 'tb-label', '我方'));
    me.append(this.makeHearts(this.meHearts));
    this.meWave = h('span', 'tb-wave', '');
    this.meTime = h('span', 'tb-time', '');
    me.append(this.meWave, this.meTime);

    const center = h('div', 'tb-center');
    this.bossBox = h('div', 'bossbar hidden');
    this.bossName = h('div', 'bossbar-name', '');
    const bossBar = h('div', 'bar');
    this.bossFill = h('i');
    bossBar.append(this.bossFill);
    this.bossDesc = h('div', 'bossbar-desc', '');
    this.bossBox.append(this.bossName, bossBar, this.bossDesc);
    center.append(this.bossBox);

    const opp = h('div', 'tb-side opp');
    this.oppWave = h('span', 'tb-wave', '');
    opp.append(this.oppWave, this.makeHearts(this.oppHearts), h('span', 'tb-label', '对手'));
    this.speedBtn = h('button', 'icon-btn', '1×');
    this.speedBtn.title = '游戏速度';
    this.speedBtn.addEventListener('click', () => {
      this.speedBtn.blur();
      this.actions.speed();
    });
    const pauseBtn = h('button', 'icon-btn', '暂停');
    pauseBtn.title = '暂停（P）';
    pauseBtn.addEventListener('click', () => {
      pauseBtn.blur();
      this.actions.pause();
    });
    const surrenderBtn = h('button', 'icon-btn danger', '投降');
    surrenderBtn.addEventListener('click', () => {
      surrenderBtn.blur();
      this.actions.surrender();
    });
    opp.append(this.speedBtn, pauseBtn, surrenderBtn);

    const progress = h('div', 'wave-progress');
    this.waveBar = h('i');
    progress.append(this.waveBar);
    this.topbar.append(me, center, opp, progress);

    // —— 左侧：对手面板 ——
    this.leftPanel = h('aside', 'side-panel left');
    const oppTitle = h('div', 'panel-title', '对手 · ');
    this.oppDiff = h('span', '', '');
    oppTitle.append(this.oppDiff);
    const row1 = h('div', 'kv');
    this.oppSp = h('b', '', '');
    row1.append(h('span', '', 'SP'), this.oppSp);
    const row2 = h('div', 'kv');
    this.oppWave2 = h('b', '', '');
    row2.append(h('span', '', '波次'), this.oppWave2);
    this.oppDeck = h('div', 'opp-deck');
    this.oppBoss = h('div', 'opp-boss hidden');
    this.oppBossName = h('span', 'name', '');
    const oppBossBar = h('div', 'bar');
    this.oppBossFill = h('i');
    oppBossBar.append(this.oppBossFill);
    this.oppBoss.append(this.oppBossName, oppBossBar);
    this.logBox = h('ul', 'log');
    this.leftPanel.append(oppTitle, row1, row2, this.oppDeck, this.oppBoss, h('div', 'panel-title small', '战况'), this.logBox);

    // —— 右侧：骰子信息 ——
    const rightPanel = h('aside', 'side-panel right');
    this.inspector = h('div', 'inspector');
    const keys = h('ul', 'keys');
    const keyRow = (k: string, text: string): HTMLElement => {
      const li = h('li');
      li.append(h('kbd', '', k), document.createTextNode(' ' + text));
      return li;
    };
    keys.append(
      keyRow('空格', '召唤'),
      keyRow('1–5', '强化对应骰子'),
      h('li', '', '拖拽或点选两枚骰子合成'),
      keyRow('P', '暂停 / 继续'),
      keyRow('Esc / 右键', '取消选择'),
    );
    rightPanel.append(h('div', 'panel-title', '骰子信息'), this.inspector, h('div', 'panel-title small', '操作'), keys);

    this.toasts = h('div', 'toasts');
    this.tip = h('div', 'drag-tip hidden');

    // —— 底栏 ——
    this.bottombar = h('div', 'bottombar');
    const spBox = h('div', 'sp-box');
    this.sp = h('b', '', '0');
    this.spGain = h('span', 'sp-gain', '');
    spBox.append(h('span', 'sp-label', 'SP'), this.sp, this.spGain);
    this.summonBtn = h('button', 'btn summon');
    this.summonCost = h('b', '', '');
    const summonKey = h('kbd', '', '空格');
    this.summonBtn.append(h('span', '', '召唤'), this.summonCost, summonKey);
    this.summonBtn.addEventListener('click', () => {
      this.summonBtn.blur();
      this.actions.summon();
    });
    this.powers = h('div', 'powers');
    this.bottombar.append(spBox, this.summonBtn, this.powers);

    this.root.append(this.topbar, this.leftPanel, rightPanel, this.toasts, this.tip, this.bottombar);

    const canvas = view.canvas;
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    canvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if (this.sel >= 0 || this.drag) this.cancel();
    });
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('resize', () => this.reportInsets());
  }

  private makeHearts(items: HTMLElement[]): HTMLElement {
    const box = h('span', 'hearts');
    for (let i = 0; i < HEARTS; i++) {
      const it = h('i', 'heart', '♥');
      items.push(it);
      box.append(it);
    }
    return box;
  }

  private setHearts(items: HTMLElement[], n: number): void {
    for (let i = 0; i < items.length; i++) setClass(items[i], 'off', i >= n);
  }

  // ———————————————————————— 生命周期 ————————————————————————

  attach(battle: Battle, difficulty: Difficulty, speed: number): void {
    this.battle = battle;
    this.sel = -1;
    this.hover = -1;
    this.drag = null;
    this.locked = false;
    this.inspectKey = '';
    this.root.classList.remove('hidden');
    clear(this.toasts);
    clear(this.logBox);
    clear(this.powers);
    clear(this.oppDeck);
    this.powerBtns = [];
    this.oppChips = [];
    setText(this.oppDiff, DIFFICULTY_NAME[difficulty]);
    setText(this.speedBtn, speed + '×');

    const me = battle.sides[0];
    me.deck.forEach((id, i) => {
      const btn = h('button', 'power');
      btn.style.setProperty('--dice', DICE[id].color);
      btn.title = DICE[id].name + '：' + DICE[id].desc;
      const lv = h('span', 'p-lv', '');
      const cost = h('b', 'p-cost', '');
      btn.append(glyphImg(id, DICE[id].color, 'glyph'), h('span', 'p-name', DICE[id].name), lv, cost, h('kbd', '', String(i + 1)));
      btn.addEventListener('click', () => {
        btn.blur();
        this.actions.power(i);
      });
      this.powers.append(btn);
      this.powerBtns.push({ root: btn, lv, cost });
    });

    for (const id of battle.sides[1].deck) {
      const chip = h('span', 'chip');
      chip.style.setProperty('--dice', DICE[id].color);
      const lv = h('i', '', '');
      chip.append(glyphImg(id, DICE[id].color, 'glyph'), h('span', '', DICE[id].name), lv);
      this.oppDeck.append(chip);
      this.oppChips.push({ lv, type: id });
    }
    // 先填一遍文字再量尺寸，否则底栏还没撑开，安全区会偏小
    this.update();
    this.barH = this.bottombar.offsetHeight;
    this.reportInsets();
  }

  detach(): void {
    this.battle = null;
    this.root.classList.add('hidden');
    this.view.clearMarks();
    this.tip.classList.add('hidden');
    this.reportInsets();
  }

  setLocked(locked: boolean): void {
    this.locked = locked;
    if (locked) this.cancel();
  }

  setSpeed(speed: number): void {
    setText(this.speedBtn, speed + '×');
  }

  private reportInsets(): void {
    if (this.root.classList.contains('hidden')) {
      this.actions.insets({ top: 0, right: 0, bottom: 0, left: 0 });
      return;
    }
    // 用真实包围盒而不是 offsetHeight：底栏里的按钮可能比容器高，文字填满后高度也会变
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = this.leftPanel.offsetWidth ? this.leftPanel.getBoundingClientRect().right : 0;
    const rightEl = this.root.querySelector('.side-panel.right') as HTMLElement | null;
    const right = rightEl && rightEl.offsetWidth ? vw - rightEl.getBoundingClientRect().left : 0;
    this.actions.insets({
      top: Math.round(this.topbar.getBoundingClientRect().bottom) + 8,
      bottom: Math.round(vh - this.bottombar.getBoundingClientRect().top) + 10,
      left: left ? Math.round(left) + 14 : 0,
      right: right ? Math.round(right) + 14 : 0,
    });
  }

  // ———————————————————————— 每帧刷新 ————————————————————————

  update(): void {
    const b = this.battle;
    if (!b) return;
    const barH = this.bottombar.offsetHeight;
    if (barH !== this.barH) {
      this.barH = barH;
      this.reportInsets();
    }
    const me = b.sides[0];
    const opp = b.sides[1];

    this.setHearts(this.meHearts, me.hearts);
    this.setHearts(this.oppHearts, opp.hearts);
    setText(this.sp, fmt(me.sp));

    const cost = b.summonCost(0);
    setText(this.summonCost, fmt(cost));
    const can = b.canSummon(0);
    if (this.summonBtn.disabled === can) this.summonBtn.disabled = !can;
    setClass(this.summonBtn, 'full', b.emptySlots(0) === 0);

    for (let i = 0; i < this.powerBtns.length; i++) {
      const id = me.deck[i];
      const btn = this.powerBtns[i];
      const pc = b.powerCost(0, id);
      setText(btn.lv, 'Lv' + (me.levels[id] ?? 1));
      setText(btn.cost, pc === null ? '满级' : fmt(pc));
      const disabled = pc === null || me.sp < pc || b.winner !== null;
      if (btn.root.disabled !== disabled) btn.root.disabled = disabled;
      setClass(btn.root, 'maxed', pc === null);
    }

    const w = me.wave;
    setText(this.meWave, '第 ' + w.wave + ' 波 · ' + (w.phase === 'boss' ? '首领阶段' : '小怪阶段'));
    setText(this.meTime, w.phase === 'mob' ? fmtTime(w.duration - w.t) : '');
    const ratio = w.phase === 'mob' ? Math.min(1, w.t / w.duration) : 1;
    this.waveBar.style.width = (ratio * 100).toFixed(1) + '%';
    setClass(this.waveBar, 'boss', w.phase === 'boss');

    const boss = this.mainBoss(b, 0);
    setClass(this.bossBox, 'hidden', !boss);
    if (boss && boss.boss) {
      setText(this.bossName, '首领 · ' + BOSSES[boss.boss].name + (boss.berserk ? ' · 狂暴' : ''));
      setText(this.bossDesc, BOSSES[boss.boss].desc);
      this.bossFill.style.width = (Math.max(0, boss.hp / boss.maxHp) * 100).toFixed(1) + '%';
    }

    setText(this.oppWave, '第 ' + opp.wave.wave + ' 波');
    setText(this.oppSp, fmt(opp.sp));
    setText(this.oppWave2, opp.wave.wave + ' · ' + (opp.wave.phase === 'boss' ? '首领' : '小怪'));
    for (const chip of this.oppChips) setText(chip.lv, 'Lv' + (opp.levels[chip.type] ?? 1));
    const ob = this.mainBoss(b, 1);
    setClass(this.oppBoss, 'hidden', !ob);
    if (ob && ob.boss) {
      setText(this.oppBossName, '首领 · ' + BOSSES[ob.boss].name);
      this.oppBossFill.style.width = (Math.max(0, ob.hp / ob.maxHp) * 100).toFixed(1) + '%';
    }

    this.refreshMarks(b);
    this.refreshInspector(b);
  }

  private mainBoss(b: Battle, side: number): Enemy | null {
    for (const e of b.enemies) {
      if (e.side === side && e.kind === 'boss' && !e.dead && !e.mini) return e;
    }
    return null;
  }

  private refreshMarks(b: Battle): void {
    const board = b.sides[0].board;
    if (this.sel >= 0 && !board[this.sel]) this.sel = -1;
    const dragging = this.drag !== null && this.drag.moved;
    for (let i = 0; i < board.length; i++) {
      if (this.sel < 0) {
        this.view.setMark(i, 'none');
      } else if (i === this.sel) {
        this.view.setMark(i, 'selected');
      } else if (b.canMerge(0, this.sel, i)) {
        this.view.setMark(i, dragging && this.hover === i ? 'hover' : 'valid');
      } else if (dragging && this.hover === i && board[i]) {
        this.view.setMark(i, 'invalid');
      } else {
        this.view.setMark(i, 'none');
      }
    }
  }

  private refreshInspector(b: Battle): void {
    const slot = this.hover >= 0 && b.sides[0].board[this.hover] ? this.hover : this.sel;
    const d = slot >= 0 ? b.sides[0].board[slot] : null;
    if (!d) {
      if (this.inspectKey !== '') {
        this.inspectKey = '';
        clear(this.inspector);
        this.inspector.classList.add('empty');
        this.inspector.append('把鼠标移到骰子上，或点选一枚骰子查看详情。');
      }
      return;
    }
    const s = b.sides[0];
    const key = [slot, d.id, d.type, d.pips, s.levels[d.type], d.silence > 0 ? 1 : 0, d.hacked ? 1 : 0, d.gravity > 0 ? 1 : 0, s.light[slot].toFixed(3), s.hell[slot].toFixed(4), s.gear[slot]].join(':');
    if (key === this.inspectKey) return;
    this.inspectKey = key;
    const def = DICE[d.type];
    clear(this.inspector);
    this.inspector.classList.remove('empty');

    const head = h('div', 'ins-head');
    head.append(glyphImg(d.type, def.color, 'glyph big'));
    const title = h('div', 'ins-title');
    const name = h('div', 'ins-name', def.name);
    name.style.color = def.color;
    const sub = h('div', 'ins-sub');
    const rar = h('span', 'rar', RARITY_NAME[def.rarity]);
    rar.style.color = RARITY_COLOR[def.rarity];
    sub.append(rar, document.createTextNode(' · ' + d.pips + ' 点 · Lv' + (s.levels[d.type] ?? 1) + ' · ' + s.classes[d.type] + ' 阶'));
    title.append(name, sub);
    head.append(title);
    this.inspector.append(head, h('p', 'ins-desc', def.desc));

    const ul = h('ul', 'ins-stats');
    const cls = s.classes[d.type];
    const lv = s.levels[d.type] ?? 1;
    for (const k of Object.keys(def.stats)) {
      const li = h('li');
      li.append(h('span', '', STAT_LABEL[k] ?? k), h('b', '', statText(k, b.statOf(0, d.type, k))));
      ul.append(li);
    }
    const dps = diceDps(def, cls, lv, d.pips);
    if (dps > 0) {
      const li = h('li', 'sum');
      li.append(h('span', '', '每秒伤害'), h('b', '', fmt(dps)));
      ul.append(li);
    }
    if (s.light[slot] > 0) {
      const li = h('li', 'buff');
      li.append(h('span', '', '光耀加成'), h('b', '', '攻速 +' + pct(s.light[slot], 1)));
      ul.append(li);
    }
    if (s.hell[slot] > 0) {
      const li = h('li', 'buff');
      li.append(h('span', '', '地狱加成'), h('b', '', '即死 ' + pct(s.hell[slot], 2)));
      ul.append(li);
    }
    if (d.type === 'gear' && s.gear[slot] > 1) {
      const li = h('li', 'buff');
      li.append(h('span', '', '相连齿轮'), h('b', '', s.gear[slot] + ' 枚'));
      ul.append(li);
    }
    this.inspector.append(ul);

    const states: string[] = [];
    if (d.silence > 0) states.push('沉默 ' + d.silence.toFixed(1) + ' 秒');
    if (d.hacked) states.push('被篡改：攻击改为治疗');
    if (d.gravity > 0) states.push('引力标记 ' + d.gravity.toFixed(1) + ' 秒');
    if (d.pips >= MAX_PIPS) states.push('已满 7 点');
    if (states.length) this.inspector.append(h('div', 'ins-state', states.join('　')));
  }

  // ———————————————————————— 提示 ————————————————————————

  toast(text: string, kind = 'info'): void {
    const el = h('div', 'toast ' + kind, text);
    this.toasts.append(el);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild?.remove();
    window.setTimeout(() => el.remove(), 2600);
  }

  log(text: string): void {
    const li = h('li', '', text);
    this.logBox.append(li);
    while (this.logBox.children.length > 5) this.logBox.firstElementChild?.remove();
  }

  private gain(amount: number): void {
    this.spGain.textContent = '+' + fmt(amount);
    for (const a of this.spGain.getAnimations()) a.cancel();
    this.spGain.animate(
      [
        { transform: 'translateY(6px)', opacity: 0 },
        { transform: 'translateY(-4px)', opacity: 1, offset: 0.25 },
        { transform: 'translateY(-14px)', opacity: 0 },
      ],
      { duration: 700, easing: 'ease-out' },
    );
  }

  // ———————————————————————— 对局事件 ————————————————————————

  onEvent(e: BattleEvent): void {
    switch (e.t) {
      case 'wave':
        if (e.side !== 0) break;
        if (e.phase === 'boss') {
          this.toast('首领来袭', 'warn');
        } else if (e.wave > SUDDEN_DEATH_AFTER) {
          this.toast('第 ' + e.wave + ' 波 · 终局', 'warn');
        } else if (e.wave === DEATH_WAVE) {
          this.toast('第 ' + e.wave + ' 波 · 死亡波：敌人更快更硬', 'warn');
        } else if (e.wave === BERSERK_WAVE) {
          this.toast('第 ' + e.wave + ' 波 · 狂暴：首领强化', 'warn');
        } else {
          this.toast('第 ' + e.wave + ' 波');
        }
        break;
      case 'spawn':
        if (e.kind === 'boss' && e.boss) {
          const name = BOSSES[e.boss].name;
          if (e.side === 0) this.toast('首领：' + name, 'boss');
          else this.log('对手的首领：' + name);
        }
        break;
      case 'bossSkill': {
        const text = SKILL_TEXT[e.boss];
        if (!text) break;
        if (e.side === 0) this.toast(text, 'warn');
        else this.log('对手的' + (e.boss === 'assassin' ? '刺客' : BOSSES[e.boss].name) + '：' + text);
        break;
      }
      case 'meteor':
        if (e.side === 0) this.toast('陨石锁定！' + e.delay + ' 秒后落下', 'warn');
        break;
      case 'destroy':
        if (e.side !== 0) break;
        if (e.why === 'meteor') this.toast('陨石摧毁了一枚骰子', 'danger');
        else if (e.why === 'roar') this.toast('咆哮摧毁了 1 点骰', 'danger');
        else if (e.why === 'assassin') this.toast('对手的刺客摧毁了我方骰子', 'danger');
        break;
      case 'transform':
        if (e.side === 0 && e.why === 'knight') this.toast('随机骑士：所有骰子变形', 'warn');
        break;
      case 'power':
        if (e.side === 0) this.toast('强化：' + DICE[e.die].name + ' Lv' + e.level, 'good');
        break;
      case 'leak':
        if (e.side === 0) this.toast('漏怪 −' + e.cost + ' 心', 'danger');
        else this.log('对手漏怪 −' + e.cost + ' 心');
        break;
      case 'sp':
        if (e.side === 0 && (e.why === 'mine' || e.why === 'sacrifice' || e.why === 'absorb')) this.gain(e.amount);
        break;
      case 'toast':
        this.toast(e.text, 'warn');
        break;
      default:
        break;
    }
  }

  // ———————————————————————— 交互 ————————————————————————

  private cancel(): void {
    if (this.drag) {
      const v = this.view.dieAt(this.drag.slot);
      if (v && v.id === this.drag.id) this.view.release(v);
      this.drag = null;
    }
    this.sel = -1;
    this.tip.classList.add('hidden');
  }

  private showTip(x: number, y: number, text: string, bad: boolean): void {
    this.tip.textContent = text;
    this.tip.classList.remove('hidden');
    this.tip.classList.toggle('bad', bad);
    this.tip.style.left = x + 14 + 'px';
    this.tip.style.top = y - 34 + 'px';
  }

  private mergeTip(b: Battle, from: number, to: number): { text: string; ok: boolean } {
    const board = b.sides[0].board;
    const a = board[from];
    const c = board[to];
    if (!a || !c) return { text: '', ok: false };
    if (!b.canMerge(0, from, to)) {
      if (a.silence > 0 || c.silence > 0) return { text: '被沉默的骰子不能合成', ok: false };
      if (a.pips >= MAX_PIPS) return { text: '7 点已是上限', ok: false };
      if (a.pips !== c.pips) return { text: '点数不同，不能合成', ok: false };
      return { text: '类型不同，不能合成', ok: false };
    }
    const pips = a.pips + 1;
    let text = '合成 → 随机骰子 · ' + pips + ' 点';
    if ((a.type === 'joker' || c.type === 'joker') && a.type !== c.type) {
      const other = a.type === 'joker' ? c : a;
      text = '小丑 → ' + DICE[other.type].name + ' · ' + pips + ' 点';
    }
    const extra: string[] = [];
    let sac = 0;
    if (a.type === 'sacrifice') sac += a.pips;
    if (c.type === 'sacrifice') sac += c.pips;
    if (sac > 0) extra.push('牺牲返还 ' + b.statOf(0, 'sacrifice', 'sacSp') * sac + ' SP');
    if (a.type === 'summoner' || c.type === 'summoner') extra.push('额外召唤 1 枚');
    if (a.type === 'assassin' || c.type === 'assassin') extra.push('对手骰子 −1 点');
    if (extra.length) text += '（' + extra.join('，') + '）';
    return { text, ok: true };
  }

  private readonly onDown = (ev: PointerEvent): void => {
    audio.unlock();
    const b = this.battle;
    if (!b || this.locked) return;
    if (ev.button === 2) {
      this.cancel();
      return;
    }
    if (ev.button !== 0) return;
    const slot = this.view.pickSlot(ev.clientX, ev.clientY);
    if (slot < 0 || !b.sides[0].board[slot]) {
      this.cancel();
      return;
    }
    const die = b.sides[0].board[slot] as Die;
    this.drag = { slot, id: die.id, x: ev.clientX, y: ev.clientY, moved: false, pointerId: ev.pointerId };
    try {
      this.view.canvas.setPointerCapture(ev.pointerId);
    } catch {
      // 某些环境下无法捕获指针，不影响点选
    }
  };

  private readonly onMove = (ev: PointerEvent): void => {
    const b = this.battle;
    if (!b) return;
    const slot = this.view.pickSlot(ev.clientX, ev.clientY);
    this.hover = slot;
    const d = this.drag;
    if (!d || this.locked) return;
    if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 8) {
      d.moved = true;
      this.sel = d.slot;
      audio.play('click', { volume: 0.5 });
    }
    if (!d.moved) return;
    const v = this.view.dieAt(d.slot);
    if (v && v.id === d.id) this.view.drag(v, ev.clientX, ev.clientY);
    if (slot >= 0 && slot !== d.slot && b.sides[0].board[slot]) {
      const tip = this.mergeTip(b, d.slot, slot);
      this.showTip(ev.clientX, ev.clientY, tip.text, !tip.ok);
    } else {
      this.showTip(ev.clientX, ev.clientY, '拖到同类型、同点数的骰子上合成', false);
    }
  };

  private readonly onUp = (ev: PointerEvent): void => {
    const d = this.drag;
    this.drag = null;
    const b = this.battle;
    if (!d || !b) return;
    try {
      this.view.canvas.releasePointerCapture(d.pointerId);
    } catch {
      // 已释放
    }
    this.tip.classList.add('hidden');
    if (this.locked) return;
    const slot = this.view.pickSlot(ev.clientX, ev.clientY);
    if (d.moved) {
      const v = this.view.dieAt(d.slot);
      if (v && v.id === d.id) this.view.release(v);
      if (slot >= 0 && slot !== d.slot && b.canMerge(0, d.slot, slot)) this.actions.merge(d.slot, slot);
      else if (slot >= 0 && slot !== d.slot && b.sides[0].board[slot]) audio.play('error', { volume: 0.6 });
      this.sel = -1;
      return;
    }
    // 点选：再点一次取消；已选中的骰子点到可合成目标则合成
    if (this.sel === d.slot) {
      this.sel = -1;
    } else if (this.sel >= 0 && b.canMerge(0, this.sel, d.slot)) {
      this.actions.merge(this.sel, d.slot);
      this.sel = -1;
    } else {
      this.sel = d.slot;
      audio.play('click', { volume: 0.5 });
    }
  };

  private readonly onCancel = (): void => {
    this.cancel();
  };

  private readonly onKey = (ev: KeyboardEvent): void => {
    const b = this.battle;
    if (!b || ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    // P 在暂停弹层打开时也能继续游戏
    if (ev.code === 'KeyP') {
      this.actions.pause();
      return;
    }
    if (this.locked) return;
    if (ev.code === 'Space') {
      ev.preventDefault();
      this.actions.summon();
    } else if (ev.code === 'Escape') {
      if (this.sel >= 0) this.cancel();
      else this.actions.pause();
    } else {
      const m = /^(?:Digit|Numpad)([1-5])$/.exec(ev.code);
      if (m) this.actions.power(Number(m[1]) - 1);
    }
  };
}
