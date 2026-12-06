// 菜单与各个界面：主菜单、难度选择、卡组、图鉴、设置、玩法说明、结算，以及暂停 / 确认 / 读档提示等弹层。
import { audio } from '../audio';
import { MAX_CLASS } from '../core/classData';
import { DICE, DICE_ORDER, RARITY_COLOR, RARITY_NAME, ROLE_NAME, stat } from '../core/diceData';
import { AI_PROFILES, BOSSES, BOSS_ORDER, DIFFICULTY_NAME, PRESET_DECKS } from '../core/enemyData';
import { BASE_HEX, SIDE_HEX } from '../core/palette';
import { traitOf } from '../core/traitData';
import type { DiceId, Difficulty } from '../core/types';
import { ACHIEVEMENTS, CHEST_WINS, DECK_SIZE, Reward, SaveStore } from '../save';
import { clear, fmt, fmtTime, h } from './dom';
import { glyphImg } from './glyphs';
import { IconName, iconImg } from './icons';
import type { Insets } from '../render/stage';
import { STAT_LABEL, statText } from './statText';

export type ScreenName = 'none' | 'menu' | 'difficulty' | 'deck' | 'collection' | 'settings' | 'help' | 'result';

export interface ResultInfo {
  win: boolean;
  difficulty: Difficulty;
  wave: number;
  duration: number;
  kills: number;
  merges: number;
  summons: number;
  damage: number;
  bestHit: number;
  reward: Reward;
  /** 玩家主动投降 */
  surrendered: boolean;
}

export interface ScreenHost {
  save: SaveStore;
  embedded: boolean;
  startBattle(difficulty: Difficulty): void;
  exit(): void;
  resume(): void;
  surrender(): void;
  toMenu(): void;
  again(): void;
  settingsChanged(): void;
  /** 界面占用屏幕的安全区，相机据此摆放 */
  insets(insets: Insets): void;
}

const DIFF_DESC: Record<Difficulty, string> = {
  easy: '学徒卡组：反应慢、偶尔失误、强化偏晚。适合熟悉规则。',
  normal: '游击卡组：节奏正常，会铺场、合成并及时强化主输出。',
  hard: '齿轮成长卡组：决策又快又准，首领池最大。',
};

export class Screens {
  readonly root: HTMLElement;
  private readonly host: ScreenHost;
  private readonly layer: HTMLElement;
  private readonly overlay: HTMLElement;
  private readonly notices: HTMLElement;
  private current: ScreenName = 'none';
  private deckDraft: DiceId[] = [];
  private tab: 'dice' | 'boss' | 'ach' = 'dice';
  private selected: DiceId = 'fire';
  private overlayKindValue: 'loading' | 'pause' | 'confirm' | null = null;

  constructor(parent: HTMLElement, host: ScreenHost) {
    this.host = host;
    this.root = h('div', 'screens');
    this.layer = h('div', 'screen-layer');
    this.notices = h('div', 'notices');
    this.overlay = h('div', 'overlay hidden');
    this.root.append(this.layer, this.notices, this.overlay);
    parent.appendChild(this.root);
    window.addEventListener('resize', () => {
      if (this.current === 'menu') this.layoutMenu();
    });
  }

  get name(): ScreenName {
    return this.current;
  }

  // ———————————————————————— 基础 ————————————————————————

