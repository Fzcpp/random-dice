// 对局 HUD：顶栏、对手面板、骰子信息、底栏（SP / 召唤 / 强化）、提示，以及鼠标 / 触屏 / 键盘交互。
import { audio } from '../audio';
import { BERSERK_WAVE, DEATH_WAVE, HEARTS, MAX_PIPS, NUKE_RADIUS, SUDDEN_DEATH_AFTER, TYPHOON_PHASE_DIV } from '../core/balance';
import { DICE, RARITY_COLOR, RARITY_NAME, diceDps } from '../core/diceData';
import { BOSSES, DIFFICULTY_NAME } from '../core/enemyData';
import { SIDE_HEX, STATUS_HEX } from '../core/palette';
import { BIG_ATOM_SPEED, traitOf } from '../core/traitData';
import type { DiceId, Difficulty } from '../core/types';
import type { Battle, BattleEvent, Die, Enemy } from '../game/Battle';
import { slotPathReach } from '../game/path';
import { BattleView } from '../render/battleView';
import type { Insets } from '../render/stage';
import { clear, fmt, fmtTime, h, pct, setClass, setText } from './dom';
import { glyphImg } from './glyphs';
import { ICON_COLOR, IconName, iconImg } from './icons';
import { STAT_LABEL, statText } from './statText';