  private button(text: string, cls: string, onClick: () => void, icon?: IconName): HTMLButtonElement {
    const b = h('button', 'btn ' + cls);
    if (icon) b.append(iconImg(icon, SIDE_HEX[0], 16, 'icon'));
    b.append(h('span', '', text));
    b.addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      onClick();
    });
    return b;
  }

  private diceChip(id: DiceId): HTMLElement {
    const chip = h('span', 'chip');
    chip.style.setProperty('--dice', DICE[id].color);
    chip.style.setProperty('--rar', RARITY_COLOR[DICE[id].rarity]);
    chip.append(glyphImg(id, DICE[id].color, 'glyph'), h('span', '', DICE[id].name));
    return chip;
  }

  show(name: ScreenName): void {
    this.current = name;
    clear(this.layer);
    if (name === 'none') return;
    this.layer.append(this.build(name));
    if (name === 'menu') this.layoutMenu();
  }

  /** 主菜单：宽屏时把背景里的演示对局让到菜单卡片右侧，窄屏则居中垫在卡片后面 */
  private layoutMenu(): void {
    const card = this.layer.querySelector('.menu-card') as HTMLElement | null;
    const none: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
    if (!card) {
      this.host.insets(none);
      return;
    }
    const r = card.getBoundingClientRect();
    const wide = window.innerWidth >= 1100 && r.width < window.innerWidth * 0.6;
    this.host.insets(wide ? { top: 0, right: 0, bottom: 0, left: Math.round(r.right + 12) } : none);
  }

  private build(name: ScreenName): HTMLElement {
    switch (name) {
      case 'menu':
        return this.buildMenu();
      case 'difficulty':
        return this.buildDifficulty();
      case 'deck':
        return this.buildDeck();
      case 'collection':
        return this.buildCollection();
      case 'settings':
        return this.buildSettings();
      case 'help':
        return this.buildHelp();
      case 'result':
        return this.buildResult();
      default:
        return h('div', 'screen');
    }
  }

  // ———————————————————————— 主菜单 ————————————————————————

  private logoDie(): HTMLElement {
    const die = h('div', 'die-logo');
    for (const p of ['a', 'b', 'c', 'd', 'e']) die.append(h('i', p));
    return die;
  }

  private buildMenu(): HTMLElement {
    const d = this.host.save.data;
    const el = h('div', 'screen menu');
    const card = h('div', 'menu-card');
    const logo = h('div', 'logo');
    logo.append(this.logoDie(), h('h1', '', '随机骰子 3D'), h('p', '', '十五格骰子盘 · 合成塔防 · 镜像对战'));

    const stats = h('div', 'menu-stats');
    const stat = (label: string, value: string): HTMLElement => {
      const box = h('div', 'mstat');
      box.append(h('b', '', value), h('span', '', label));
      return box;
    };
    const chest = h('b', 'chest-dots');
    for (let i = 0; i < CHEST_WINS; i++) chest.append(h('i', i < d.chest ? 'on' : ''));
    const chestBox = h('div', 'mstat');
    chestBox.append(chest, h('span', '', '宝箱进度'));
    stats.append(stat('金币', fmt(d.gold)), chestBox, stat('最高波次', String(d.bestWave)), stat('连胜', d.streak + '（最高 ' + d.bestStreak + '）'));

    const nav = h('nav', 'menu-nav');
    nav.append(
      this.button('开始对战', 'primary big', () => this.show('difficulty')),
      this.button('卡组', '', () => this.show('deck')),
      this.button('图鉴', '', () => this.show('collection')),
      this.button('玩法说明', '', () => this.show('help')),
      this.button('设置', '', () => this.show('settings'), 'settings'),
    );
    if (this.host.embedded) nav.append(this.button('退出', 'ghost', () => this.host.exit()));

    card.append(
      logo,
      stats,
      nav,
      h('p', 'copyright', '《Random Dice: PvP Defense》的非官方、非商业复刻，与原作权利人无关；全部模型、图标与音效均为本项目原创。'),
    );
    el.append(card);
    return el;
  }

  // ———————————————————————— 难度 ————————————————————————

  private buildDifficulty(): HTMLElement {
    const el = h('div', 'screen difficulty');
    const panel = h('div', 'panel wide');
    panel.append(h('h2', '', '选择难度'), h('p', 'hint', '对手使用与你相同的规则与 SP 经济；难度差别在卡组、决策频率与决策质量。'));
    const grid = h('div', 'diff-grid');
    for (const diff of ['easy', 'normal', 'hard'] as Difficulty[]) {
      const p = AI_PROFILES[diff];
      const card = h('div', 'diff-card ' + diff);
      const meta = h('div', 'diff-meta');
      meta.append(
        h('span', '', '对手卡组「' + p.name + '」'),
        h('span', '', '决策间隔 ' + p.interval + ' 秒'),
        h('span', '', '决策质量 ' + Math.round(p.quality * 100) + '%'),
      );
      const deck = h('div', 'diff-deck');
      for (const id of p.deck) deck.append(this.diceChip(id));
      card.append(h('h3', '', DIFFICULTY_NAME[diff]), h('p', '', DIFF_DESC[diff]), meta, deck, this.button('出战', 'primary', () => this.host.startBattle(diff)));
      grid.append(card);
    }
    const row = h('div', 'diff-current');
    row.append(h('span', '', '当前卡组'));
    for (const id of this.host.save.deck()) row.append(this.diceChip(id));
    row.append(this.button('编辑卡组', 'small', () => this.show('deck')));
    panel.append(grid, row, this.button('返回', 'ghost', () => this.show('menu'), 'back'));
    el.append(panel);
    return el;
  }

  // ———————————————————————— 卡组 ————————————————————————

  private buildDeck(): HTMLElement {
    const save = this.host.save;
    this.deckDraft = save.deck();
    const el = h('div', 'screen deck');
    const panel = h('div', 'panel wide');
    panel.append(h('h2', '', '卡组'), h('p', 'hint', '卡组固定 5 枚骰子，类型不能重复；召唤时从这 5 种里随机出现。点卡组槽可以移出。'));

    const slots = h('div', 'deck-slots');
    const status = h('div', 'deck-status');
    const grid = h('div', 'dice-grid');

    const render = (): void => {
      clear(slots);
      clear(grid);
      for (let i = 0; i < DECK_SIZE; i++) {
        const id = this.deckDraft[i];
        const slot = h('button', 'deck-slot' + (id ? '' : ' empty'));
        if (id) {
          slot.style.setProperty('--dice', DICE[id].color);
          slot.style.setProperty('--rar', RARITY_COLOR[DICE[id].rarity]);
          slot.title = '点击移出';
          slot.append(glyphImg(id, DICE[id].color, 'glyph'), h('span', '', DICE[id].name), h('i', 'x', '×'));
          slot.addEventListener('click', () => {
            audio.play('click', { volume: 0.6 });
            this.deckDraft.splice(i, 1);
            render();
          });
        } else {
          slot.append(h('span', '', '空'));
        }
        slots.append(slot);
      }
      for (const id of DICE_ORDER) {
        const def = DICE[id];
        const unlocked = save.isUnlocked(id);
        const inDeck = this.deckDraft.includes(id);
        const tile = h('button', 'dice-tile' + (inDeck ? ' in' : '') + (unlocked ? '' : ' locked'));
        tile.style.setProperty('--dice', def.color);
      tile.style.setProperty('--rar', RARITY_COLOR[def.rarity]);
        tile.title = unlocked ? def.desc : '未解锁：去图鉴里用碎片解锁';
        tile.append(
          glyphImg(id, unlocked ? def.color : BASE_HEX.muted, 'glyph'),
          h('span', 't-name', def.name),
          h('span', 't-rar', unlocked ? RARITY_NAME[def.rarity] : '未解锁'),
        );
        tile.addEventListener('click', () => {
          audio.unlock();
          if (!unlocked) {
            audio.play('error');
            return;
          }
          if (inDeck) {
            this.deckDraft = this.deckDraft.filter((d) => d !== id);
          } else if (this.deckDraft.length < DECK_SIZE) {
            this.deckDraft.push(id);
          } else {
            audio.play('error');
            return;
          }
          audio.play('click', { volume: 0.6 });
          render();
        });
        grid.append(tile);
      }
      const n = this.deckDraft.length;
      if (n === DECK_SIZE) {
        save.setDeck(this.deckDraft);
        status.textContent = '已保存';
        status.className = 'deck-status ok';
      } else {
        status.textContent = '还差 ' + (DECK_SIZE - n) + ' 枚（不满 5 枚不会保存）';
        status.className = 'deck-status';
      }
    };
    render();

    const presets = h('div', 'presets');
    presets.append(h('span', '', '预设卡组'));
    for (const p of PRESET_DECKS) {
      const ok = p.dice.every((id) => save.isUnlocked(id));
      const b = this.button(p.name, 'small' + (ok ? '' : ' locked'), () => {
        if (!ok) {
          audio.play('error');
          return;
        }
        this.deckDraft = [...p.dice];
        render();
      });
      b.title = p.desc + (ok ? '' : '（含未解锁的骰子）');
      presets.append(b);
    }
    panel.append(slots, status, presets, grid, this.button('返回', 'ghost', () => this.show('menu'), 'back'));
    el.append(panel);
    return el;
  }

  // ———————————————————————— 图鉴 ————————————————————————

  private buildCollection(): HTMLElement {
    const el = h('div', 'screen collection');
    const panel = h('div', 'panel wide');
    const tabs = h('div', 'tabs');
    const tab = (id: 'dice' | 'boss' | 'ach', name: string): HTMLElement => {
      const b = h('button', 'tab' + (this.tab === id ? ' on' : ''), name);
      b.addEventListener('click', () => {
        audio.unlock();
        audio.play('click');
        this.tab = id;
        this.show('collection');
      });
      return b;
    };
    tabs.append(tab('dice', '骰子 ' + this.host.save.unlockedCount() + ' / ' + DICE_ORDER.length), tab('boss', '首领'), tab('ach', '成就'));
    panel.append(h('h2', '', '图鉴'), tabs);
    if (this.tab === 'dice') panel.append(this.buildDiceTab());
    else if (this.tab === 'boss') panel.append(this.buildBossTab());
    else panel.append(this.buildAchTab());
    panel.append(this.button('返回', 'ghost', () => this.show('menu'), 'back'));
    el.append(panel);
    return el;
  }

  private buildDiceTab(): HTMLElement {
    const save = this.host.save;
    const wrap = h('div', 'col-wrap');
    const grid = h('div', 'dice-grid compact');
    for (const id of DICE_ORDER) {
      const def = DICE[id];
      const unlocked = save.isUnlocked(id);
      const tile = h('button', 'dice-tile' + (this.selected === id ? ' sel' : '') + (unlocked ? '' : ' locked'));
      tile.style.setProperty('--dice', def.color);
      tile.style.setProperty('--rar', RARITY_COLOR[def.rarity]);
      tile.append(
        glyphImg(id, unlocked ? def.color : BASE_HEX.muted, 'glyph'),
        h('span', 't-name', def.name),
        h('span', 't-rar', unlocked ? save.classOf(id) + ' 阶' : '未解锁'),
      );
      tile.addEventListener('click', () => {
        audio.unlock();
        audio.play('click');
        this.selected = id;
        this.show('collection');
      });
      grid.append(tile);
    }
    wrap.append(grid, this.buildDiceDetail(this.selected));
    return wrap;
  }

  private buildDiceDetail(id: DiceId): HTMLElement {
    const save = this.host.save;
    const def = DICE[id];
    const box = h('div', 'detail');
    const head = h('div', 'ins-head');
    const title = h('div', 'ins-title');
    const name = h('div', 'ins-name', def.name);
    name.style.color = def.color;
    const sub = h('div', 'ins-sub');
    const rar = h('span', 'rar', RARITY_NAME[def.rarity]);
    rar.style.color = RARITY_COLOR[def.rarity];
    sub.append(rar, document.createTextNode(' · ' + ROLE_NAME[def.role] + ' · 起始 ' + def.startClass + ' 阶'));
    title.append(name, sub);
    head.append(glyphImg(id, def.color, 'glyph big'), title);
    box.append(head, h('p', 'ins-desc', def.desc));

    const trait = traitOf(id);
    if (trait) {
      const now = save.classOf(id);
      const on = now >= trait.unlockClass;
      const row = h('p', 'trait' + (on ? ' on' : ''));
      row.append(
        h('b', '', '特性「' + trait.name + '」'),
        document.createTextNode('（' + trait.unlockClass + ' 阶解锁' + (on ? '，已生效' : '，当前 ' + now + ' 阶') + '）' + trait.desc),
      );
      box.append(row);
    }

    if (!save.isUnlocked(id)) {
      const cost = save.unlockCost(id);
      box.append(h('p', 'hint', '未解锁：需要 ' + cost + ' 枚「' + def.name + '」碎片（现有 ' + save.cardsOf(id) + '）。碎片来自对局结算与宝箱。'));
      const btn = this.button('解锁', 'primary', () => {
        const got = save.unlock(id);
        if (!got.length) return;
        audio.play('unlock');
        this.achievement(got);
        this.show('collection');
      });
      btn.disabled = !save.canUnlock(id);
      box.append(btn);
      return box;
    }

    const cls = save.classOf(id);
    const table = h('table', 'stat-table');
    const hr = h('tr');
    hr.append(h('th', '', '属性'), h('th', '', '当前 ' + cls + ' 阶'), h('th', '', cls < MAX_CLASS ? '下一阶 ' + (cls + 1) : '已满阶'));
    table.append(hr);
    for (const k of Object.keys(def.stats)) {
      const tr = h('tr');
      tr.append(
        h('td', '', STAT_LABEL[k] ?? k),
        h('td', '', statText(k, stat(def, k, cls, 1))),
        h('td', '', cls < MAX_CLASS ? statText(k, stat(def, k, cls + 1, 1)) : '—'),
      );
      table.append(tr);
    }
    box.append(table);

    const cost = save.upgradeCost(id);
    if (cost) {
      box.append(
        h(
          'p',
          'hint',
          '升到 ' + (cls + 1) + ' 阶：碎片 ' + save.cardsOf(id) + ' / ' + cost.cards + '　金币 ' + fmt(save.data.gold) + ' / ' + fmt(cost.gold) + '　暴击伤害 +' + cost.crit + '%',
        ),
      );
    } else {
      box.append(h('p', 'hint', '已达到最高阶级。'));
    }
    const btn = this.button('升级', 'primary', () => {
      if (!save.upgrade(id)) return;
      audio.play('upgrade');
      this.show('collection');
    });
    btn.disabled = !save.canUpgrade(id);
    box.append(btn);
    return box;
  }

  private buildBossTab(): HTMLElement {
    const list = h('div', 'boss-list');
    for (const id of BOSS_ORDER) {
      const b = BOSSES[id];
      const card = h('div', 'boss-card');
      card.append(h('h3', '', b.name), h('p', '', b.desc), h('p', 'berserk', '狂暴：' + b.berserk));
      list.append(card);
    }
    return list;
  }

  private buildAchTab(): HTMLElement {
    const data = this.host.save.data;
    const list = h('div', 'ach-list');
    for (const a of ACHIEVEMENTS) {
      const done = data.achievements[a.id] === true;
      const row = h('div', 'ach' + (done ? ' done' : ''));
      row.append(h('i', '', done ? '✓' : '○'), h('b', '', a.name), h('span', '', a.desc));
      list.append(row);
    }
    const stats = h('p', 'hint', '累计：' + data.totals.games + ' 场　击杀 ' + fmt(data.totals.kills) + '　合成 ' + fmt(data.totals.merges) + '　召唤 ' + fmt(data.totals.summons));
    const wrap = h('div', 'ach-wrap');
    wrap.append(list, stats);
    return wrap;
  }

  // ———————————————————————— 设置 ————————————————————————

  private buildSettings(): HTMLElement {
    const save = this.host.save;
    const st = save.data.settings;
    const el = h('div', 'screen settings');
    const panel = h('div', 'panel');
    panel.append(h('h2', '', '设置'));

    const slider = (label: string, value: number, onChange: (v: number) => void): HTMLElement => {
      const row = h('label', 'set-row');
      const input = h('input');
      input.type = 'range';
      input.min = '0';
      input.max = '100';
      input.step = '5';
      input.value = String(Math.round(value * 100));
      const out = h('span', 'set-val', Math.round(value * 100) + '%');
      input.addEventListener('input', () => {
        const v = Number(input.value) / 100;
        out.textContent = Math.round(v * 100) + '%';
        onChange(v);
      });
      row.append(h('span', '', label), input, out);
      return row;
    };
    const toggle = (label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement => {
      const row = h('label', 'set-row');
      const input = h('input');
      input.type = 'checkbox';
      input.checked = value;
      input.addEventListener('change', () => onChange(input.checked));
      row.append(h('span', '', label), input);
      return row;
    };

    panel.append(
      slider('音效音量', st.sfx, (v) => {
        save.setSettings({ sfx: v });
        this.host.settingsChanged();
        audio.play('click');
      }),
      slider('音乐音量', st.music, (v) => {
        save.setSettings({ music: v });
        this.host.settingsChanged();
      }),
      toggle('屏幕震动', st.shake, (v) => {
        save.setSettings({ shake: v });
        this.host.settingsChanged();
      }),
      toggle('粒子特效', st.particles, (v) => {
        save.setSettings({ particles: v });
        this.host.settingsChanged();
      }),
      toggle('默认二倍速', st.speed === 2, (v) => {
        save.setSettings({ speed: v ? 2 : 1 });
        this.host.settingsChanged();
      }),
    );

    const danger = h('div', 'set-danger');
    danger.append(
      h('p', 'hint', save.readOnly ? '当前存档处于只读状态：本次游玩不会写回存档。' : '存档保存在本机浏览器里（localStorage）。'),
      this.button('重置存档', 'danger', () => {
        void this.confirm('重置存档', '金币、碎片、阶级、解锁与成就都会清空，且无法恢复。', '重置', '取消').then((ok) => {
          if (!ok) return;
          save.reset();
          this.host.settingsChanged();
          this.show('settings');
        });
      }),
    );
    panel.append(danger, this.button('返回', 'ghost', () => this.show('menu'), 'back'));
    el.append(panel);
    return el;
  }

  // ———————————————————————— 玩法说明 ————————————————————————

  private buildHelp(): HTMLElement {
    const el = h('div', 'screen help');
    const panel = h('div', 'panel wide');
    panel.append(h('h2', '', '玩法说明'));
    const body = h('div', 'help-body');
    const sec = (title: string, text: string): void => {
      body.append(h('h3', '', title), h('p', '', text));
    };
    sec('目标', '守住三颗心。对手和你使用同一套规则，谁先丢完三颗心谁就输。');
    sec('召唤', '点击「召唤」或按空格，消耗 SP 在随机空格放一枚 1 点骰子。费用从 10 SP 开始，每次召唤 +10；开局 100 SP 正好召唤 4 枚。');
    sec('合成', '把一枚骰子拖到另一枚同类型、同点数的骰子上（或依次点选两枚），得到点数 +1 的随机卡组骰子，最高 7 点。小丑、模仿、召唤师、牺牲、刺客各有特殊效果；核弹会轰炸最前面的敌人，泡泡会给己方骰子罩上抵消负面技能的泡泡。');
    sec('强化', '点击底部的骰子按钮或按 1–5，消耗 100 / 200 / 400 / 700 SP，让该类型的所有骰子一起变强，最高 5 级。');
    sec('敌人与首领', '敌人沿环形路径绕棋盘一周回到出生门，漏过会扣心（大型怪和首领扣 2 心）。每波小怪阶段结束后首领入场并施放技能。');
    sec('传送', '你击杀的每只小怪都会出现在对手的路径上；对手击杀的小怪也会传送到你这里。');
    sec('波次', '第 7 波起是死亡波：敌人更快更硬；第 10 波起首领狂暴；第 20 波之后进入终局，双方每 30 秒各失去 1 心。');
    sec('传说骰子', '护盾在最前面的怪物前方立起光幕，挡住后面的怪物；原子绕骰子旋转，碰到怪物按其当前生命造成伤害；狂怒暴击时叠层，层数越高伤害越高，击杀后清零；美杜莎在召唤与合成时石化全场怪物；海啸从路径终点卷向入口，撞退并伤害怪物。');
    sec('养成', '对局结算获得金币与碎片，在图鉴里解锁和升级骰子；每 3 场胜利开一个宝箱。');
    panel.append(body, this.button('返回', 'ghost', () => this.show('menu'), 'back'));
    el.append(panel);
    return el;
  }

  // ———————————————————————— 结算 ————————————————————————

  private result: ResultInfo | null = null;

  private buildResult(): HTMLElement {
    const r = this.result;
    const el = h('div', 'screen result');
    if (!r) return el;
    const panel = h('div', 'panel wide');
    panel.append(h('h2', r.win ? 'victory' : 'defeat', r.win ? '胜利' : '失败'));
    const reason = r.win ? '对手的三颗心已经耗尽。' : r.surrendered ? '你选择了投降，本局判负。' : '你的三颗心已经耗尽。';
    panel.append(h('p', 'hint', reason));

    const grid = h('div', 'result-grid');
    const stat = (label: string, value: string): void => {
      const box = h('div', 'rstat');
      box.append(h('b', '', value), h('span', '', label));
      grid.append(box);
    };
    stat('难度', DIFFICULTY_NAME[r.difficulty]);
    stat('到达波次', String(r.wave));
    stat('用时', fmtTime(r.duration));
    stat('击杀', fmt(r.kills));
    stat('合成', String(r.merges));
    stat('召唤', String(r.summons));
    stat('总伤害', fmt(r.damage));
    stat('最高单击', fmt(r.bestHit));
    panel.append(grid);

    const reward = h('div', 'reward');
    reward.append(h('h3', '', '奖励'));
    const gold = h('div', 'reward-line');
    gold.append(h('span', '', '金币'), h('b', 'gold', '+' + fmt(r.reward.gold)));
    reward.append(gold);
    if (r.reward.cards.length) {
      const line = h('div', 'reward-line');
      line.append(h('span', '', '碎片'));
      const chips = h('div', 'chips');
      for (const c of r.reward.cards) {
        const chip = this.diceChip(c.id);
        chip.append(h('i', '', '+' + c.count));
        chips.append(chip);
      }
      line.append(chips);
      reward.append(line);
    }
    if (r.reward.chest) {
      const chest = h('div', 'reward-line chest');
      chest.append(h('span', '', '宝箱'));
      const box = h('div', 'chips');
      const g = h('span', 'chip gold', '金币 +' + fmt(r.reward.chest.gold));
      box.append(g);
      for (const c of r.reward.chest.cards) {
        const chip = this.diceChip(c.id);
        chip.append(h('i', '', '+' + c.count));
        box.append(chip);
      }
      if (r.reward.chest.legendary) box.append(this.diceChip(r.reward.chest.legendary));
      chest.append(box);
      reward.append(chest);
    }
    if (r.reward.achievements.length) {
      const line = h('div', 'reward-line');
      line.append(h('span', '', '成就'));
      const names = r.reward.achievements.map((id) => ACHIEVEMENTS.find((a) => a.id === id)?.name ?? id).join('、');
      line.append(h('b', '', names));
      reward.append(line);
    }
    panel.append(reward);

    const nav = h('div', 'result-nav');
    nav.append(this.button('再来一局', 'primary', () => this.host.again()), this.button('返回主菜单', '', () => this.host.toMenu(), 'back'));
    panel.append(nav);
    el.append(panel);
    return el;
  }

  showResult(info: ResultInfo): void {
    this.result = info;
    this.show('result');
  }

  // ———————————————————————— 弹层 ————————————————————————

  private openOverlay(cls: 'loading' | 'pause' | 'confirm'): HTMLElement {
    clear(this.overlay);
    this.overlay.className = 'overlay ' + cls;
    this.overlayKindValue = cls;
    const box = h('div', 'dialog');
    this.overlay.append(box);
    return box;
  }

  closeOverlay(): void {
    clear(this.overlay);
    this.overlay.className = 'overlay hidden';
    this.overlayKindValue = null;
  }

  /** 当前打开的弹层种类；没有弹层时为 null */
  get overlayKind(): 'loading' | 'pause' | 'confirm' | null {
    return this.overlayKindValue;
  }

  loading(done: number, total: number): void {
    const box = this.openOverlay('loading');
    box.append(h('h2', '', '随机骰子 3D'), h('p', 'hint', '正在载入模型 ' + done + ' / ' + total));
    const bar = h('div', 'bar');
    const fill = h('i');
    fill.style.width = (total ? (done / total) * 100 : 0).toFixed(0) + '%';
    bar.append(fill);
    box.append(bar);
  }

  pause(): void {
    const box = this.openOverlay('pause');
    box.append(
      h('h2', '', '已暂停'),
      this.button('继续', 'primary', () => this.host.resume()),
      this.button('投降', 'danger', () => this.host.surrender()),
      this.button('返回主菜单', '', () => this.host.toMenu(), 'back'),
    );
    if (this.host.embedded) box.append(this.button('退出到游戏列表', 'ghost', () => this.host.exit()));
  }

  confirm(title: string, text: string, yes: string, no: string): Promise<boolean> {
    return new Promise((resolve) => {
      const box = this.openOverlay('confirm');
      const finish = (v: boolean): void => {
        this.closeOverlay();
        resolve(v);
      };
      box.append(h('h2', '', title), h('p', '', text));
      const row = h('div', 'dialog-row');
      row.append(
        this.button(yes, 'danger', () => finish(true)),
        this.button(no, 'primary', () => finish(false)),
      );
      box.append(row);
    });
  }

  /** 存档损坏或来自更新版本：让用户决定重置还是保留 */
  saveProblem(): Promise<'reset' | 'keep'> {
    return new Promise((resolve) => {
      const box = this.openOverlay('confirm');
      const finish = (v: 'reset' | 'keep'): void => {
        this.closeOverlay();
        resolve(v);
      };
      box.append(
        h('h2', '', '存档无法读取'),
        h('p', '', '本机存档已损坏，或来自更新的版本。你可以重置为新存档，或保留原样继续游玩（本次不再写回存档）。'),
      );
      const row = h('div', 'dialog-row');
      row.append(
        this.button('重置存档', 'danger', () => finish('reset')),
        this.button('保留并继续', 'primary', () => finish('keep')),
      );
      box.append(row);
    });
  }

  fatal(text: string): void {
    const box = this.openOverlay('confirm');
    box.append(h('h2', '', '无法启动'), h('p', '', text));
  }

  // ———————————————————————— 成就提示 ————————————————————————

  achievement(ids: string[]): void {
    for (const id of ids) {
      const a = ACHIEVEMENTS.find((x) => x.id === id);
      if (!a) continue;
      const el = h('div', 'notice', '成就达成：' + a.name);
      this.notices.append(el);
      window.setTimeout(() => el.remove(), 3200);
    }
  }
}