export interface HudActions {
  summon(): void;
  power(index: number): void;
  merge(from: number, to: number): void;
  /** 烈焰：把熄灭的烈焰拖到燃烧的烈焰上重燃 */
  rekindle(from: number, to: number): void;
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

/** 骰子状态行前缀 → 状态图标（ART.md 6.2） */
const STATE_ICON: { key: string; icon: IconName }[] = [
  { key: '噤声', icon: 'cross' },
  { key: '泡泡', icon: 'droplet' },
  { key: '沙云', icon: 'cloud' },
  { key: '狂怒', icon: 'fire' },
  { key: '护盾', icon: 'shield' },
];

const SKILL_TEXT: Record<string, string> = {
  snake: '蛇召唤了小怪',
  silence: '沉默：骰子无法出手与合成（骰子显示为噤声）',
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
  private readonly speedLabel: HTMLElement;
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
    me.append(h('span', 'tb-label me', '我方'));
    me.append(this.makeHearts(this.meHearts));
    this.meWave = h('span', 'tb-wave-text', '');
    this.meTime = h('span', 'tb-time', '');
    me.append(this.waveBox(this.meWave, SIDE_HEX[0]), this.meTime);

    const center = h('div', 'tb-center');
    this.bossBox = h('div', 'bossbar hidden');
    this.bossName = h('span', 'boss-name-text', '');
    const bossNameBox = h('div', 'bossbar-name');
    bossNameBox.append(iconImg('boss', STATUS_HEX.danger, 15, 'icon'), this.bossName);
    const bossBar = h('div', 'bar');
    this.bossFill = h('i');
    bossBar.append(this.bossFill);
    this.bossDesc = h('div', 'bossbar-desc', '');
    this.bossBox.append(bossNameBox, bossBar, this.bossDesc);
    center.append(this.bossBox);

    const opp = h('div', 'tb-side opp');
    this.oppWave = h('span', 'tb-wave-text', '');
    opp.append(this.waveBox(this.oppWave, SIDE_HEX[1]), this.makeHearts(this.oppHearts), h('span', 'tb-label opp', '对手'));
    this.speedBtn = h('button', 'icon-btn');
    this.speedLabel = h('span', '', '1×');
    this.speedBtn.append(iconImg('speed', SIDE_HEX[0], 15, 'icon'), this.speedLabel);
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
    const oppSpLabel = h('span', 'op-label');
    oppSpLabel.append(iconImg('sp', SIDE_HEX[1], 14, 'icon'));
    row1.append(oppSpLabel, this.oppSp);
    const row2 = h('div', 'kv');
    this.oppWave2 = h('b', '', '');
    row2.append(h('span', '', '波次'), this.oppWave2);
    this.oppDeck = h('div', 'opp-deck');
    this.oppBoss = h('div', 'opp-boss hidden');
    this.oppBossName = h('span', 'name', '');
    const oppBossNameBox = h('div', 'opp-boss-name');
    oppBossNameBox.append(iconImg('boss', STATUS_HEX.danger, 13, 'icon'), this.oppBossName);
    const oppBossBar = h('div', 'bar');
    this.oppBossFill = h('i');
    oppBossBar.append(this.oppBossFill);
    this.oppBoss.append(oppBossNameBox, oppBossBar);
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
    const spLabel = h('span', 'sp-label');
    const spIcon = iconImg('sp', SIDE_HEX[0], 16, 'icon');
    spIcon.alt = 'SP';
    spLabel.append(spIcon);
    spBox.append(spLabel, this.sp, this.spGain);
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
      const it = h('i', 'heart');
      it.append(iconImg('heart', STATUS_HEX.danger, 19, 'icon'));
      items.push(it);
      box.append(it);
    }
    return box;
  }

  private setHearts(items: HTMLElement[], n: number): void {
    for (let i = 0; i < items.length; i++) setClass(items[i], 'off', i >= n);
  }

  /** 波次：图标 + 文本 */
  private waveBox(text: HTMLElement, color: string): HTMLElement {
    const box = h('span', 'tb-wave');
    box.append(iconImg('wave', color, 15, 'icon'), text);
    return box;
  }

  /** 数值变化时滚动 0.25 秒（CSS .roll） */
  private setRolling(el: HTMLElement, text: string): void {
    if (el.textContent === text) return;
    el.textContent = text;
    el.classList.remove('roll');
    void el.offsetWidth;
    el.classList.add('roll');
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
    setText(this.speedLabel, speed + '×');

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
    setText(this.speedLabel, speed + '×');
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
    this.setRolling(this.sp, fmt(me.sp));

    const cost = b.summonCost(0);
    this.setRolling(this.summonCost, fmt(cost));
    const can = b.canSummon(0);
    if (this.summonBtn.disabled === can) this.summonBtn.disabled = !can;
    setClass(this.summonBtn, 'full', b.emptySlots(0) === 0);

    for (let i = 0; i < this.powerBtns.length; i++) {
      const id = me.deck[i];
      const btn = this.powerBtns[i];
      if (id === 'landmine') {
        // 地雷：强化按钮改为切换「安装 / 移动」模式（免费、即时）
        setText(btn.lv, me.mineMove ? '移动模式' : '安装模式');
        setText(btn.cost, '切换');
        const off = b.winner !== null;
        if (btn.root.disabled !== off) btn.root.disabled = off;
        setClass(btn.root, 'maxed', false);
        setClass(btn.root, 'moving', me.mineMove);
        continue;
      }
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
      } else if (b.canRekindle(0, this.sel, i)) {
        this.view.setMark(i, dragging && this.hover === i ? 'hover' : 'rekindle');
      } else if (dragging && this.hover === i && board[i]) {
        this.view.setMark(i, 'invalid');
      } else {
        this.view.setMark(i, 'none');
      }
    }
    // 剑刃：显示近战范围圈
    const focus = this.hover >= 0 && board[this.hover] ? this.hover : this.sel;
    const fd = focus >= 0 ? board[focus] : null;
    if (fd && fd.type === 'sword') this.view.setRange(focus, b.statOf(0, 'sword', 'range'), DICE.sword.color);
    else this.view.setRange(-1, 0, '');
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
    const sh = d.type === 'shield' ? b.shields.find((x) => x.dieId === d.id) : undefined;
    const key = [slot, d.id, d.type, d.pips, s.levels[d.type], d.silence > 0 ? 1 : 0, d.hacked ? 1 : 0, d.gravity > 0 ? 1 : 0, s.light[slot].toFixed(3), s.hell[slot].toFixed(4), s.gear[slot], d.bubbles, d.phase, d.phase > 0 ? Math.ceil(d.phaseT) : 0, s.mineMove ? 1 : 0, d.factoryT > 0 ? Math.ceil(d.factoryT) : 0, d.rage, d.type === 'shield' ? Math.ceil(d.cycle) : 0, sh ? Math.ceil(sh.t) : 0].join(':');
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
      li.append(h('span', '', d.type === 'sword' ? '每秒伤害（范围内）' : '每秒伤害'), h('b', '', fmt(dps)));
      ul.append(li);
    }
    if (s.light[slot] > 0) {
      const li = h('li', 'buff');
      // 重击的间隔固定，光耀改为加伤害
      const toDmg = d.type === 'smite';
      li.append(h('span', '', toDmg ? '光耀转伤害' : '光耀加成'), h('b', '', (toDmg ? '伤害 +' : '攻速 +') + pct(s.light[slot], 1)));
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
    if (d.type === 'hell' && s.deadly > 0) {
      const li = h('li', 'buff');
      li.append(h('span', '', '致命地带'), h('b', '', '即死 ' + pct(s.deadly, 2)));
      ul.append(li);
    }
    this.inspector.append(ul);

    const states: string[] = [];
    const trait = traitOf(d.type);
    if (trait && b.traitOn(0, d.type)) states.push('特性「' + trait.name + '」');
    if (d.silence > 0) states.push('噤声 ' + d.silence.toFixed(1) + ' 秒');
    if (d.hacked) states.push('被篡改：攻击改为治疗');
    if (d.gravity > 0) states.push('引力标记 ' + d.gravity.toFixed(1) + ' 秒');
    if (d.copyT > 0) states.push('形状记忆 ' + d.copyT.toFixed(1) + ' 秒后变回小丑');
    if (d.copyLock > 0) states.push('复制冷却 ' + d.copyLock.toFixed(1) + ' 秒');
    if (d.bubbles > 0) states.push('泡泡 ×' + d.bubbles + '（暴击 +' + pct(b.statOf(0, 'bubble', 'bubbleCrit') * d.bubbles, 1) + '，可抵消 ' + d.bubbles + ' 次负面技能）');
    if (d.type === 'typhoon' && d.phase > 0) states.push((d.phase >= 2 ? '二阶段：必定暴击' : '一阶段：攻速 ×' + TYPHOON_PHASE_DIV) + '，剩 ' + Math.ceil(d.phaseT) + ' 秒');
    if (d.type === 'landmine') {
      states.push(s.mineMove ? '移动模式：工厂向入口移动，碰到怪物即爆炸' : '安装模式：工厂每 ' + b.statOf(0, 'landmine', 'layCd').toFixed(0) + ' 秒埋一颗地雷');
      if (!s.mineMove && d.factoryT > 0) states.push('工厂安装中，剩 ' + Math.ceil(d.factoryT) + ' 秒');
    }
    if (d.type === 'sand' && trait && b.traitOn(0, 'sand')) states.push('沙云骰：不铺流沙，改为在对手最前面的怪物附近放沙云');
    if (d.type === 'rage' && d.rage > 0) states.push('狂怒 ' + d.rage + ' 层（伤害 +' + pct(b.statOf(0, 'rage', 'rageDmg') * d.rage, 1) + '）');
    if (d.type === 'shield') {
      if (sh) states.push('护盾已立起，剩 ' + Math.ceil(sh.t) + ' 秒');
      else states.push('冷却中，' + Math.max(1, Math.ceil(d.cycle)) + ' 秒后立起');
    }
    if (d.type === 'atomic') {
      const big = b.traitOn(0, 'atomic');
      const period = b.statOf(0, 'atomic', 'orbit') / (big ? BIG_ATOM_SPEED : 1);
      states.push('原子 ×' + d.pips + '，每 ' + period.toFixed(1) + ' 秒一圈' + (big ? '（大原子：半径 +35%、转速 −20%）' : ''));
    }
    if (d.pips >= MAX_PIPS) states.push('已满 7 点');
    if (d.type === 'sword' && slotPathReach(slot) > b.statOf(0, 'sword', 'range')) states.push('位置太靠里：打不到路径');
    if (states.length) {
      const box = h('div', 'ins-state');
      for (let i = 0; i < states.length; i++) {
        const text = states[i];
        if (i > 0) box.append(document.createTextNode('　'));
        const icon = STATE_ICON.find((s) => text.startsWith(s.key));
        if (icon) box.append(iconImg(icon.icon, ICON_COLOR[icon.icon], 13, 'icon'));
        box.append(document.createTextNode(text));
      }
      this.inspector.append(box);
    }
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
        else this.log('对手的' + BOSSES[e.boss].name + '：' + text);
        break;
      }
      case 'assassinate': {
        const at = '（' + (Math.floor(e.slot / 5) + 1) + ' 行 ' + ((e.slot % 5) + 1) + ' 列）';
        if (e.side === 0) this.toast('对手的刺客暗杀' + at + '，' + e.delay.toFixed(1) + ' 秒后命中', 'warn');
        else this.log('刺客暗杀对手' + at);
        break;
      }
      case 'assassinHit':
        if (e.side === 0) this.log('暗杀命中了我方骰子');
        break;
      case 'assassinMiss':
        if (e.side === 0) this.toast('对手的暗杀落空', 'good');
        else this.log('暗杀落空');
        break;
      case 'meteor':
        if (e.side === 0) this.toast('陨石锁定！' + e.delay + ' 秒后落下', 'warn');
        break;
      case 'destroy':
        if (e.side !== 0) break;
        if (e.why === 'meteor') this.toast('陨石摧毁了一枚骰子', 'danger');
        else if (e.why === 'roar') this.toast('咆哮摧毁了 1 点骰', 'danger');
        else if (e.why === 'assassin') this.toast('对手的刺客摧毁了我方骰子', 'danger');
        else if (e.why === 'ritual') this.toast('召唤仪式：召唤师耗尽消散', 'warn');
        break;
      case 'transform':
        if (e.side !== 0) break;
        if (e.why === 'knight') this.toast('随机骑士：所有骰子变形', 'warn');
        else if (e.why === 'shape') this.toast('形状记忆：变回小丑', 'warn');
        break;
      case 'exhaust':
        if (e.side === 0) this.toast('对手的耗尽：我方 ' + e.slots.length + ' 枚骰子攻速大减', 'warn');
        else this.log('耗尽命中对手 ' + e.slots.length + ' 枚骰子');
        break;
      case 'berserk':
        if (e.side === 0) this.toast('狂战士爆发 ' + e.dur.toFixed(1) + ' 秒', 'good');
        else this.log('对手的狂战士爆发');
        break;
      case 'barrier':
        if (e.side === 0) this.toast('屏障挡下了首领技能', 'good');
        else this.log('对手的屏障挡下了对手首领的技能');
        break;
      case 'bounty':
        if (e.side === 0) this.log('赏金标记了对手 ' + e.slots.length + ' 枚骰子');
        else this.toast('对手的赏金标记了我方 ' + e.slots.length + ' 枚骰子', 'warn');
        break;
      case 'bountyCollect':
        // e.side 是点数变化的那枚骰子所在的一侧，SP 归另一侧
        if (e.side !== 0) this.gain(e.value);
        break;
      case 'extinguish':
        if (e.side === 0) this.toast('烈焰熄灭了：把它拖到另一枚燃烧的烈焰上可以重燃', 'warn');
        else this.log('对手的一枚烈焰熄灭了');
        break;
      case 'rekindle':
        if (e.side === 0) this.log('重燃了一枚烈焰');
        break;
      case 'healField': {
        // 治疗的是对手场上的怪物：对手更难清场，对合并的一方有利
        const pct = Math.round(e.pct * 1000) / 10;
        if (e.side === 0) this.toast('治疗：对手场上 ' + e.count + ' 只怪物回复 ' + pct + '% 生命', 'good');
        else if (e.count > 0) this.toast('对手的治疗：我方场上 ' + e.count + ' 只怪物回复 ' + pct + '% 生命', 'warn');
        break;
      }
      case 'silence':
        // e.side 是被噤声的一方
        if (e.side === 0) this.toast('对手的噤声：我方 ' + e.slots.length + ' 枚骰子停止行动 ' + e.dur.toFixed(1) + ' 秒', 'warn');
        else this.log('噤声命中对手 ' + e.slots.length + ' 枚骰子');
        break;
      case 'royal':
        if (e.side === 0) this.toast('对手的王室：我方 ' + e.slots.length + ' 枚骰子被改造', 'warn');
        else this.log('王室改造了对手 ' + e.slots.length + ' 枚骰子');
        break;
      case 'combo':
        if (e.side === 0) this.log('连击 ×' + e.count);
        break;
      case 'release':
        if (e.to === 0) this.toast('对手放出 ' + e.count + ' 只被传送的敌人', 'warn');
        else if (e.side === 0) this.log('传送的 ' + e.count + ' 只敌人送到了对手场地');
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
      case 'nuke':
        // e.side 是投弹方：核弹炸的是自己场上的怪物
        if (e.side === 0) this.log((e.mini ? '小型核弹' : '核弹') + '：清掉我方场上 ' + e.kills + ' 只怪物');
        else this.log('对手的' + (e.mini ? '小型核弹' : '核弹') + '：清掉对手场上 ' + e.kills + ' 只怪物');
        break;
      case 'bubble':
        if (e.side === 0) this.log(e.why === 'spread' ? '泡泡扩散：周围 ' + e.slots.length + ' 枚骰子各一层' : '泡泡：' + e.slots.length + ' 枚骰子各罩一层');
        break;
      case 'bubbleBlock':
        if (e.side === 0) this.log('泡泡挡下了一次负面技能');
        break;
      case 'mine':
        // e.side 是工厂所在的一侧，炸的也是这一侧场上的怪物
        if (!e.factory || e.count <= 0) break;
        if (e.side === 0) this.log('工厂爆炸：炸到我方场上 ' + e.count + ' 只怪物');
        else this.log('对手的工厂爆炸：炸到对手场上 ' + e.count + ' 只怪物');
        break;
      case 'mineMode':
        if (e.side === 0) this.toast('地雷：切换为「' + (e.move ? '移动' : '安装') + '」模式', 'good');
        else this.log('对手的地雷切换为' + (e.move ? '移动' : '安装') + '模式');
        break;
      case 'medusa':
        if (e.count <= 0) break;
        if (e.side === 0) this.log('石化：我方场上 ' + e.count + ' 只怪物 ' + e.dur.toFixed(1) + ' 秒');
        else this.log('对手的美杜莎：石化了对手场上 ' + e.count + ' 只怪物');
        break;
      case 'tsunami':
        if (e.side === 0) this.log('海啸：从路径终点卷向入口');
        else this.log('对手卷出一道海啸');
        break;
      case 'toast':
        if (e.side === 0) this.toast(e.text, 'warn');
        else this.log('对手：' + e.text);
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
    if (b.canRekindle(0, from, to)) return { text: '重燃这枚烈焰（点数不变）', ok: true };
    if (!b.canMerge(0, from, to)) {
      if (a.silence > 0 || c.silence > 0) return { text: '被噤声的骰子不能合成', ok: false };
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
    if (a.type === 'assassin' || c.type === 'assassin') {
      extra.push('暗杀：' + b.statOf(0, 'assassin', 'assassSpeed').toFixed(1) + ' 秒后对手骰子 −1 点');
    }
    if (a.type === 'nuclear' || c.type === 'nuclear') {
      extra.push('核弹：炸最前面的敌人，半径 ' + ((NUKE_RADIUS * b.statOf(0, 'nuclear', 'nukeRange')) / 100).toFixed(1) + ' 格');
    }
    if (a.type === 'bubble' || c.type === 'bubble') {
      extra.push(a.bubbles > 0 && c.bubbles > 0 ? '泡泡：随机 ' + pips + ' 枚 + 周围 4 格各一层' : '泡泡：随机 ' + pips + ' 枚各罩一层');
    }
    if ((a.type === 'sand' || c.type === 'sand') && b.traitOn(0, 'sand')) extra.push('沙云：在对手最前面的怪物附近放 ' + pips + ' 朵');
    if (a.type === 'medusa' || c.type === 'medusa') extra.push('石化：全场怪物石化并按生命受伤，时间翻倍');
    if (a.type === 'tsunami' || c.type === 'tsunami') extra.push('海啸：再卷出一道');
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
      else if (slot >= 0 && slot !== d.slot && b.canRekindle(0, d.slot, slot)) this.actions.rekindle(d.slot, slot);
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
    } else if (this.sel >= 0 && b.canRekindle(0, this.sel, d.slot)) {
      this.actions.rekindle(this.sel, d.slot);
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
