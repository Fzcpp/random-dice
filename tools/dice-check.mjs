#!/usr/bin/env node
/**
 * 骰子场景校验：剑刃近战范围、重击固定间隔与攻速转伤害、本垒打标记，
 * 暴风雪易伤与减速上限、锁的每阶级伤害、刺客暗杀弹道，
 * v0.9 新增的死亡、改造电力、破碎成长、雪球，
 * v1.0 新增的波浪、克隆、弹珠、激光，
 * 以及 v1.1 新增的换位、传送、速射枪、耗尽，
 * v1.2 新增的狂战士、孤独、屏障、赏金，
 * v1.3 新增的烈焰、滚石、治疗，
 * 以及 v1.4 新增的噤声、王室、连击、时间、急流，
 * v1.5 新增的核弹、地雷、沙沼、台风、泡泡，
 * v1.6 新增的护盾、原子、狂怒、美杜莎、海啸。
 *
 *   node tools/dice-check.mjs
 *
 * 规则核心不依赖 DOM，这里直接摆盘、推进时间并断言结果；任何一条不满足都会以非零退出码结束。
 * 只验证规则，不验证画面；画面由浏览器 smoke test 覆盖。
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const cacheDir = join(process.cwd(), 'node_modules', '.cache');
mkdirSync(cacheDir, { recursive: true });
const outfile = join(cacheDir, 'random-dice-dice.mjs');
await build({ entryPoints: ['src/game/sim.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' });
const sim = await import(pathToFileURL(outfile).href + '?t=' + Date.now());
const {
  Battle, DICE, DICE_ORDER, SIM_DT, SLOTS, PATH_LENGTH, BASE_CRIT_DMG, AI_PROFILES, PRESET_DECKS,
  attackInterval, slotPathDistance, slotPathReach,
} = sim;

const DT = SIM_DT;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
}
function near(a, b, eps = 1e-6) {
  return Math.abs(a - b) <= eps;
}

/** 新对局：关掉自然刷怪、对手 AI 与 SP，双方各给 99 心；关掉暴击，方便核对伤害数值 */
function arena(deck, classes = {}, seed = 7) {
  const b = new Battle({ seed, player: { deck, classes }, opponent: { deck, classes: {} }, difficulty: 'normal' });
  b.rng.chance = () => false;
  for (const s of b.sides) {
    s.hearts = 99;
    s.sp = 0;
    s.wave.spawnT = 1e9;
    s.wave.spawnEnd = 1e9;
    s.wave.duration = 1e9;
    s.wave.extras = [];
  }
  return b;
}
function run(b, seconds) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) b.step(DT);
}
function put(b, side, slot, type, pips) {
  b.sides[side].board[slot] = b.makeDie(side, type, pips);
  b.boardChanged(side);
  return b.sides[side].board[slot];
}
function foe(b, side, kind, dist, hp = 1e9, speed = 0) {
  return b.spawnEnemy({ kind, side, hp, speed, dist });
}
/** 上边线正中间（x = 0, z = -2.5），到 2 号格 1.5 格、到 7 号格 2.5 格 */
const TOP_MID = 10.5;
const CENTER = [6, 7, 8];

// ———————————————————————— 数据 ————————————————————————
{
  const rares = DICE_ORDER.filter((id) => DICE[id].rarity === 'rare');
  check('数据：稀有骰子 12 枚，含剑刃与重击', rares.length === 12 && rares.includes('sword') && rares.includes('smite'));
  check('数据：骰子总数 66', DICE_ORDER.length === 66);
  const legendaries = DICE_ORDER.filter((id) => DICE[id].rarity === 'legendary');
  check(
    '数据：传说骰子 21 枚，含 v1.4 第一批、v1.5 第二批与 v1.6 第三批',
    legendaries.length === 21 &&
      ['silence', 'royal', 'combo', 'time', 'flow', 'nuclear', 'landmine', 'sand', 'typhoon', 'bubble', 'shield', 'atomic', 'rage', 'medusa', 'tsunami'].every((id) => legendaries.includes(id)),
  );
  const uniques = DICE_ORDER.filter((id) => DICE[id].rarity === 'unique');
  check(
    '数据：独特骰子 24 枚，含 v0.9 至 v1.3 各批',
    uniques.length === 24 &&
      ['death', 'modifiedelectric', 'crackedgrowth', 'snowball', 'wave', 'clone', 'pinball', 'laser', 'switch', 'teleport', 'speedgun', 'exhaust', 'berserker', 'solitude', 'barrier', 'bounty', 'flame', 'rock', 'healing'].every((id) => uniques.includes(id)),
  );
  check('数据：剑刃 3 阶 1 级伤害 700、间隔 0.5 秒、范围 2 格', DICE.sword.startClass === 3 && sim.stat(DICE.sword, 'dmg', 3, 1) === 700 && sim.stat(DICE.sword, 'interval', 3, 1) === 0.5 && sim.stat(DICE.sword, 'range', 3, 1) === 2);
  check('数据：剑刃 15 阶 5 级伤害 1460', sim.stat(DICE.sword, 'dmg', 15, 5) === 700 + 30 * 12 + 100 * 4);
  check('数据：重击 3 阶 1 级伤害 3000、间隔 4 秒', DICE.smite.startClass === 3 && sim.stat(DICE.smite, 'dmg', 3, 1) === 3000 && sim.stat(DICE.smite, 'interval', 3, 1) === 4);
  check('数据：重击 15 阶 5 级伤害 3560', sim.stat(DICE.smite, 'dmg', 15, 5) === 3000 + 20 * 12 + 80 * 4);
  check('数据：预设卡组与 AI 卡组不含剑刃 / 重击', PRESET_DECKS.every((d) => !d.dice.includes('sword') && !d.dice.includes('smite')) && Object.values(AI_PROFILES).every((p) => !p.deck.includes('sword') && !p.deck.includes('smite')));
  check(
    '数据：预设卡组与 AI 卡组不含 v1.5 五枚传说骰子',
    PRESET_DECKS.every((d) => !d.dice.some((id) => ['nuclear', 'landmine', 'sand', 'typhoon', 'bubble'].includes(id))) &&
      Object.values(AI_PROFILES).every((p) => !p.deck.some((id) => ['nuclear', 'landmine', 'sand', 'typhoon', 'bubble'].includes(id))),
  );
  const b = arena(['fire', 'ice', 'iron', 'poison', 'electric']);
  check('回归：默认阶级下暴击伤害不变', b.sides[0].critDmg === BASE_CRIT_DMG && b.sides[1].critDmg === BASE_CRIT_DMG);
}

// ———————————————————————— 剑刃：近战范围 ————————————————————————
{
  const deck = ['sword', 'fire', 'ice', 'iron', 'poison'];
  const range = 2;
  const outer = [];
  for (let i = 0; i < SLOTS; i++) if (!CENTER.includes(i)) outer.push(i);
  check('剑刃：外圈 12 格够得着路径', outer.length === 12 && outer.every((s) => slotPathReach(s) <= range), outer.filter((s) => slotPathReach(s) > range).join(','));
  check('剑刃：中间三格够不着路径', CENTER.every((s) => slotPathReach(s) > range));
  check('剑刃：外圈 1.5 格、中间 2.5 格', slotPathReach(2) === 1.5 && slotPathReach(7) === 2.5 && slotPathDistance(2, TOP_MID) === 1.5 && slotPathDistance(7, TOP_MID) === 2.5);

  let worst = 0;
  for (let s = 0; s < SLOTS; s++) {
    let best = Infinity;
    for (let d = 0; d <= PATH_LENGTH; d += 0.02) best = Math.min(best, slotPathDistance(s, d));
    worst = Math.max(worst, Math.abs(best - slotPathReach(s)));
  }
  check('剑刃：最近距离与逐点采样一致', worst < 0.01, worst.toExponential(2));

  const b = arena(deck);
  put(b, 0, 2, 'sword', 1);
  foe(b, 0, 'common', TOP_MID);
  run(b, 4.5);
  check('剑刃：外圈格打到正上方路径上的敌人（4.5 秒 9 次，6300）', b.sides[0].damage === 6300, String(b.sides[0].damage));

  const c = arena(deck);
  put(c, 0, 7, 'sword', 1);
  foe(c, 0, 'common', TOP_MID);
  run(c, 5);
  check('剑刃：中间格完全打不到', c.sides[0].damage === 0, String(c.sides[0].damage));

  const d = arena(deck);
  put(d, 0, 2, 'sword', 1);
  const back = foe(d, 0, 'common', 9.5);
  const ahead = foe(d, 0, 'common', 11.5);
  run(d, 0.4);
  check('剑刃：只打范围内最前方的敌人', ahead.hp === 1e9 - 700 && back.hp === 1e9, ahead.hp + ' / ' + back.hp);

  const e = arena(deck);
  put(e, 0, 2, 'sword', 1);
  const far = foe(e, 0, 'common', 2);
  run(e, 3);
  const none = e.sides[0].damage === 0;
  far.dist = TOP_MID;
  run(e, 0.4);
  check('剑刃：范围外不出手，敌人进范围后立刻出手', none && e.sides[0].damage === 700, String(e.sides[0].damage));

  const f = arena(deck);
  put(f, 0, 0, 'sword', 1);
  const top = foe(f, 0, 'common', 9, 700);
  const left = foe(f, 0, 'common', 5);
  run(f, 1.2);
  check('剑刃：角落格同时覆盖两段路径', top.dead && left.hp === 1e9 - 700 && slotPathDistance(0, 9) <= range && slotPathDistance(0, 5) <= range, left.hp);

  const g = arena(deck);
  put(g, 0, 2, 'sword', 3);
  foe(g, 0, 'common', TOP_MID);
  run(g, 1.6);
  // 3 点：间隔 0.5 / 3，每次仍是 700；1.6 秒内出手 9 次
  check('剑刃：点数照常加快出手（1.6 秒 9 次，每次 700）', g.sides[0].damage === 6300, String(g.sides[0].damage));
}

// ———————————————————————— 重击：固定间隔 ————————————————————————
{
  const deck = ['smite', 'light', 'fire', 'ice', 'iron'];
  const b = arena(deck);
  const s = b.sides[0];
  const smite = put(b, 0, 2, 'smite', 1);
  const fire = put(b, 0, 4, 'fire', 2);
  check('重击：1 点间隔 4 秒', attackInterval(b, s, 2, smite) === 4);
  smite.pips = 7;
  check('重击：7 点间隔仍是 4 秒', attackInterval(b, s, 2, smite) === 4);
  check('对照：火焰 2 点间隔 0.4 秒', near(attackInterval(b, s, 4, fire), 0.4));
  smite.pips = 1;
  put(b, 0, 7, 'light', 3);
  put(b, 0, 9, 'light', 3);
  run(b, DT);
  check('重击：相邻光耀不缩短间隔', near(s.light[2], 0.18) && attackInterval(b, s, 2, smite) === 4, String(s.light[2]));
  check('对照：火焰被光耀加速', near(s.light[4], 0.18) && near(attackInterval(b, s, 4, fire), 0.8 / 2 / 1.18), String(attackInterval(b, s, 4, fire)));

  const c = arena(deck);
  put(c, 0, 2, 'smite', 1);
  foe(c, 0, 'common', TOP_MID);
  run(c, 12);
  check('重击：12 秒出手 3 次，每次 3000', c.sides[0].damage === 9000, String(c.sides[0].damage));

  const d = arena(deck);
  put(d, 0, 2, 'smite', 7);
  foe(d, 0, 'common', TOP_MID);
  run(d, 12);
  check('重击：7 点仍是 3 次，每次 21000', d.sides[0].damage === 63000, String(d.sides[0].damage));

  const e = arena(deck);
  put(e, 0, 2, 'smite', 1);
  put(e, 0, 7, 'light', 1);
  foe(e, 0, 'common', TOP_MID);
  run(e, 12);
  check('重击：光耀 1 点的攻速加成转为伤害（每次 3180）', e.sides[0].damage === 9540 && e.sides[0].bestHit === 3180, e.sides[0].damage + ' / ' + e.sides[0].bestHit);

  const f = arena(deck);
  put(f, 0, 2, 'smite', 1);
  put(f, 0, 7, 'light', 3);
  foe(f, 0, 'common', TOP_MID);
  run(f, 12);
  check('重击：光耀 3 点时每次 3540', f.sides[0].damage === 10620, String(f.sides[0].damage));
}

// ———————————————————————— 重击：本垒打 ————————————————————————
{
  const deck = ['smite', 'fire', 'ice', 'iron', 'poison'];
  const a = arena(deck);
  put(a, 0, 2, 'smite', 1);
  const victim = foe(a, 0, 'common', TOP_MID, 3000);
  run(a, 0.4);
  const ka = a.events.find((ev) => ev.t === 'kill' && ev.id === victim.id);
  check('本垒打：重击击杀带标记', victim.dead && ka !== undefined && ka.by === 0 && ka.homeRun === true, JSON.stringify(ka));

  const b = arena(deck);
  put(b, 0, 2, 'smite', 1);
  put(b, 0, 3, 'fire', 1);
  const tough = foe(b, 0, 'common', TOP_MID, 3100);
  run(b, 2.5);
  const kb = b.events.find((ev) => ev.t === 'kill' && ev.id === tough.id);
  check('本垒打：最后一击来自火焰时不带标记', tough.dead && kb !== undefined && kb.homeRun === false, JSON.stringify(kb));

  const c = arena(deck);
  put(c, 0, 2, 'smite', 1);
  const big = foe(c, 0, 'big', TOP_MID, 2500);
  run(c, 0.4);
  const kc = c.events.find((ev) => ev.t === 'kill' && ev.id === big.id);
  check('本垒打：大型怪同样被击飞', big.dead && kc !== undefined && kc.homeRun === true);

  const d = arena(deck);
  const hacked = put(d, 0, 2, 'smite', 1);
  hacked.hacked = true;
  const patient = foe(d, 0, 'common', TOP_MID, 1000);
  patient.maxHp = 1e9;
  run(d, 0.4);
  check('重击：被篡改时改为治疗，不触发击飞', patient.hp === 4000 && d.sides[0].damage === 0 && !d.events.some((ev) => ev.t === 'kill'), String(patient.hp));
}

// ———————————————————————— 暴风雪：易伤与减速上限 ————————————————————————
{
  const deck = ['blizzard', 'ice', 'iron', 'fire', 'wind'];
  check('数据：暴风雪每层易伤 2.2%（+0.2%，+5%）', near(sim.stat(DICE.blizzard, 'blizVuln', 7, 1), 0.022) && near(sim.stat(DICE.blizzard, 'blizVuln', 15, 5), 0.238));
  check('数据：暴风雪每层减速 5.5%（+0.5%，+1%）', near(sim.stat(DICE.blizzard, 'blizSlow', 7, 1), 0.055) && near(sim.stat(DICE.blizzard, 'blizSlow', 15, 5), 0.135));

  const b = arena(deck);
  const e = foe(b, 0, 'common', 5);
  e.bliz = 1;
  e.blizVuln = 0.022;
  e.blizT = 5;
  const d1 = b.damage(e, 1000, 0);
  e.bliz = 3;
  const d3 = b.damage(e, 1000, 0);
  check('暴风雪：1 层易伤 +2.2%，3 层 +6.6%', d1 === 1022 && d3 === 1066, d1 + ' / ' + d3);
  e.crack = 2;
  e.crackVal = 0.05;
  const both = b.damage(e, 1000, 0);
  e.bliz = 0;
  const none = b.damage(e, 1000, 0);
  check('暴风雪：易伤与裂纹相乘（1000 × 1.1 × 1.066），效果结束后不再易伤', both === 1173 && none === 1100, both + ' / ' + none);

  const t = arena(deck);
  put(t, 0, 2, 'blizzard', 3);
  const v = foe(t, 0, 'common', 5);
  run(t, 2.2);
  check('暴风雪：首次触发叠 1 层，减速与易伤都乘点数', v.bliz === 1 && near(v.blizVal, 0.165) && near(v.blizVuln, 0.066), v.bliz + ' / ' + v.blizVal + ' / ' + v.blizVuln);
  run(t, 5.2);
  check('暴风雪：持续 5 秒后消失', v.bliz === 0);
  run(t, 2);
  check('暴风雪：冷却 7 秒后再次触发', v.bliz === 1);

  const s = arena(deck);
  const slow = (frost, frostVal, bliz, blizVal) => {
    const x = foe(s, 0, 'common', 3, 1e9, 1);
    x.frost = frost;
    x.frostVal = frostVal;
    x.bliz = bliz;
    x.blizVal = blizVal;
    return 1 - s.enemySpeed(x);
  };
  check('减速：寒冰 3 层 × 30% 封顶 50%', near(slow(3, 0.3, 0, 0), 0.5));
  check('减速：暴风雪 1 层 38.5%（7 点）不被 50% 截断', near(slow(0, 0, 1, 0.385), 0.385));
  check('减速：暴风雪 3 层 × 38.5% 封顶 90%', near(slow(0, 0, 3, 0.385), 0.9));
  check('减速：寒冰 50% 与暴风雪 90% 合计封顶 90%', near(slow(3, 0.3, 3, 0.385), 0.9));
  check('减速：寒冰 20% 与暴风雪 30% 相加', near(slow(1, 0.2, 1, 0.3), 0.5));
}

// ———————————————————————— 锁：没有每阶级伤害 ————————————————————————
{
  check('数据：锁的伤害不随阶级提高', sim.stat(DICE.lock, 'dmg', 1, 1) === 36 && sim.stat(DICE.lock, 'dmg', 15, 1) === 36 && sim.stat(DICE.lock, 'dmg', 15, 5) === 36 + 30 * 4);
  const b = arena(['lock', 'fire', 'ice', 'iron', 'wind'], { lock: 15 });
  check('锁：15 阶伤害仍是 36，定身概率与时长按阶级提高', b.statOf(0, 'lock', 'dmg') === 36 && near(b.statOf(0, 'lock', 'lockChance'), 0.19) && near(b.statOf(0, 'lock', 'lockDur'), 6.3));
}

// ———————————————————————— 刺客：暗杀弹道 ————————————————————————
{
  const deck = ['assassin', 'fire', 'iron', 'wind', 'ice'];
  check('数据：暗杀弹道 1.2 秒，每阶级 −0.1', near(sim.stat(DICE.assassin, 'assassSpeed', 7, 1), 1.2) && near(sim.stat(DICE.assassin, 'assassSpeed', 15, 1), 0.4));

  const b = arena(deck);
  put(b, 1, 7, 'fire', 3);
  put(b, 1, 3, 'iron', 1);
  put(b, 0, 0, 'assassin', 2);
  put(b, 0, 1, 'assassin', 2);
  b.merge(0, 0, 1);
  const ev = b.events.filter((x) => x.t === 'assassinate');
  const slot = ev.length === 1 ? ev[0].slot : -1;
  check('暗杀：合成时发出弹道，目标随机、延迟 1.2 秒', ev.length === 1 && (slot === 7 || slot === 3) && ev[0].from === 0 && ev[0].fromSlot === 1 && ev[0].side === 1 && near(ev[0].delay, 1.2), JSON.stringify(ev[0]));
  run(b, 1);
  check('暗杀：弹道飞行中对手点数不变', slot === 7 ? b.sides[1].board[7].pips === 3 : b.sides[1].board[3].pips === 1);
  run(b, 0.4);
  check('暗杀：1.2 秒后命中并降 1 点（1 点骰被摧毁）', slot === 7 ? b.sides[1].board[7].pips === 2 && b.sides[1].board[3].pips === 1 : b.sides[1].board[3] === null && b.sides[1].board[7].pips === 3);

  // 9 阶：还没解锁目标锁定，弹道按阶级缩短到 1.0 秒
  const c = arena(deck, { assassin: 9 });
  put(c, 1, 7, 'fire', 3);
  put(c, 0, 0, 'assassin', 2);
  put(c, 0, 1, 'assassin', 2);
  c.merge(0, 0, 1);
  const evc = c.events.find((x) => x.t === 'assassinate');
  check('暗杀：9 阶弹道缩短到 1.0 秒', evc !== undefined && evc.slot === 7 && near(evc.delay, 1));
  run(c, 0.8);
  check('暗杀：9 阶 0.8 秒时仍未命中', c.sides[1].board[7].pips === 3);
  run(c, 0.4);
  check('暗杀：9 阶 1.0 秒后命中', c.sides[1].board[7].pips === 2);

  const m = arena(deck);
  m.sides[1].deck = ['fire', 'iron', 'wind', 'ice', 'poison'];
  put(m, 1, 7, 'fire', 2);
  put(m, 1, 8, 'fire', 2);
  put(m, 0, 0, 'assassin', 2);
  put(m, 0, 1, 'assassin', 2);
  m.merge(0, 0, 1);
  const aimed = m.events.find((x) => x.t === 'assassinate');
  m.merge(1, 7, 8);
  run(m, 1.5);
  const merged = m.sides[1].board[8];
  check('暗杀：目标骰子在弹道期间被合成则落空', aimed !== undefined && m.sides[1].board[7] === null && merged !== null && merged.pips === 3 && m.events.some((x) => x.t === 'assassinMiss'));

  const n = arena(deck);
  put(n, 0, 0, 'assassin', 2);
  put(n, 0, 1, 'assassin', 2);
  n.merge(0, 0, 1);
  check('暗杀：对手没有骰子时不发出弹道', !n.events.some((x) => x.t === 'assassinate'));
}

// ———————————————————————— 死亡：即死与幽灵 ————————————————————————
{
  const deck = ['death', 'fire', 'ice', 'iron', 'wind'];
  check('数据：死亡 5 阶 1 级伤害 20、间隔 1.2 秒、即死概率 5%', DICE.death.startClass === 5 && sim.stat(DICE.death, 'dmg', 5, 1) === 20 && sim.stat(DICE.death, 'interval', 5, 1) === 1.2 && near(sim.stat(DICE.death, 'instaChance', 5, 1), 0.05));
  check('数据：死亡 15 阶 5 级即死概率 9.5%', near(sim.stat(DICE.death, 'instaChance', 15, 5), 0.05 + 0.002 * 10 + 0.005 * 4));

  const b = arena(deck);
  b.rng.chance = () => true;
  const e = foe(b, 0, 'common', 5);
  put(b, 0, 0, 'death', 1);
  run(b, 0.5);
  check('死亡：概率命中时即死普通怪，SP +50%', e.dead && b.sides[0].sp === 15, b.sides[0].sp + '');
  check('死亡：即死击杀向对手送出 1 只幽灵', b.enemies.filter((x) => x.side === 1 && x.kind === 'ghost').length === 1);
  check('死亡：即死击杀事件带 insta 标记', b.events.some((ev) => ev.t === 'kill' && ev.insta === true && ev.by === 0));

  const c = arena(deck);
  c.rng.chance = () => true;
  const boss = foe(c, 0, 'boss', 5);
  const big = foe(c, 0, 'big', 5);
  put(c, 0, 0, 'death', 1);
  run(c, 3);
  check('死亡：对 Boss 与大型怪不即死', !boss.dead && !big.dead);

  const g = arena(deck);
  g.sides[1].deck = ['fire', 'iron', 'wind', 'ice', 'poison'];
  g.kill(foe(g, 1, 'ghost', 5, 100), 0, false);
  check('死亡：幽灵被普通击杀不给 SP', g.sides[0].sp === 0);

  const g2 = arena(deck);
  g2.sides[1].deck = ['fire', 'iron', 'wind', 'ice', 'poison'];
  g2.kill(foe(g2, 1, 'ghost', 5, 100), 0, true);
  check('死亡：只有一方有死亡时即死击杀幽灵也不给 SP', g2.sides[0].sp === 0);

  const g3 = arena(deck);
  g3.sides[1].deck = ['death', 'iron', 'wind', 'ice', 'poison'];
  g3.kill(foe(g3, 1, 'ghost', 5, 100), 0, true);
  check('死亡：双方都有死亡且即死击杀幽灵时给 30%', g3.sides[0].sp === 3, g3.sides[0].sp + '');
}

// ———————————————————————— 改造电力：弹射 ————————————————————————
{
  const deck = ['modifiedelectric', 'fire', 'ice', 'iron', 'wind'];
  check('数据：改造电力 5 阶 1 级伤害 20、间隔 0.8 秒、电力伤害 50', DICE.modifiedelectric.startClass === 5 && sim.stat(DICE.modifiedelectric, 'dmg', 5, 1) === 20 && sim.stat(DICE.modifiedelectric, 'interval', 5, 1) === 0.8 && sim.stat(DICE.modifiedelectric, 'elec', 5, 1) === 50);
  check('数据：改造电力 15 阶 5 级电力伤害 290', sim.stat(DICE.modifiedelectric, 'elec', 15, 5) === 50 + 4 * 10 + 50 * 4);

  const b = arena(deck);
  const e1 = foe(b, 0, 'common', 10);
  const e2 = foe(b, 0, 'common', 8);
  const e3 = foe(b, 0, 'common', 6);
  const h1 = e1.hp;
  const h2 = e2.hp;
  const h3 = e3.hp;
  put(b, 0, 0, 'modifiedelectric', 1);
  run(b, 0.3);
  check('改造电力：1 点时目标受基础 + 电力，其后 1 个敌人受 ×1.5 电力', h1 - e1.hp === 70 && h2 - e2.hp === 75 && e3.hp === h3, (h1 - e1.hp) + ' / ' + (h2 - e2.hp) + ' / ' + (h3 - e3.hp));

  const c = arena(deck);
  const f1 = foe(c, 0, 'common', 10);
  const f2 = foe(c, 0, 'common', 8);
  const f3 = foe(c, 0, 'common', 6);
  const f4 = foe(c, 0, 'common', 4);
  const k1 = f1.hp;
  const k2 = f2.hp;
  const k3 = f3.hp;
  const k4 = f4.hp;
  put(c, 0, 0, 'modifiedelectric', 2);
  run(c, 0.3);
  check('改造电力：2 点时电力命中 3 个敌人，逐个 ×1.5', k1 - f1.hp === 70 && k2 - f2.hp === 75 && k3 - f3.hp === 113 && f4.hp === k4, (k1 - f1.hp) + ' / ' + (k2 - f2.hp) + ' / ' + (k3 - f3.hp) + ' / ' + (k4 - f4.hp));
  const arcs = c.events.filter((ev) => ev.t === 'arc');
  check('改造电力：每次弹射发出一个首尾相接的电弧事件', arcs.length === 2 && arcs[0].from === f1.id && arcs[0].to === f2.id && arcs[1].from === f2.id && arcs[1].to === f3.id, JSON.stringify(arcs));
}

// ———————————————————————— 破碎成长：成败判定 ————————————————————————
{
  const deck = ['fire', 'ice', 'iron', 'wind', 'poison'];
  check('数据：破碎成长 5 阶 1 级伤害 8、间隔 2 秒、成功率 60%、判定间隔 12 秒', DICE.crackedgrowth.startClass === 5 && sim.stat(DICE.crackedgrowth, 'dmg', 5, 1) === 8 && sim.stat(DICE.crackedgrowth, 'interval', 5, 1) === 2 && near(sim.stat(DICE.crackedgrowth, 'growChance', 5, 1), 0.6) && sim.stat(DICE.crackedgrowth, 'growDur', 5, 1) === 12);
  check('数据：破碎成长 15 阶成功率 80%、判定间隔 7 秒', near(sim.stat(DICE.crackedgrowth, 'growChance', 15, 1), 0.8) && sim.stat(DICE.crackedgrowth, 'growDur', 15, 1) === 7);

  const b = arena(deck);
  b.rng.chance = () => true;
  put(b, 0, 0, 'crackedgrowth', 2);
  run(b, 12.1);
  const ok = b.sides[0].board[0];
  check('破碎成长：成功时点数 +1 并变成卡组随机骰', ok !== null && ok.pips === 3 && ok.type !== 'crackedgrowth', ok ? ok.type + ' / ' + ok.pips : 'null');

  const c = arena(deck);
  c.rng.chance = () => false;
  put(c, 0, 0, 'crackedgrowth', 2);
  run(c, 12.1);
  const bad = c.sides[0].board[0];
  check('破碎成长：失败时点数 −1 并变成卡组随机骰', bad !== null && bad.pips === 1 && bad.type !== 'crackedgrowth', bad ? bad.type + ' / ' + bad.pips : 'null');

  const d = arena(deck);
  d.rng.chance = () => false;
  put(d, 0, 0, 'crackedgrowth', 1);
  run(d, 12.1);
  check('破碎成长：1 点失败时骰子被摧毁', d.sides[0].board[0] === null);
  check('破碎成长：变形事件带成败点数变化，1 点失败发出摧毁事件', b.events.some((ev) => ev.t === 'transform' && ev.why === 'crackedgrowth' && ev.delta === 1) && c.events.some((ev) => ev.t === 'transform' && ev.why === 'crackedgrowth' && ev.delta === -1) && d.events.some((ev) => ev.t === 'destroy' && ev.why === 'crackedgrowth'));

  const g = arena(deck);
  g.rng.chance = () => true;
  put(g, 0, 0, 'crackedgrowth', 7);
  run(g, 30);
  const top = g.sides[0].board[0];
  check('破碎成长：7 点后不再判定', top !== null && top.pips === 7 && top.type === 'crackedgrowth');
}

// ———————————————————————— 雪球：叠层、爆炸与连锁 ————————————————————————
{
  const deck = ['snowball', 'fire', 'ice', 'iron', 'wind'];
  check('数据：雪球 5 阶 1 级伤害 50、间隔 2 秒、减速 5.5%', DICE.snowball.startClass === 5 && sim.stat(DICE.snowball, 'dmg', 5, 1) === 50 && sim.stat(DICE.snowball, 'interval', 5, 1) === 2 && near(sim.stat(DICE.snowball, 'snowSlow', 5, 1), 0.055));
  check('数据：雪球 15 阶间隔 2.5 秒、5 级减速 7.5%', sim.stat(DICE.snowball, 'interval', 15, 1) === 2.5 && near(sim.stat(DICE.snowball, 'snowSlow', 15, 5), 0.075));

  const b = arena(deck);
  const e = foe(b, 0, 'common', 10);
  put(b, 0, 0, 'snowball', 1);
  run(b, 0.4);
  check('雪球：命中叠 1 层', e.snow === 1 && near(e.snowVal, 0.055), e.snow + ' / ' + e.snowVal);
  run(b, 2);
  run(b, 2);
  check('雪球：叠到 3 层', e.snow === 3, e.snow + '');
  run(b, 2.1);
  check('雪球：满 4 层时爆炸，层数清零并冻结', e.snow === 0 && e.frozen > 0, e.snow + ' / ' + e.frozen);
  check('雪球：爆炸发出 snowBoom 事件', b.events.filter((ev) => ev.t === 'snowBoom').length === 1 && b.events.some((ev) => ev.t === 'snowBoom' && ev.id === e.id));

  const s = arena(deck);
  const x = foe(s, 0, 'common', 3, 1e9, 1);
  x.snow = 4;
  x.snowVal = 0.055;
  check('雪球：4 层减速 22%', near(1 - s.enemySpeed(x), 0.22));
  x.snow = 10;
  check('雪球：自身减速封顶 50%', near(1 - s.enemySpeed(x), 0.5));

  const c = arena(deck);
  const a1 = foe(c, 0, 'common', 10);
  const a2 = foe(c, 0, 'common', 10.5);
  const other = foe(c, 1, 'common', 10.5);
  a1.snow = 4;
  a1.snowVal = 0.055;
  a2.snow = 3;
  a2.snowVal = 0.055;
  c.snowExplode(0, a1);
  check('雪球：3 层敌人被爆炸冻结后 +1 层并连锁爆炸', a2.snow === 0 && a2.frozen > 0 && a1.frozen > 0 && a1.snow === 1, a2.snow + ' / ' + a2.frozen + ' / ' + a1.snow);
  check('雪球：连锁爆炸时每个爆炸者各发一个事件', c.events.filter((ev) => ev.t === 'snowBoom').length === 2);
  check('雪球：爆炸不影响对手场地', other.snow === 0 && other.frozen === 0);

  const d = arena(deck);
  const m1 = foe(d, 0, 'common', 10);
  const m2 = foe(d, 0, 'common', 10.5);
  m1.snow = 4;
  m1.snowVal = 0.055;
  m2.snow = 4;
  m2.snowVal = 0.055;
  d.snowExplode(0, m1);
  check('雪球：已满层的敌人被冻结但不再叠层', m2.snow === 4 && m2.frozen > 0, m2.snow + ' / ' + m2.frozen);
}

// ———————————————————————— 波浪：增幅与溅射 ————————————————————————
{
  const deck = ['wave', 'fire', 'ice', 'iron', 'wind'];
  check(
    '数据：波浪 5 阶 1 级伤害 10、间隔 1 秒、每次增幅 +50、增幅间隔 15 秒',
    DICE.wave.startClass === 5 &&
      sim.stat(DICE.wave, 'dmg', 5, 1) === 10 &&
      sim.stat(DICE.wave, 'interval', 5, 1) === 1 &&
      sim.stat(DICE.wave, 'waveAmp', 5, 1) === 50 &&
      sim.stat(DICE.wave, 'waveTime', 5, 1) === 15,
  );
  check('数据：波浪伤害不随阶级与强化提高，15 阶 5 级每次增幅 +140', sim.stat(DICE.wave, 'dmg', 15, 5) === 10 && sim.stat(DICE.wave, 'waveAmp', 15, 5) === 140);

  const b = arena(deck);
  foe(b, 0, 'common', 10);
  const e2 = foe(b, 0, 'common', 9.8);
  const e3 = foe(b, 0, 'common', 9.7);
  const d = put(b, 0, 0, 'wave', 1);
  run(b, 0.5);
  check('波浪：未增幅时只有 10 点主伤害，不溅射', b.sides[0].damage === 10 && e2.hp === 1e9 && e3.hp === 1e9, String(b.sides[0].damage));
  run(b, 14);
  check('波浪：15 秒内每 1 秒出手一次，14.5 秒累计 150', b.sides[0].damage === 150 && d.amp === 0, b.sides[0].damage + ' / ' + d.amp);
  run(b, 1);
  check(
    '波浪：15 秒增幅一次，主伤害 10 + 50 = 60，0.25 格内的敌人受 50% 溅射',
    d.amp === 1 && b.sides[0].damage === 240 && 1e9 - e2.hp === 30 && e3.hp === 1e9,
    d.amp + ' / ' + b.sides[0].damage + ' / ' + (1e9 - e2.hp) + ' / ' + (1e9 - e3.hp),
  );
  check('波浪：增幅发出 amp 事件', b.events.some((ev) => ev.t === 'amp' && ev.side === 0 && ev.slot === 0 && ev.level === 1));

  const c = arena(deck);
  const t1 = foe(c, 0, 'common', 10);
  const nearFoe = foe(c, 0, 'common', 8.6);
  const farFoe = foe(c, 0, 'common', 8.4);
  const w = put(c, 0, 0, 'wave', 1);
  w.amp = 7;
  w.ampT = 1e9;
  run(c, 0.5);
  check(
    '波浪：溅射范围封顶 1.5 格（1.4 格受 180，1.6 格不受）',
    t1.hp === 1e9 - 360 && nearFoe.hp === 1e9 - 180 && farFoe.hp === 1e9,
    1e9 - t1.hp + ' / ' + (1e9 - nearFoe.hp) + ' / ' + (1e9 - farFoe.hp),
  );

  const r = arena(deck);
  foe(r, 0, 'common', 10);
  const x2 = foe(r, 0, 'common', 9.5);
  const v = put(r, 0, 0, 'wave', 2);
  v.amp = 3;
  run(r, 0.5);
  const before = r.sides[0].damage;
  r.reducePips(0, 0, 1, 'test');
  run(r, 0.5);
  check(
    '波浪：点数变化时增幅重置，下一次出手回到 10 点且不溅射',
    v.amp === 0 && near(v.ampT, 14.5) && r.sides[0].damage - before === 10 && x2.hp === 1e9 - 80,
    v.amp + ' / ' + v.ampT + ' / ' + (r.sides[0].damage - before) + ' / ' + (1e9 - x2.hp),
  );

  const m = arena(['wave', 'wave', 'wave', 'wave', 'wave']);
  foe(m, 0, 'common', 10);
  put(m, 0, 0, 'wave', 1);
  put(m, 0, 1, 'wave', 1);
  const m1 = m.sides[0].board[0];
  const m2 = m.sides[0].board[1];
  m1.amp = 4;
  m2.amp = 2;
  m.merge(0, 0, 1);
  const merged = m.sides[0].board[1];
  check('波浪：合成出的新骰子增幅归零', merged !== null && merged.type === 'wave' && merged.pips === 2 && merged.amp === 0 && merged.ampT === 15, merged ? merged.amp + ' / ' + merged.ampT : 'null');
}

// ———————————————————————— 克隆：复制与上限 ————————————————————————
{
  const deck = ['clone', 'fire', 'ice', 'iron', 'wind'];
  /** 7 号格（正中间）的周围 8 格 */
  const AROUND_CENTER = [1, 2, 3, 6, 8, 11, 12, 13];
  check(
    '数据：克隆 5 阶 1 级伤害 20、间隔 1.5 秒、每 50 次出手复制一次',
    DICE.clone.startClass === 5 && sim.stat(DICE.clone, 'dmg', 5, 1) === 20 && sim.stat(DICE.clone, 'interval', 5, 1) === 1.5 && sim.stat(DICE.clone, 'cloneAt', 5, 1) === 50,
  );
  check('数据：克隆 15 阶 5 级每 20 次出手复制一次', sim.stat(DICE.clone, 'cloneAt', 15, 5) === 20);

  const b = arena(deck);
  foe(b, 0, 'common', 10);
  const d = put(b, 0, 7, 'clone', 1);
  run(b, 74.5);
  const kids = AROUND_CENTER.filter((s) => b.sides[0].board[s] !== null);
  const kid = kids.length === 1 ? b.sides[0].board[kids[0]] : null;
  check(
    '克隆：第 50 次出手后向周围 8 格的空格复制一枚 1 点克隆',
    kids.length === 1 && kid !== null && kid.type === 'clone' && kid.pips === 1 && d.clones === 1 && d.shots === 0,
    kids.join(',') + ' / ' + d.clones + ' / ' + d.shots,
  );
  const ev = b.events.find((x) => x.t === 'summon' && x.why === 'clone');
  check(
    '克隆：复制发出带来源的召唤事件',
    ev !== undefined && ev.side === 0 && ev.from === 7 && ev.slot === kids[0] && ev.die === 'clone' && ev.pips === 1,
    JSON.stringify(ev),
  );

  const c = arena(deck);
  foe(c, 0, 'common', 10);
  const k = put(c, 0, 7, 'clone', 1);
  for (const s of AROUND_CENTER) put(c, 0, s, 'fire', 1);
  run(c, 74.5);
  const filled = AROUND_CENTER.every((s) => c.sides[0].board[s] !== null && c.sides[0].board[s].type === 'fire');
  check('克隆：周围没有空格时不复制，计数停在阈值', filled && k.clones === 0 && k.shots === 50, k.clones + ' / ' + k.shots);
  c.sides[0].board[3] = null;
  c.boardChanged(0);
  run(c, 1.6);
  const born = c.sides[0].board[3];
  check(
    '克隆：盘面腾出空格后下一次出手立刻复制',
    born !== null && born.type === 'clone' && born.pips === 1 && k.clones === 1 && k.shots === 0,
    k.clones + ' / ' + k.shots,
  );

  const e = arena(deck);
  foe(e, 0, 'common', 10);
  const cap = put(e, 0, 7, 'clone', 1);
  cap.clones = 3;
  cap.shots = 49;
  run(e, 1.6);
  const total = e.sides[0].board.filter((x) => x !== null).length;
  check('克隆：1 点骰最多复制 3 次，到上限后不再计数', total === 1 && cap.clones === 3 && cap.shots === 49, total + ' / ' + cap.clones + ' / ' + cap.shots);
  cap.pips = 2;
  run(e, 0.9);
  const copies = e.events.filter((x) => x.t === 'summon' && x.why === 'clone').length;
  check('克隆：2 点骰上限 3 × 点数 = 6 次，点数提高后继续复制', copies === 1 && cap.clones === 4 && cap.shots < 3, copies + ' / ' + cap.clones + ' / ' + cap.shots);

  const f = arena(deck);
  foe(f, 0, 'common', 10);
  const corner = put(f, 0, 0, 'clone', 1);
  corner.shots = 49;
  run(f, 0.5);
  const at = [1, 5, 6].filter((s) => f.sides[0].board[s] !== null);
  check('克隆：角落格只有 3 个相邻格，复制落在其中', at.length === 1 && corner.clones === 1, at.join(','));

  const g = arena(deck, { clone: 15 });
  check('克隆：15 阶时每 40 次出手复制一次', g.statOf(0, 'clone', 'cloneAt') === 40);
}

// ———————————————————————— 弹珠：弹射、间隔与 5% 保底 ————————————————————————
{
  const deck = ['pinball', 'fire', 'ice', 'iron', 'wind'];
  check(
    '数据：弹珠 5 阶 1 级伤害 800、间隔 3 秒、每弹 +20%、最多 3 × 点数次',
    DICE.pinball.startClass === 5 &&
      sim.stat(DICE.pinball, 'dmg', 5, 1) === 800 &&
      sim.stat(DICE.pinball, 'interval', 5, 1) === 3 &&
      sim.stat(DICE.pinball, 'pinHits', 5, 1) === 3 &&
      near(sim.stat(DICE.pinball, 'pinBounce', 5, 1), 0.2),
  );
  check('数据：弹珠 15 阶伤害 1300、5 级每弹 +40%', sim.stat(DICE.pinball, 'dmg', 15, 1) === 1300 && near(sim.stat(DICE.pinball, 'pinBounce', 15, 5), 0.4));

  const b = arena(deck);
  const s = b.sides[0];
  const p = put(b, 0, 2, 'pinball', 1);
  check('弹珠：1 点间隔 3 秒', attackInterval(b, s, 2, p) === 3);
  p.pips = 7;
  check('弹珠：7 点间隔仍是 3 秒', attackInterval(b, s, 2, p) === 3);
  p.pips = 1;
  put(b, 0, 7, 'light', 3);
  run(b, DT);
  check('弹珠：相邻光耀不缩短间隔', near(s.light[2], 0.18) && attackInterval(b, s, 2, p) === 3, String(s.light[2]));

  const c = arena(deck);
  for (const dist of [10, 8, 6, 4, 2]) foe(c, 0, 'common', dist);
  put(c, 0, 0, 'pinball', 1);
  run(c, 0.5);
  const hits = c.events.filter((ev) => ev.t === 'hit').map((ev) => ev.amount).sort((x, y) => x - y);
  check(
    '弹珠：1 点最多弹 3 次，每次伤害 ×1.2（800 / 960 / 1152）',
    hits.length === 3 && hits[0] === 800 && hits[1] === 960 && hits[2] === 1152 && c.sides[0].damage === 2912,
    JSON.stringify(hits) + ' / ' + c.sides[0].damage,
  );
  const pins = c.events.filter((ev) => ev.t === 'pin');
  check(
    '弹珠：每次弹射发出一个 pin 事件，首跳从骰子出发',
    pins.length === 3 && pins[0].k === 0 && pins[0].from === -1 && pins[1].from === pins[0].to && pins[2].from === pins[1].to,
    JSON.stringify(pins),
  );

  const d = arena(deck);
  for (const dist of [10, 8, 6, 4, 2, 1]) foe(d, 0, 'common', dist);
  put(d, 0, 0, 'pinball', 2);
  run(d, 0.5);
  check('弹珠：2 点最多弹 6 次（800 / 960 / 1152 / 1382 / 1659 / 1991）', d.events.filter((ev) => ev.t === 'pin').length === 6 && d.sides[0].damage === 7944, d.sides[0].damage + '');

  const e = arena(deck);
  foe(e, 0, 'common', 10);
  put(e, 0, 0, 'pinball', 7);
  run(e, 0.5);
  check('弹珠：只有一个敌人时只命中一次', e.events.filter((ev) => ev.t === 'pin').length === 1 && e.sides[0].damage === 800, e.sides[0].damage + '');

  const n = arena(deck);
  put(n, 0, 0, 'pinball', 3);
  run(n, 4);
  check('弹珠：没有敌人时不出手', n.sides[0].damage === 0 && !n.events.some((ev) => ev.t === 'pin' || ev.t === 'attack'));

  const f = arena(deck);
  f.rng.pick = (list) => list[0];
  const a = foe(f, 0, 'common', 10, 1000);
  foe(f, 0, 'common', 8);
  put(f, 0, 0, 'pinball', 1);
  run(f, 0.5);
  check('弹珠：5% 保底——第一跳 800，第二跳打另一个敌人，第三跳只把生命打到 50', a.hp === 50 && f.sides[0].damage === 1910, a.hp + ' / ' + f.sides[0].damage);
}

// ———————————————————————— 激光：扫掠与计数 ————————————————————————
{
  const deck = ['laser', 'fire', 'ice', 'iron', 'wind'];
  check(
    '数据：激光 5 阶 1 级伤害 40、间隔 1 秒、激光伤害 200、扫掠 0.7 秒',
    DICE.laser.startClass === 5 &&
      sim.stat(DICE.laser, 'dmg', 5, 1) === 40 &&
      sim.stat(DICE.laser, 'interval', 5, 1) === 1 &&
      sim.stat(DICE.laser, 'laserDmg', 5, 1) === 200 &&
      sim.stat(DICE.laser, 'laserDur', 5, 1) === 0.7,
  );
  check('数据：激光 15 阶 5 级伤害 168、激光伤害 840', sim.stat(DICE.laser, 'dmg', 15, 5) === 168 && sim.stat(DICE.laser, 'laserDmg', 15, 5) === 840);

  const b = arena(deck);
  const e1 = foe(b, 0, 'common', 10);
  const e2 = foe(b, 0, 'common', 6);
  const e3 = foe(b, 0, 'common', 2);
  const other = foe(b, 1, 'common', 6);
  const d = put(b, 0, 0, 'laser', 1);
  run(b, 9.5);
  const ev = b.events.filter((x) => x.t === 'laser');
  check(
    '激光：第 10 次出手发射，光束从最前敌人出发',
    ev.length === 1 && ev[0].side === 0 && ev[0].slot === 0 && ev[0].from === 10 && near(ev[0].dur, 0.7) && d.shots === 0 && b.lasers.length === 1,
    JSON.stringify(ev) + ' / ' + d.shots + ' / ' + b.lasers.length,
  );
  check('激光：发射后先打到最前敌人（10 × 40 + 200），后方的敌人还没被扫到', b.sides[0].damage === 600 && e2.hp === 1e9 && e3.hp === 1e9, b.sides[0].damage + ' / ' + (1e9 - e2.hp) + ' / ' + (1e9 - e3.hp));
  run(b, 1.2);
  check(
    '激光：0.7 秒内扫到路径起点，后方敌人各受一次 200，对手场地不受影响',
    b.lasers.length === 0 && 1e9 - e1.hp === 640 && 1e9 - e2.hp === 200 && 1e9 - e3.hp === 200 && other.hp === 1e9 && b.sides[0].damage === 1040,
    b.lasers.length + ' / ' + (1e9 - e1.hp) + ' / ' + (1e9 - e2.hp) + ' / ' + (1e9 - e3.hp) + ' / ' + b.sides[0].damage,
  );

  const c = arena(deck);
  foe(c, 0, 'common', 10);
  put(c, 0, 0, 'laser', 2);
  run(c, 5);
  check('激光：点数只加快普通出手，激光伤害不乘点数', c.sides[0].damage === 600 && c.sides[0].bestHit === 200, c.sides[0].damage + ' / ' + c.sides[0].bestHit);

  const s = arena(deck);
  foe(s, 0, 'common', 10);
  const q = put(s, 0, 0, 'laser', 1);
  q.shots = 9;
  q.silence = 5;
  run(s, 5);
  check('激光：被沉默时不计数', q.shots === 9 && s.sides[0].damage === 0 && !s.events.some((x) => x.t === 'laser'), q.shots + ' / ' + s.sides[0].damage);
  run(s, 0.5);
  check('激光：沉默结束后第 10 次出手立刻发射', q.shots === 0 && s.events.some((x) => x.t === 'laser') && s.sides[0].damage === 240, q.shots + ' / ' + s.sides[0].damage);
}

// ———————————————————————— 换位：交换位置 ————————————————————————
{
  const deck = ['switch', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：换位 5 阶 1 级伤害 30、间隔 0.7 秒',
    DICE.switch.startClass === 5 && sim.stat(DICE.switch, 'dmg', 5, 1) === 30 && sim.stat(DICE.switch, 'interval', 5, 1) === 0.7,
  );
  check('数据：换位 15 阶 5 级伤害 210、间隔 0.5 秒', sim.stat(DICE.switch, 'dmg', 15, 5) === 30 + 10 * 10 + 20 * 4 && near(sim.stat(DICE.switch, 'interval', 15, 5), 0.5));

  const b = arena(deck);
  const a = put(b, 0, 2, 'switch', 3);
  const c = put(b, 0, 7, 'fire', 3);
  check('换位：与同点数任意骰子可合成', b.canMerge(0, 2, 7));
  const ok = b.merge(0, 2, 7);
  check(
    '换位：两枚骰子交换位置，点数不变',
    ok && b.sides[0].board[2] === c && b.sides[0].board[7] === a && c.pips === 3 && a.pips === 3 && b.sides[0].merges === 1,
  );
  check('换位：发出 swap 事件，不发 merge 事件', b.events.some((e) => e.t === 'swap' && e.side === 0 && e.from === 2 && e.to === 7) && !b.events.some((e) => e.t === 'merge'));

  const d = arena(deck);
  put(d, 0, 2, 'switch', 3);
  put(d, 0, 7, 'fire', 2);
  check('换位：点数不同不能换位', !d.canMerge(0, 2, 7) && !d.merge(0, 2, 7));

  const e = arena(deck);
  put(e, 0, 2, 'switch', 7);
  put(e, 0, 7, 'fire', 7);
  check('换位：7 点也能换位', e.canMerge(0, 2, 7) && e.merge(0, 2, 7) && e.sides[0].board[2].type === 'fire' && e.sides[0].board[7].type === 'switch');

  const f = arena(deck);
  const sw = put(f, 0, 2, 'switch', 1);
  sw.silence = 5;
  put(f, 0, 7, 'fire', 1);
  check('换位：被沉默时不能换位', !f.canMerge(0, 2, 7));

  const g = arena(['switch', 'sacrifice', 'summoner', 'assassin', 'blizzard'], { blizzard: 15 });
  put(g, 0, 2, 'switch', 1);
  put(g, 0, 7, 'sacrifice', 1);
  g.merge(0, 2, 7);
  check('换位：不触发牺牲返还 SP', g.sides[0].sp === 0 && !g.events.some((x) => x.t === 'sp'));

  const h = arena(['switch', 'sacrifice', 'summoner', 'assassin', 'blizzard'], { blizzard: 15 });
  put(h, 0, 2, 'switch', 1);
  put(h, 0, 7, 'summoner', 1);
  h.merge(0, 2, 7);
  check('换位：不触发召唤师额外召唤', h.sides[0].board.filter(Boolean).length === 2 && !h.events.some((x) => x.t === 'summon'));

  const i = arena(['switch', 'sacrifice', 'summoner', 'assassin', 'blizzard'], { blizzard: 15 });
  put(i, 0, 2, 'switch', 1);
  put(i, 0, 7, 'assassin', 1);
  i.merge(0, 2, 7);
  check('换位：不触发刺客暗杀', !i.events.some((x) => x.t === 'assassinate'));

  const j = arena(['switch', 'sacrifice', 'summoner', 'assassin', 'blizzard'], { blizzard: 15 });
  const fr = foe(j, 0, 'common', 10);
  put(j, 0, 2, 'switch', 1);
  put(j, 0, 7, 'blizzard', 1);
  j.merge(0, 2, 7);
  check('换位：不触发暴风雪早霜', fr.frozen === 0 && !j.events.some((x) => x.t === 'toast'));

  const k = arena(['switch', 'joker', 'mimic', 'fire', 'ice']);
  put(k, 0, 2, 'switch', 2);
  put(k, 0, 7, 'joker', 2);
  k.merge(0, 2, 7);
  check('换位：与小丑同点数时按换位处理', k.sides[0].board[2].type === 'joker' && k.sides[0].board[7].type === 'switch' && !k.events.some((x) => x.t === 'merge'));

  const l = arena(['switch', 'joker', 'mimic', 'fire', 'ice']);
  put(l, 0, 2, 'mimic', 2);
  put(l, 0, 7, 'switch', 2);
  l.merge(0, 2, 7);
  check('换位：与模仿同点数时按换位处理', l.sides[0].board[2].type === 'switch' && l.sides[0].board[7].type === 'mimic' && !l.events.some((x) => x.t === 'merge'));

  // 换位要把骰子连同状态一起搬走：先换位 → 波浪，再换位 → 克隆
  const m = arena(['switch', 'wave', 'clone', 'fire', 'ice']);
  const sw2 = put(m, 0, 2, 'switch', 2);
  const w = put(m, 0, 7, 'wave', 2);
  w.amp = 3;
  w.ampT = 9;
  const okW = m.merge(0, 2, 7);
  const cl = put(m, 0, 5, 'clone', 2);
  cl.clones = 2;
  cl.shots = 11;
  const okC = m.merge(0, 7, 5);
  check(
    '换位：骰子状态跟着走（增幅、复制次数、出手计数）',
    okW && okC && m.sides[0].board[2] === w && w.amp === 3 && w.ampT === 9 && m.sides[0].board[5] === sw2 && m.sides[0].board[7] === cl && cl.clones === 2 && cl.shots === 11,
    m.sides[0].board[2]?.type + ' / ' + m.sides[0].board[5]?.type + ' / ' + m.sides[0].board[7]?.type,
  );
}

// ———————————————————————— 传送：存储与释放 ————————————————————————
{
  const deck = ['teleport', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：传送 5 阶 1 级伤害 50、间隔 1 秒、传送概率 5%、每点存储 5 只',
    DICE.teleport.startClass === 5 &&
      sim.stat(DICE.teleport, 'dmg', 5, 1) === 50 &&
      sim.stat(DICE.teleport, 'interval', 5, 1) === 1 &&
      sim.stat(DICE.teleport, 'teleportChance', 5, 1) === 0.05 &&
      sim.stat(DICE.teleport, 'teleportCap', 5, 1) === 5,
  );
  check('数据：传送 15 阶 5 级伤害 210、传送概率 25%', sim.stat(DICE.teleport, 'dmg', 15, 5) === 210 && near(sim.stat(DICE.teleport, 'teleportChance', 15, 5), 0.25));

  // 出手时按概率传送：把强化等级调到 2，传送概率 10%，与 5% 的暴击率区分开
  const b = arena(deck);
  b.sides[0].levels.teleport = 2;
  b.rng.chance = (p) => near(p, 0.1);
  const e1 = foe(b, 0, 'common', 10);
  const d1 = put(b, 0, 0, 'teleport', 1);
  run(b, 0.5);
  check(
    '传送：出手命中后按概率把目标移出路径并存进骰子（伤害 80，只拿 8 SP）',
    e1.dead && d1.stored.length === 1 && b.sides[0].damage === 80 && b.sides[0].sp === 8 && b.sides[0].kills === 0,
    d1.stored.length + ' / ' + b.sides[0].damage + ' / ' + b.sides[0].sp,
  );
  check(
    '传送：发出 teleport 事件，不算击杀，也不把敌人送到对手场地',
    b.events.some((x) => x.t === 'teleport' && x.side === 0 && x.slot === 0 && x.id === e1.id && x.count === 1) &&
      !b.events.some((x) => x.t === 'kill') &&
      b.enemiesOn(1).length === 0,
  );

  const n = arena(deck);
  const e2 = foe(n, 0, 'common', 10);
  put(n, 0, 0, 'teleport', 1);
  run(n, 0.5);
  check('传送：概率不触发时只造成伤害', !e2.dead && n.sides[0].damage === 50 && n.sides[0].sp === 0);

  const c = arena(deck);
  const dc = put(c, 0, 0, 'teleport', 1);
  for (let k = 0; k < 6; k++) foe(c, 0, 'common', 10 - k);
  let ok = 0;
  for (const x of c.enemiesOn(0)) if (c.teleport(0, 0, x)) ok++;
  check('传送：1 点最多存 5 只，第 6 只失败', ok === 5 && dc.stored.length === 5 && c.enemiesOn(0).length === 1, ok + ' / ' + dc.stored.length);

  const c2 = arena(deck);
  const dc2 = put(c2, 0, 0, 'teleport', 2);
  for (let k = 0; k < 11; k++) foe(c2, 0, 'common', 10 - k * 0.5);
  let ok2 = 0;
  for (const x of c2.enemiesOn(0)) if (c2.teleport(0, 0, x)) ok2++;
  check('传送：2 点最多存 10 只', ok2 === 10 && dc2.stored.length === 10, ok2 + ' / ' + dc2.stored.length);

  const bo = arena(deck);
  const db = put(bo, 0, 0, 'teleport', 1);
  const boss = bo.spawnEnemy({ kind: 'boss', side: 0, hp: 1e6, speed: 0, dist: 10, boss: 'snake' });
  check('传送：首领不能被传送', !bo.teleport(0, 0, boss) && !boss.dead && db.stored.length === 0);

  const gh = arena(deck);
  const dg = put(gh, 0, 0, 'teleport', 1);
  const ghost = gh.spawnEnemy({ kind: 'ghost', side: 0, hp: 1000, speed: 0, dist: 10 });
  gh.teleport(0, 0, ghost);
  check('传送：幽灵被传送不给 SP', dg.stored.length === 1 && gh.sides[0].sp === 0);

  const m = arena(deck);
  const dm = put(m, 0, 2, 'teleport', 1);
  put(m, 0, 7, 'teleport', 1);
  for (let k = 0; k < 3; k++) dm.stored.push({ kind: 'common', hp: 500, maxHp: 800, speed: 1, mini: false, berserk: false, splitGen: 0, infect: false, gasDmg: 0 });
  m.merge(0, 2, 7);
  const sent = m.enemiesOn(1);
  check(
    '传送：合成时把存下的敌人送到对手场地（保留当前生命与最大生命）',
    sent.length === 3 &&
      sent.every((x) => x.sent && x.hp === 500 && x.maxHp === 800) &&
      dm.stored.length === 0 &&
      m.events.some((x) => x.t === 'release' && x.side === 0 && x.to === 1 && x.count === 3 && x.why === 'merge'),
    sent.length + '',
  );

  const p = arena(deck);
  const dp = put(p, 0, 2, 'teleport', 3);
  for (let k = 0; k < 2; k++) dp.stored.push({ kind: 'common', hp: 300, maxHp: 300, speed: 1, mini: false, berserk: false, splitGen: 0, infect: false, gasDmg: 0 });
  p.reducePips(0, 2, 1, 'test');
  check('传送：点数变化时存下的敌人放回己方场地', p.enemiesOn(0).length === 2 && p.enemiesOn(1).length === 0 && dp.stored.length === 0 && dp.pips === 2);

  const r = arena(deck);
  const dr = put(r, 0, 2, 'teleport', 1);
  for (let k = 0; k < 2; k++) dr.stored.push({ kind: 'speed', hp: 200, maxHp: 200, speed: 1, mini: false, berserk: false, splitGen: 0, infect: false, gasDmg: 0 });
  r.removeDie(0, 2, 'test');
  check('传送：骰子被摧毁时存下的敌人放回己方场地', r.enemiesOn(0).length === 2 && r.enemiesOn(0).every((x) => x.kind === 'speed') && r.sides[0].board[2] === null);

  const t = arena(deck);
  const dt = put(t, 0, 2, 'teleport', 2);
  dt.stored.push({ kind: 'big', hp: 900, maxHp: 900, speed: 1, mini: false, berserk: false, splitGen: 0, infect: false, gasDmg: 0 });
  t.transformDie(0, 2, 'fire', 'test');
  check('传送：骰子变形时存下的敌人放回己方场地', t.enemiesOn(0).length === 1 && t.enemiesOn(0)[0].kind === 'big' && dt.stored.length === 0 && dt.type === 'fire');

  const s = arena(deck);
  const ds = put(s, 0, 2, 'teleport', 1);
  ds.stored.push({ kind: 'common', hp: 100, maxHp: 100, speed: 0, mini: false, berserk: false, splitGen: 0, infect: false, gasDmg: 0 });
  s.releaseStored(0, ds, 1, 'test', 2);
  const out = s.enemiesOn(1)[0];
  s.kill(out, 1);
  check('传送：放出的敌人被击杀后不再传回对面', out.sent && s.enemiesOn(0).length === 0 && s.enemiesOn(1).length === 0);
}

// ———————————————————————— 速射枪：按速度变化增伤 ————————————————————————
{
  const deck = ['speedgun', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：速射枪 5 阶 1 级伤害 100、间隔 1 秒、每 1% 变化 +3%',
    DICE.speedgun.startClass === 5 &&
      sim.stat(DICE.speedgun, 'dmg', 5, 1) === 100 &&
      sim.stat(DICE.speedgun, 'interval', 5, 1) === 1 &&
      sim.stat(DICE.speedgun, 'speedBonus', 5, 1) === 0.03,
  );
  check('数据：速射枪 15 阶 5 级伤害 240、每 1% 变化 +8%', sim.stat(DICE.speedgun, 'dmg', 15, 5) === 240 && near(sim.stat(DICE.speedgun, 'speedBonus', 15, 5), 0.08));

  const b = arena(deck);
  const e1 = foe(b, 0, 'common', 10, 1e9, 1);
  put(b, 0, 0, 'speedgun', 1);
  run(b, 0.5);
  check('速射枪：目标没有减速时按基础伤害出手（100）', b.sides[0].damage === 100 && e1.hp === 1e9 - 100, String(b.sides[0].damage));

  const c = arena(deck);
  const e2 = foe(c, 0, 'common', 10, 1e9, 1);
  e2.frost = 1;
  e2.frostVal = 0.06;
  e2.frostT = 3;
  put(c, 0, 0, 'speedgun', 1);
  run(c, 0.5);
  check('速射枪：1 层冰霜（减速 6%）伤害 118', c.sides[0].damage === 118, String(c.sides[0].damage));

  const d = arena(deck);
  const e3 = foe(d, 0, 'common', 10, 1e9, 1);
  e3.frost = 1;
  e3.frostVal = 0.06;
  e3.frostT = 3;
  put(d, 0, 0, 'speedgun', 2);
  run(d, 0.5);
  check('速射枪：增伤与点数成正比（2 点、减速 6% → 136）', d.sides[0].damage === 136, String(d.sides[0].damage));

  const e = arena(deck);
  const e4 = foe(e, 0, 'common', 10, 1e9, 1);
  e4.locked = 5;
  put(e, 0, 0, 'speedgun', 2);
  run(e, 0.5);
  check('速射枪：定身（速度 0）按 100% 变化结算（2 点 → 700）', e.sides[0].damage === 700, String(e.sides[0].damage));

  const f = arena(deck);
  const e5 = foe(f, 0, 'common', 10, 1e9, 1);
  e5.frozen = 5;
  put(f, 0, 0, 'speedgun', 1);
  run(f, 0.5);
  check('速射枪：冻结同样按 100% 变化结算（1 点 → 400）', f.sides[0].damage === 400, String(f.sides[0].damage));

  const g = arena(deck);
  const dg = put(g, 0, 0, 'speedgun', 2);
  const iv = attackInterval(g, g.sides[0], 0, dg);
  check('速射枪：点数照常加快出手（2 点间隔 0.5 秒）', near(iv, 0.5), String(iv));

  const h = arena(deck, { speedgun: 15 });
  const e6 = foe(h, 0, 'common', 10, 1e9, 1);
  e6.frost = 1;
  e6.frostVal = 0.06;
  e6.frostT = 3;
  put(h, 0, 0, 'speedgun', 1);
  run(h, 0.5);
  check('速射枪：15 阶伤害 200、每 1% 变化 +8%（减速 6% → 296）', h.sides[0].damage === 296, String(h.sides[0].damage));
}

// ———————————————————————— 耗尽：降低对手攻速 ————————————————————————
{
  const deck = ['exhaust', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：耗尽 5 阶 1 级伤害 20、间隔 1 秒、攻速降低 75%、持续 11 秒',
    DICE.exhaust.startClass === 5 &&
      sim.stat(DICE.exhaust, 'dmg', 5, 1) === 20 &&
      sim.stat(DICE.exhaust, 'interval', 5, 1) === 1 &&
      sim.stat(DICE.exhaust, 'exhaustSlow', 5, 1) === 0.75 &&
      sim.stat(DICE.exhaust, 'exhaustDur', 5, 1) === 11,
  );
  check(
    '数据：耗尽 15 阶 5 级伤害 60、攻速降低 95%、持续 19 秒',
    sim.stat(DICE.exhaust, 'dmg', 15, 5) === 60 && near(sim.stat(DICE.exhaust, 'exhaustSlow', 15, 5), 0.95) && sim.stat(DICE.exhaust, 'exhaustDur', 15, 5) === 19,
  );

  const b = arena(deck);
  put(b, 0, 2, 'exhaust', 2);
  put(b, 0, 7, 'exhaust', 2);
  for (let i = 0; i < 8; i++) put(b, 1, i, 'fire', 1);
  b.merge(0, 2, 7);
  const hitList = b.sides[1].board.filter((x) => x && x.exhaust > 0);
  const ev = b.events.filter((x) => x.t === 'exhaust');
  check(
    '耗尽：合成结果 3 点 → 对手 6 枚骰子被耗尽，其余不受影响',
    ev.length === 1 && ev[0].side === 1 && ev[0].slots.length === 6 && near(ev[0].dur, 11) && hitList.length === 6 && b.sides[1].board.filter(Boolean).length === 8,
    ev.length + ' / ' + hitList.length,
  );
  check('耗尽：己方骰子不受影响', b.sides[0].board.every((x) => !x || x.exhaust === 0));

  const c = arena(deck);
  const mine = put(c, 1, 0, 'fire', 1);
  const before = attackInterval(c, c.sides[1], 0, mine);
  mine.exhaust = 11;
  mine.exhaustSlow = 0.75;
  const after = attackInterval(c, c.sides[1], 0, mine);
  check('耗尽：出手间隔 ÷ (1 − 75%)（0.8 → 3.2 秒）', near(before, 0.8) && near(after, 3.2), before + ' / ' + after);

  const d = arena(deck, { exhaust: 15 });
  const m2 = put(d, 1, 0, 'fire', 1);
  m2.exhaust = 19;
  m2.exhaustSlow = 0.95;
  const iv2 = attackInterval(d, d.sides[1], 0, m2);
  check('耗尽：15 阶降低 95%，间隔 ×20（0.8 → 16 秒）', near(iv2, 16), String(iv2));

  const e = arena(deck);
  const m3 = put(e, 1, 0, 'fire', 1);
  m3.exhaust = 11;
  m3.exhaustSlow = 0.75;
  run(e, 11.5);
  const iv3 = attackInterval(e, e.sides[1], 0, m3);
  check('耗尽：持续时间结束后恢复正常（11 秒）', m3.exhaust === 0 && m3.exhaustSlow === 0 && near(iv3, 0.8), m3.exhaust + ' / ' + m3.exhaustSlow + ' / ' + iv3);

  const f = arena(deck);
  put(f, 0, 2, 'exhaust', 1);
  put(f, 0, 7, 'exhaust', 1);
  f.merge(0, 2, 7);
  check('耗尽：对手没有骰子时不发事件', !f.events.some((x) => x.t === 'exhaust'));

  // 6 阶（降低 77%）+ 2 级（持续 13 秒）命中已有 3 秒 / 75% 的骰子
  const g = arena(deck, { exhaust: 6 });
  const m4 = put(g, 1, 0, 'fire', 1);
  m4.exhaust = 3;
  m4.exhaustSlow = 0.75;
  g.sides[0].levels.exhaust = 2;
  put(g, 0, 2, 'exhaust', 1);
  put(g, 0, 7, 'exhaust', 1);
  g.merge(0, 2, 7);
  check('耗尽：重复命中取更长的剩余时间与更大的降低比例（13 秒 / 77%）', near(m4.exhaust, 13) && near(m4.exhaustSlow, 0.77), m4.exhaust + ' / ' + m4.exhaustSlow);

  const h = arena(deck);
  const miner = put(h, 1, 0, 'mine', 1);
  miner.cycle = 5;
  miner.exhaust = 11;
  miner.exhaustSlow = 0.75;
  run(h, 1);
  check('耗尽：不影响周期技能（矿工计时照常走）', near(miner.cycle, 4), String(miner.cycle));
}

// ———————————————————————— 狂战士：怪物数增伤与爆发 ————————————————————————
{
  const deck = ['berserker', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：狂战士 5 阶 1 级伤害 50、间隔 1 秒、爆发溅射 400%、持续 7 秒',
    DICE.berserker.startClass === 5 &&
      sim.stat(DICE.berserker, 'dmg', 5, 1) === 50 &&
      sim.stat(DICE.berserker, 'interval', 5, 1) === 1 &&
      sim.stat(DICE.berserker, 'berserkSplash', 5, 1) === 4 &&
      sim.stat(DICE.berserker, 'berserkDur', 5, 1) === 7,
  );
  check(
    '数据：狂战士伤害不随阶级提高；15 阶 5 级伤害 130、溅射 700%、持续 12 秒',
    sim.stat(DICE.berserker, 'dmg', 15, 1) === 50 &&
      sim.stat(DICE.berserker, 'dmg', 15, 5) === 130 &&
      near(sim.stat(DICE.berserker, 'berserkSplash', 15, 5), 7) &&
      sim.stat(DICE.berserker, 'berserkDur', 15, 5) === 12,
  );

  // 1 只怪物：+50%；4.5 秒出手 5 次
  const b = arena(deck);
  put(b, 0, 2, 'berserker', 1);
  foe(b, 0, 'common', TOP_MID);
  run(b, 4.5);
  check('狂战士：1 只怪物 +50%（4.5 秒 5 次，每次 75，共 375）', b.sides[0].damage === 375 && b.sides[0].bestHit === 75, b.sides[0].damage + ' / ' + b.sides[0].bestHit);

  // 4 只怪物：+200%；不足 10 只不爆发
  const c = arena(deck);
  const c1 = put(c, 0, 2, 'berserker', 1);
  for (let i = 0; i < 4; i++) foe(c, 0, 'common', TOP_MID - i * 2);
  run(c, 1);
  check('狂战士：4 只怪物 +200%（每次 150），不足 10 只不爆发', c.sides[0].damage === 150 && c1.berserk === 0 && !c.events.some((x) => x.t === 'berserk'), c.sides[0].damage + ' / ' + c1.berserk);

  // 12 只怪物：+500% 封顶并进入爆发；溅射 400% 命中半径 1.2 格内的 4 只
  const d = arena(deck);
  const d1 = put(d, 0, 2, 'berserker', 1);
  for (let i = 0; i < 12; i++) foe(d, 0, 'common', TOP_MID - i * 0.25);
  run(d, 1);
  const dev = d.events.filter((x) => x.t === 'berserk');
  check(
    '狂战士：12 只怪物 +500% 封顶（每次 300）并进入爆发，溅射 400% × 4 只（共 1100）',
    d.sides[0].bestHit === 300 && d.sides[0].damage === 1100 && dev.length === 1 && dev[0].side === 0 && dev[0].slot === 2 && dev[0].dur === 7 && d1.berserk > 0,
    d.sides[0].damage + ' / ' + d.sides[0].bestHit + ' / ' + dev.length,
  );

  // 双方怪物都计数
  const e = arena(deck);
  for (let i = 0; i < 5; i++) foe(e, 0, 'common', TOP_MID - i * 2);
  for (let i = 0; i < 5; i++) foe(e, 1, 'common', TOP_MID - i * 2);
  put(e, 0, 2, 'berserker', 1);
  run(e, 1);
  check('狂战士：怪物数统计双方（5 + 5 只 → +500% 并爆发）', e.sides[0].damage === 300 && e.events.some((x) => x.t === 'berserk' && x.side === 0), e.sides[0].damage + '');

  // 爆发计时：不出手时暂停
  const f = arena(deck);
  const f1 = put(f, 0, 2, 'berserker', 1);
  for (let i = 0; i < 10; i++) foe(f, 0, 'common', TOP_MID - i * 2);
  run(f, 0.1);
  const left = f1.berserk;
  f1.silence = 10;
  run(f, 3);
  const paused = f1.berserk;
  f1.silence = 0;
  run(f, 1);
  check('狂战士：爆发计时在被沉默时暂停，恢复后继续（7 → 暂停 → −1）', left > 6.8 && left <= 7 && near(paused, left) && near(f1.berserk, left - 1, 0.05), left + ' / ' + paused + ' / ' + f1.berserk);

  // 冷却 30 秒
  const g = arena(deck);
  const g1 = put(g, 0, 2, 'berserker', 1);
  for (let i = 0; i < 12; i++) foe(g, 0, 'common', TOP_MID - i * 0.25);
  run(g, 7.5);
  const cd = g1.berserkCd;
  run(g, 29);
  const mid = g1.berserk;
  run(g, 1.5);
  check('狂战士：爆发 7 秒后进入 30 秒冷却，冷却结束后再次爆发', cd > 29 && mid === 0 && g1.berserk > 0 && g.events.filter((x) => x.t === 'berserk').length === 2, cd + ' / ' + mid + ' / ' + g1.berserk);
}

// ———————————————————————— 孤独：只有点数最高的一枚出手 ————————————————————————
{
  const deck = ['solitude', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：孤独 5 阶 1 级伤害 200、间隔 1 秒、点数增伤 120%',
    DICE.solitude.startClass === 5 && sim.stat(DICE.solitude, 'dmg', 5, 1) === 200 && sim.stat(DICE.solitude, 'interval', 5, 1) === 1 && near(sim.stat(DICE.solitude, 'solitudeUp', 5, 1), 1.2),
  );
  check('数据：孤独 15 阶 5 级伤害 400、点数增伤 170%', sim.stat(DICE.solitude, 'dmg', 15, 5) === 400 && near(sim.stat(DICE.solitude, 'solitudeUp', 15, 5), 1.7));

  // 只有一枚：始终激活；1 点每次 200 × (1 + 120%) = 440
  const b = arena(deck);
  put(b, 0, 2, 'solitude', 1);
  foe(b, 0, 'common', TOP_MID);
  run(b, 4.5);
  check('孤独：只有一枚时出手，1 点每次 440（4.5 秒 5 次，共 2200）', b.solitudeActive(0, 2) && b.sides[0].damage === 2200 && b.sides[0].bestHit === 440, b.sides[0].damage + ' / ' + b.sides[0].bestHit);

  // 两枚：只有点数高的那枚出手；2 点每次 680，间隔 0.5 秒
  const c = arena(deck);
  put(c, 0, 2, 'solitude', 1);
  put(c, 0, 7, 'solitude', 2);
  foe(c, 0, 'common', TOP_MID);
  run(c, 4.5);
  const cs = [...new Set(c.events.filter((x) => x.t === 'attack').map((x) => x.slot))];
  check(
    '孤独：两枚时只有 2 点那枚出手（每次 680，4.5 秒 9 次，共 6120）',
    !c.solitudeActive(0, 2) && c.solitudeActive(0, 7) && cs.length === 1 && cs[0] === 7 && c.sides[0].damage === 6120,
    c.sides[0].damage + ' / ' + cs.join(','),
  );

  // 并列：取格号最小
  const d = arena(deck);
  put(d, 0, 7, 'solitude', 2);
  put(d, 0, 2, 'solitude', 2);
  foe(d, 0, 'common', TOP_MID);
  run(d, 4.5);
  const ds = [...new Set(d.events.filter((x) => x.t === 'attack').map((x) => x.slot))];
  check('孤独：点数并列时取格号最小的那枚（2 号格）', d.solitudeActive(0, 2) && !d.solitudeActive(0, 7) && ds.length === 1 && ds[0] === 2 && d.sides[0].damage === 6120, d.sides[0].damage + ' / ' + ds.join(','));

  // 7 点：200 × (1 + 120% × 7) = 1880
  const e = arena(deck);
  put(e, 0, 2, 'solitude', 7);
  foe(e, 0, 'common', TOP_MID);
  run(e, 1);
  check('孤独：7 点每次 1880（200 × (1 + 120% × 7)）', e.sides[0].bestHit === 1880, String(e.sides[0].bestHit));

  // 暴击只乘基础值：200 × (1 + 暴击伤害) + 240
  const f = arena(deck);
  put(f, 0, 2, 'solitude', 1);
  foe(f, 0, 'common', TOP_MID);
  f.rng.chance = () => true;
  run(f, 1);
  const crit = f.sides[0].critDmg;
  check(
    '孤独：暴击只乘基础值（200 × (1 + 暴击伤害) + 240）',
    f.sides[0].bestHit === Math.round(200 * (1 + crit / 100) + 240) && f.sides[0].bestHit !== Math.round(440 * (1 + crit / 100)),
    f.sides[0].bestHit + ' / ' + crit,
  );
}

// ———————————————————————— 屏障：挡下首领技能 ————————————————————————
{
  const deck = ['barrier', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：屏障 5 阶 1 级伤害 40、间隔 2.5 秒、单层挡下概率 1.5%',
    DICE.barrier.startClass === 5 && sim.stat(DICE.barrier, 'dmg', 5, 1) === 40 && sim.stat(DICE.barrier, 'interval', 5, 1) === 2.5 && near(sim.stat(DICE.barrier, 'barrierChance', 5, 1), 0.015),
  );
  check('数据：屏障 15 阶 5 级伤害 80、单层挡下概率 4.3%', sim.stat(DICE.barrier, 'dmg', 15, 5) === 80 && near(sim.stat(DICE.barrier, 'barrierChance', 15, 5), 0.043));

  const b = arena(deck);
  const b1 = put(b, 0, 2, 'barrier', 1);
  const b3 = put(b, 0, 7, 'barrier', 3);
  check('屏障：层数等于点数（1 点 1 层、3 点 3 层）', b1.barriers === 1 && b3.barriers === 3, b1.barriers + ' / ' + b3.barriers);

  const c = arena(deck);
  put(c, 0, 2, 'barrier', 1);
  foe(c, 0, 'common', TOP_MID);
  run(c, 6);
  check('屏障：照常攻击最前敌人（1 点每 2.5 秒一次，6 秒 3 次共 120）', c.sides[0].damage === 120 && c.sides[0].bestHit === 40, c.sides[0].damage + ' / ' + c.sides[0].bestHit);

  // 概率 = 单层概率 × 层数之和
  const d = arena(deck);
  put(d, 0, 2, 'barrier', 2);
  put(d, 0, 7, 'barrier', 1);
  d.rng.chance = (p) => p >= 0.045;
  const blocked = d.tryBarrier(0, 'silence');
  check(
    '屏障：概率 = 单层概率 × 层数之和（2 + 1 层 → 4.5%），达到即挡下并各少 1 层',
    blocked && d.sides[0].board[2].barriers === 1 && d.sides[0].board[7].barriers === 0 && d.events.some((x) => x.t === 'barrier' && x.side === 0 && x.boss === 'silence' && x.left === 1),
    d.sides[0].board[2].barriers + ' / ' + d.sides[0].board[7].barriers,
  );

  const e = arena(deck);
  put(e, 0, 2, 'barrier', 2);
  put(e, 0, 7, 'barrier', 1);
  e.rng.chance = (p) => p >= 0.046;
  check('屏障：概率不足时不挡下，层数不变', !e.tryBarrier(0, 'silence') && e.sides[0].board[2].barriers === 2 && e.sides[0].board[7].barriers === 1 && !e.events.some((x) => x.t === 'barrier'));

  // 上限 100%
  const f = arena(deck, { barrier: 15 });
  for (let i = 0; i < 5; i++) put(f, 0, i, 'barrier', 7);
  f.rng.chance = (p) => p >= 1;
  check('屏障：概率上限 100%（15 阶 35 层 → 封顶 1），挡下后各少 1 层', f.tryBarrier(0, 'silence') && f.sides[0].board.every((x) => !x || x.barriers === 6));

  // 降点：层数不超过新点数
  const g = arena(deck);
  const g1 = put(g, 0, 2, 'barrier', 3);
  g.rng.chance = () => true;
  g.tryBarrier(0, 'silence');
  g.reducePips(0, 2, 2, 'test');
  check('屏障：降点后层数不超过新点数（挡下后 2 层，3 点 → 1 点后剩 1 层）', g1.barriers === 1 && g1.pips === 1, g1.barriers + ' / ' + g1.pips);

  // 变形：层数按新类型重置
  const h = arena(deck);
  const h1 = put(h, 0, 2, 'barrier', 3);
  h.transformDie(0, 2, 'fire', 'test');
  const h2 = put(h, 0, 7, 'fire', 2);
  h.transformDie(0, 7, 'barrier', 'test');
  check('屏障：变形后层数按新类型重置（屏障 → 火焰 0 层，火焰 → 屏障 2 层）', h1.barriers === 0 && h2.barriers === 2, h1.barriers + ' / ' + h2.barriers);

  // 对照：没有屏障时首领技能正常施放
  const i = arena(deck);
  put(i, 0, 2, 'fire', 1);
  put(i, 0, 3, 'ice', 1);
  const bossA = i.spawnEnemy({ kind: 'boss', boss: 'silence', side: 0, hp: 1e9, speed: 0, dist: 5 });
  bossA.castT = 0.1;
  run(i, 0.5);
  check(
    '对照：没有屏障时首领技能正常施放（沉默 2 枚）',
    i.sides[0].board.filter((x) => x && x.silence > 0).length === 2 && i.events.some((x) => x.t === 'bossSkill' && x.side === 0 && x.boss === 'silence'),
    String(i.sides[0].board.filter((x) => x && x.silence > 0).length),
  );

  // 首领施法前判定：挡下后技能被跳过
  const j = arena(deck);
  const j1 = put(j, 0, 2, 'barrier', 5);
  put(j, 0, 3, 'fire', 1);
  const bossB = j.spawnEnemy({ kind: 'boss', boss: 'silence', side: 0, hp: 1e9, speed: 0, dist: 5 });
  bossB.castT = 0.1;
  j.rng.chance = (p) => p >= 0.075;
  run(j, 0.5);
  check(
    '屏障：首领施法前判定，挡下后技能被跳过（没有骰子被沉默）',
    j1.barriers === 4 && j.sides[0].board.every((x) => !x || x.silence === 0) && !j.events.some((x) => x.t === 'bossSkill') && j.events.some((x) => x.t === 'barrier' && x.side === 0 && x.boss === 'silence' && x.left === 4),
    j1.barriers + '',
  );

  // 狂暴首领的临死技能
  const k = arena(deck);
  const k1 = put(k, 0, 2, 'barrier', 5);
  const k2 = put(k, 0, 3, 'fire', 1);
  const bossC = k.spawnEnemy({ kind: 'boss', boss: 'knight', side: 0, hp: 1, speed: 0, dist: TOP_MID, berserk: true });
  bossC.castT = 1e9;
  k.rng.chance = (p) => p >= 0.075;
  run(k, 1);
  check(
    '屏障：狂暴首领的临死技能同样被挡下（骰子没有被变形）',
    bossC.dead && k1.type === 'barrier' && k2.type === 'fire' && !k.events.some((x) => x.t === 'transform') && k.events.some((x) => x.t === 'barrier' && x.boss === 'knight'),
    String(bossC.dead),
  );
}

// ———————————————————————— 赏金：标记与兑现 ————————————————————————
{
  const deck = ['bounty', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：赏金 5 阶 1 级伤害 30、间隔 1 秒、标记 70 SP',
    DICE.bounty.startClass === 5 && sim.stat(DICE.bounty, 'dmg', 5, 1) === 30 && sim.stat(DICE.bounty, 'interval', 5, 1) === 1 && sim.stat(DICE.bounty, 'bountySp', 5, 1) === 70,
  );
  check('数据：赏金 15 阶 5 级标记 390 SP', sim.stat(DICE.bounty, 'bountySp', 15, 5) === 390);

  // 合成：按结果点数给对手打标记
  const b = arena(deck);
  put(b, 0, 2, 'bounty', 1);
  put(b, 0, 7, 'bounty', 1);
  for (let i = 0; i < 8; i++) put(b, 1, i, 'fire', 1);
  b.merge(0, 2, 7);
  const bev = b.events.filter((x) => x.t === 'bounty');
  const marked = b.sides[1].board.filter((x) => x && x.marks.length === 1);
  check(
    '赏金：合成结果 2 点 → 对手 2 枚骰子各 1 层标记，每层 70 SP',
    bev.length === 1 && bev[0].side === 0 && bev[0].slots.length === 2 && bev[0].value === 70 && marked.length === 2 && marked.every((x) => x.marks[0].value === 70 && x.marks[0].owner === 0),
    bev.length + ' / ' + marked.length,
  );

  // 每枚最多 3 层；没有可标记的骰子时不发事件
  const c = arena(deck);
  put(c, 1, 0, 'fire', 1);
  put(c, 1, 1, 'fire', 1);
  for (let k = 0; k < 3; k++) c.markBounty(0, 2, 70);
  c.markBounty(0, 2, 70);
  check(
    '赏金：每枚最多叠 3 层，叠满后不再打标记也不发事件',
    c.sides[1].board[0].marks.length === 3 && c.sides[1].board[1].marks.length === 3 && c.events.filter((x) => x.t === 'bounty').length === 3,
    c.events.filter((x) => x.t === 'bounty').length + '',
  );

  // 兑现：合成（来源与目标都兑现），SP 归打标记的一方
  const d = arena(deck);
  put(d, 1, 0, 'fire', 1);
  d.markBounty(0, 2, 70);
  put(d, 1, 1, 'fire', 1);
  d.markBounty(0, 2, 100);
  d.merge(1, 0, 1);
  const col = d.events.filter((x) => x.t === 'bountyCollect');
  const merged = d.sides[1].board[1];
  check(
    '赏金：被标记的骰子合成时来源与目标都兑现，SP 归打标记的一方（170 + 100）',
    col.length === 2 &&
      d.sides[0].sp === 270 &&
      d.sides[1].sp === 0 &&
      merged !== null &&
      merged.pips === 2 &&
      merged.marks.length === 0 &&
      d.events.filter((x) => x.t === 'sp' && x.side === 0 && x.why === 'bounty').reduce((sum, x) => sum + x.amount, 0) === 270,
    col.length + ' / ' + d.sides[0].sp,
  );

  // 兑现：降点
  const e = arena(deck);
  put(e, 1, 0, 'fire', 3);
  e.markBounty(0, 1, 70);
  e.reducePips(1, 0, 1, 'test');
  check('赏金：被标记的骰子降点时兑现（70 SP）', e.sides[0].sp === 70 && e.sides[1].board[0].marks.length === 0 && e.sides[1].board[0].pips === 2, e.sides[0].sp + '');

  // 兑现：被摧毁
  const f = arena(deck);
  put(f, 1, 0, 'fire', 1);
  f.markBounty(0, 1, 70);
  f.reducePips(1, 0, 1, 'test');
  check(
    '赏金：被标记的骰子被摧毁时兑现（70 SP）',
    f.sides[0].sp === 70 && f.sides[1].board[0] === null && f.events.some((x) => x.t === 'bountyCollect' && x.side === 1 && x.slot === 0 && x.value === 70),
    f.sides[0].sp + '',
  );

  // 纯变形不兑现
  const g = arena(deck);
  const g1 = put(g, 1, 0, 'fire', 2);
  g.markBounty(0, 1, 70);
  g.transformDie(1, 0, 'ice', 'test');
  check('赏金：类型变化但点数不变不兑现', g1.marks.length === 1 && g.sides[0].sp === 0, g1.marks.length + ' / ' + g.sides[0].sp);

  // 每次出手赏金值翻倍，上限 8 倍
  const h = arena(deck);
  const h1 = put(h, 0, 2, 'bounty', 1);
  foe(h, 0, 'common', TOP_MID);
  run(h, 4.5);
  check('赏金：每次出手赏金值翻倍（70 → 560），上限为初始值的 8 倍', h1.bounty === 560 && h.sides[0].damage === 150, h1.bounty + ' / ' + h.sides[0].damage);

  // 两枚赏金合成取较大值
  const i = arena(deck);
  const i1 = put(i, 0, 2, 'bounty', 1);
  foe(i, 0, 'common', TOP_MID);
  run(i, 1.5);
  const i2 = put(i, 0, 7, 'bounty', 1);
  put(i, 1, 0, 'fire', 1);
  put(i, 1, 1, 'fire', 1);
  i.merge(0, 2, 7);
  const iev = i.events.filter((x) => x.t === 'bounty');
  check(
    '赏金：两枚赏金合成取较大的赏金值（280），按结果点数标记 2 枚',
    i1.bounty === 280 && i2.bounty === 70 && iev.length === 1 && iev[0].value === 280 && iev[0].slots.length === 2,
    i1.bounty + ' / ' + iev.length,
  );

  // 15 阶
  const j = arena(deck, { bounty: 15 });
  j.sides[0].levels.bounty = 5;
  const j1 = put(j, 0, 2, 'bounty', 1);
  foe(j, 0, 'common', TOP_MID);
  run(j, 4.5);
  check('赏金：15 阶初始 390，上限 3120；伤害仍是 30', j1.bounty === 3120 && j.sides[0].damage === 150, j1.bounty + ' / ' + j.sides[0].damage);

  // 对手的赏金标记我方：我方不拿 SP
  const k = arena(deck);
  put(k, 1, 2, 'bounty', 1);
  put(k, 1, 7, 'bounty', 1);
  put(k, 0, 0, 'fire', 1);
  put(k, 0, 1, 'fire', 1);
  k.merge(1, 2, 7);
  const k0 = k.sides[0].board[0];
  const k1 = k.sides[0].board[1];
  const before = k0.marks.length === 1 && k1.marks.length === 1 && k0.marks[0].owner === 1 && k1.marks[0].owner === 1;
  k.merge(0, 0, 1);
  check(
    '赏金：对手的赏金标记我方骰子，兑现时 SP 归对手',
    before && k0.marks.length === 0 && k1.marks.length === 0 && k.sides[0].sp === 0 && k.sides[1].sp === 140,
    before + ' / ' + k.sides[0].sp + ' / ' + k.sides[1].sp,
  );
}

// ———————————————————————— 烈焰：衰减、溅射、熄灭与重燃 ————————————————————————
{
  const deck = ['flame', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：烈焰 5 阶 1 级伤害 500、间隔 1.1 秒、每次衰减 2%、溅射 30%',
    DICE.flame.startClass === 5 &&
      sim.stat(DICE.flame, 'dmg', 5, 1) === 500 &&
      sim.stat(DICE.flame, 'interval', 5, 1) === 1.1 &&
      near(sim.stat(DICE.flame, 'decay', 5, 1), 0.02) &&
      near(sim.stat(DICE.flame, 'splashRate', 5, 1), 0.3),
  );
  check(
    '数据：烈焰 15 阶 5 级伤害 1400；衰减与溅射不随阶级变化',
    sim.stat(DICE.flame, 'dmg', 15, 5) === 500 + 50 * 10 + 100 * 4 &&
      near(sim.stat(DICE.flame, 'decay', 15, 5), 0.02) &&
      near(sim.stat(DICE.flame, 'splashRate', 15, 5), 0.3),
  );

  // 首次出手：满伤害 500，溅射 30% 命中 1.2 格内的另一只
  const b = arena(deck);
  const b1 = put(b, 0, 2, 'flame', 1);
  foe(b, 0, 'common', TOP_MID);
  foe(b, 0, 'common', TOP_MID - 0.5);
  run(b, 0.3);
  check(
    '烈焰：首次出手 500，溅射 30%（150）命中 1.2 格内的另一只，余烬降到 98%',
    b.sides[0].damage === 650 && b.sides[0].bestHit === 500 && near(b1.ember, 0.98),
    b.sides[0].damage + ' / ' + b1.ember,
  );

  // 伤害逐次衰减
  const c = arena(deck);
  const c1 = put(c, 0, 2, 'flame', 1);
  foe(c, 0, 'common', TOP_MID);
  run(c, 2.5);
  check(
    '烈焰：每次出手伤害衰减 2%（500 + 490 + 480 = 1470），余烬降到 94%',
    c.sides[0].damage === 1470 && near(c1.ember, 0.94),
    c.sides[0].damage + ' / ' + c1.ember,
  );

  // 50 次出手后熄灭，熄灭后不再出手
  const d = arena(deck);
  const d1 = put(d, 0, 2, 'flame', 1);
  foe(d, 0, 'common', TOP_MID);
  run(d, 56);
  const ext = d.events.filter((x) => x.t === 'extinguish');
  check(
    '烈焰：出手 50 次后熄灭（合计 12750），熄灭后不再出手',
    d.sides[0].damage === 12750 && d1.ember === 0 && ext.length === 1 && ext[0].side === 0 && ext[0].slot === 2,
    d.sides[0].damage + ' / ' + d1.ember + ' / ' + ext.length,
  );

  // 重燃：熄灭的烈焰拖到燃烧的烈焰上，点数不变、不触发合成
  const e = arena(deck);
  const e1 = put(e, 0, 2, 'flame', 1);
  const e2 = put(e, 0, 7, 'flame', 3);
  e1.ember = 0;
  const reverse = e.canRekindle(0, 7, 2);
  const ok = e.rekindle(0, 2, 7);
  const rev = e.events.filter((x) => x.t === 'rekindle');
  check(
    '烈焰：熄灭的烈焰拖到燃烧的烈焰上可以重燃（点数不变、不触发合成），反向拖不重燃',
    ok && !reverse && e1.ember === 1 && e2.ember === 1 && e1.pips === 1 && e2.pips === 3 && e.sides[0].board[7] === e2 && rev.length === 1 && rev[0].slot === 2 && rev[0].from === 7,
    e1.ember + ' / ' + e2.pips + ' / ' + rev.length,
  );

  // 点数相同仍按合成处理
  const g = arena(deck);
  const g1 = put(g, 0, 2, 'flame', 2);
  put(g, 0, 7, 'flame', 2);
  g1.ember = 0;
  check('烈焰：点数相同的烈焰仍按合成处理，不能重燃', !g.canRekindle(0, 2, 7) && g.canMerge(0, 2, 7));

  // 被沉默不能重燃；降点与变形后余烬回满
  const h = arena(deck);
  const h1 = put(h, 0, 2, 'flame', 2);
  put(h, 0, 7, 'flame', 3);
  h1.ember = 0;
  h1.silence = 5;
  const silenced = h.canRekindle(0, 2, 7);
  h1.silence = 0;
  h.reducePips(0, 2, 1, 'test');
  check('烈焰：被沉默时不能重燃；点数变化后余烬回满', !silenced && h1.ember === 1 && h1.pips === 1, h1.ember + ' / ' + h1.pips);

  const k = arena(deck);
  const k1 = put(k, 0, 2, 'fire', 2);
  k.transformDie(0, 2, 'flame', 'test');
  check('烈焰：变形出来的烈焰余烬是满的', k1.type === 'flame' && k1.ember === 1, k1.type + ' / ' + k1.ember);
}

// ———————————————————————— 滚石：固定 15 秒、穿透、眩晕 ————————————————————————
{
  const deck = ['rock', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：滚石 5 阶 1 级伤害 400、每 15 秒一颗、眩晕概率 10%',
    DICE.rock.startClass === 5 && sim.stat(DICE.rock, 'rockDmg', 5, 1) === 400 && sim.stat(DICE.rock, 'rockCd', 5, 1) === 15 && near(sim.stat(DICE.rock, 'stunChance', 5, 1), 0.1),
  );
  check(
    '数据：滚石 15 阶 5 级伤害 1800、眩晕概率 32%；间隔固定 15 秒',
    sim.stat(DICE.rock, 'rockDmg', 15, 5) === 400 + 100 * 10 + 100 * 4 &&
      near(sim.stat(DICE.rock, 'stunChance', 15, 5), 0.32) &&
      sim.stat(DICE.rock, 'rockCd', 15, 5) === 15,
  );

  // 没有普通攻击；滚石从终点滚到起点，碰到的每只敌人各受一次伤害（不暴击），不影响对手场地
  const b = arena(deck);
  put(b, 0, 2, 'rock', 1);
  foe(b, 0, 'common', 5);
  foe(b, 0, 'common', 12);
  const other = foe(b, 1, 'common', 5);
  run(b, 15 + (PATH_LENGTH - 5) / sim.ROCK_SPEED + 0.3);
  check(
    '滚石：没有普通攻击；滚石扫过的每只敌人各受一次 400 伤害（不暴击），对手场地的怪物不受影响',
    b.sides[0].damage === 800 &&
      other.hp === 1e9 &&
      !b.events.some((x) => x.t === 'attack' && x.kind === 'rock') &&
      !b.events.some((x) => x.t === 'hit' && x.crit) &&
      b.events.filter((x) => x.t === 'boulder').length === 1,
    b.sides[0].damage + ' / ' + b.events.filter((x) => x.t === 'boulder').length,
  );

  // 伤害按点数；滚出后独立存在
  const c = arena(deck);
  put(c, 0, 2, 'rock', 3);
  foe(c, 0, 'common', 5);
  run(c, 15.5);
  c.sides[0].board[2] = null;
  c.boardChanged(0);
  run(c, 3.4);
  check('滚石：伤害按点数（3 点 → 1200），骰子被移除后滚石继续滚完', c.sides[0].damage === 1200, c.sides[0].damage + '');

  // 眩晕：普通怪眩晕 1 秒，首领不会被眩晕
  const s = arena(deck);
  s.rng.chance = () => true;
  put(s, 0, 2, 'rock', 1);
  const sm = foe(s, 0, 'common', 5);
  const sb = foe(s, 0, 'boss', 5);
  run(s, 15 + (PATH_LENGTH - 5) / sim.ROCK_SPEED + 0.1);
  check('滚石：普通怪被眩晕 1 秒，首领不会被眩晕', sm.frozen > 0.8 && sm.frozen <= 1 && sb.frozen === 0, sm.frozen + ' / ' + sb.frozen);

  // 固定 15 秒一颗，不随点数变化
  const t = arena(deck);
  put(t, 0, 2, 'rock', 7);
  run(t, 31);
  const rolled = t.events.filter((x) => x.t === 'boulder').length;
  check('滚石：每 15 秒滚出一颗（31 秒 2 颗），间隔不随点数变化', rolled === 2, rolled + '');
}

// ———————————————————————— 治疗：合成时治疗对手场上的怪物 ————————————————————————
{
  const deck = ['healing', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：治疗 5 阶 1 级伤害 20、间隔 0.8 秒、回复 10%',
    DICE.healing.startClass === 5 && sim.stat(DICE.healing, 'dmg', 5, 1) === 20 && sim.stat(DICE.healing, 'interval', 5, 1) === 0.8 && near(sim.stat(DICE.healing, 'healPct', 5, 1), 0.1),
  );
  check(
    '数据：治疗 15 阶 5 级伤害 150、回复 16.5%',
    sim.stat(DICE.healing, 'dmg', 15, 5) === 20 + 5 * 10 + 20 * 4 && near(sim.stat(DICE.healing, 'healPct', 15, 5), 0.165),
  );

  // 照常攻击
  const b = arena(deck);
  put(b, 0, 2, 'healing', 1);
  foe(b, 0, 'common', TOP_MID);
  run(b, 4.1);
  check('治疗：照常攻击最前敌人（1 点每 0.8 秒一次，4.1 秒 5 次共 100）', b.sides[0].damage === 100, b.sides[0].damage + '');

  // 合成：治疗对手场上的所有怪物（含首领），按最大生命回复，不超过最大生命
  const c = arena(deck);
  put(c, 0, 2, 'healing', 1);
  put(c, 0, 7, 'healing', 1);
  const m1 = foe(c, 1, 'common', 5, 1000);
  const m2 = foe(c, 1, 'common', 9, 1000);
  const boss = foe(c, 1, 'boss', 12, 1000);
  const mine = foe(c, 0, 'common', 5, 1000);
  m1.hp = 500;
  boss.hp = 200;
  mine.hp = 500;
  c.merge(0, 2, 7);
  const hf = c.events.filter((x) => x.t === 'healField');
  check(
    '治疗：合成 2 点 → 对手场上每只怪物回复 20% 最大生命（含首领），满血的不超过上限，我方怪物不受影响',
    m1.hp === 700 && m2.hp === 1000 && boss.hp === 400 && mine.hp === 500 && hf.length === 1 && hf[0].side === 0 && hf[0].target === 1 && near(hf[0].pct, 0.2) && hf[0].count === 2,
    m1.hp + ' / ' + m2.hp + ' / ' + boss.hp + ' / ' + mine.hp + ' / ' + hf[0].count,
  );
  const healed = c.events.filter((x) => x.t === 'hit' && x.heal);
  check('治疗：回复以治疗飘字事件发出（2 只各 +200）', healed.length === 2 && healed.every((x) => x.amount === 200 && x.side === 0), healed.length + '');

  // 合成其他骰子不治疗
  const d = arena(deck);
  put(d, 0, 2, 'fire', 1);
  put(d, 0, 7, 'fire', 1);
  const dm = foe(d, 1, 'common', 5, 1000);
  dm.hp = 500;
  d.merge(0, 2, 7);
  check('治疗：合成其他骰子不会治疗对手的怪物', dm.hp === 500 && !d.events.some((x) => x.t === 'healField'), dm.hp + '');

  // 对手合成治疗骰时回复我方场上的怪物
  const e = arena(deck);
  put(e, 1, 2, 'healing', 1);
  put(e, 1, 7, 'healing', 1);
  const em = foe(e, 0, 'common', 5, 1000);
  em.hp = 500;
  e.merge(1, 2, 7);
  check('治疗：对手合成治疗骰时回复我方场上的怪物（20% × 1000 = 200）', em.hp === 700 && e.events.some((x) => x.t === 'healField' && x.side === 1 && x.target === 0), em.hp + '');

  // 回复量随合成结果点数提高
  const f = arena(deck);
  put(f, 0, 2, 'healing', 3);
  put(f, 0, 7, 'healing', 3);
  const fm = foe(f, 1, 'common', 5, 1000);
  fm.hp = 100;
  f.merge(0, 2, 7);
  check('治疗：回复量随合成结果点数提高（4 点 → 40% × 1000 = 400）', fm.hp === 500 && near(f.events.filter((x) => x.t === 'healField')[0].pct, 0.4), fm.hp + '');
}

// ———————————————————————— 噤声：合成时噤声对手的骰子 ————————————————————————
{
  const deck = ['silence', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：噤声 7 阶 1 级伤害 50、间隔 1.5 秒、每点噤声 1 枚、持续 10 秒',
    DICE.silence.startClass === 7 && sim.stat(DICE.silence, 'dmg', 7, 1) === 50 && sim.stat(DICE.silence, 'interval', 7, 1) === 1.5 &&
      sim.stat(DICE.silence, 'silenceTargets', 7, 1) === 1 && sim.stat(DICE.silence, 'silenceDur', 7, 1) === 10,
  );
  check(
    '数据：噤声 15 阶 5 级伤害 250、持续 16 秒',
    sim.stat(DICE.silence, 'dmg', 15, 5) === 50 + 10 * 8 + 30 * 4 && near(sim.stat(DICE.silence, 'silenceDur', 15, 5), 16),
  );

  // 照常攻击
  const b = arena(deck);
  put(b, 0, 2, 'silence', 1);
  foe(b, 0, 'common', TOP_MID);
  run(b, 4.1);
  check('噤声：照常攻击最前敌人（1 点每 1.5 秒一次，4.1 秒 3 次共 150）', b.sides[0].damage === 150, b.sides[0].damage + '');

  // 合成 2 点：对手 2 枚骰子被噤声 10 秒，第 3 枚不受影响
  const c = arena(deck);
  put(c, 0, 2, 'silence', 1);
  put(c, 0, 7, 'silence', 1);
  put(c, 1, 0, 'fire', 1);
  put(c, 1, 1, 'fire', 3);
  put(c, 1, 2, 'ice', 5);
  c.merge(0, 2, 7);
  const ev = c.events.filter((x) => x.t === 'silence');
  const silenced = [c.sides[1].board[0].silence, c.sides[1].board[1].silence, c.sides[1].board[2].silence];
  check(
    '噤声：合成 2 点 → 对手 2 枚骰子被噤声 10 秒（第 3 枚不受影响）',
    ev.length === 1 && ev[0].side === 1 && ev[0].by === 0 && ev[0].slots.length === 2 && near(ev[0].dur, 10) &&
      silenced.filter((v) => near(v, 10)).length === 2 && silenced.filter((v) => v === 0).length === 1,
    silenced.join(' / '),
  );

  // 被噤声的骰子不出手、不能合成
  const d = arena(deck);
  put(d, 0, 2, 'silence', 1);
  put(d, 0, 7, 'silence', 1);
  put(d, 1, 0, 'fire', 1);
  put(d, 1, 1, 'fire', 1);
  foe(d, 1, 'common', TOP_MID);
  d.merge(0, 2, 7);
  run(d, 3);
  check('噤声：被噤声的骰子不出手（3 秒内对手伤害 0）', d.sides[1].damage === 0, d.sides[1].damage + '');
  check('噤声：被噤声的骰子不能参与合成', !d.canMerge(1, 0, 1));

  // 已噤声的骰子不会重复被噤声
  const e = arena(deck);
  put(e, 0, 2, 'silence', 1);
  put(e, 0, 7, 'silence', 1);
  put(e, 1, 0, 'fire', 1);
  put(e, 1, 1, 'fire', 1);
  e.merge(0, 2, 7);
  run(e, 4);
  put(e, 0, 3, 'silence', 1);
  put(e, 0, 8, 'silence', 1);
  e.merge(0, 3, 8);
  check(
    '噤声：只挑尚未被噤声的骰子，已噤声的不重复计时',
    e.events.filter((x) => x.t === 'silence').length === 1 && near(e.sides[1].board[0].silence, 6) && near(e.sides[1].board[1].silence, 6),
    e.sides[1].board[0].silence + ' / ' + e.sides[1].board[1].silence,
  );

  // 数量不足时只噤声已有的
  const f = arena(deck);
  put(f, 0, 2, 'silence', 2);
  put(f, 0, 7, 'silence', 2);
  put(f, 1, 0, 'fire', 1);
  f.merge(0, 2, 7);
  check(
    '噤声：对手只有 1 枚骰子时只噤声 1 枚（3 点合成）',
    f.events.filter((x) => x.t === 'silence')[0].slots.length === 1 && near(f.sides[1].board[0].silence, 10),
  );

  // 噤声随时间结束，骰子恢复出手
  const g = arena(deck);
  put(g, 0, 2, 'silence', 1);
  put(g, 0, 7, 'silence', 1);
  put(g, 1, 0, 'fire', 1);
  foe(g, 1, 'common', TOP_MID);
  g.merge(0, 2, 7);
  run(g, 10.6);
  check('噤声：10 秒后解除，骰子恢复出手（一次 34）', g.sides[1].board[0].silence === 0 && g.sides[1].damage === 34, g.sides[1].damage + '');
}

// ———————————————————————— 王室：合成时改造对手的骰子 ————————————————————————
{
  const deck = ['royal', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：王室 7 阶 1 级伤害 30、间隔 1.5 秒、每点改造 2 枚',
    DICE.royal.startClass === 7 && sim.stat(DICE.royal, 'dmg', 7, 1) === 30 && sim.stat(DICE.royal, 'interval', 7, 1) === 1.5 &&
      sim.stat(DICE.royal, 'royalTargets', 7, 1) === 2,
  );
  check('数据：王室 15 阶 5 级伤害 270', sim.stat(DICE.royal, 'dmg', 15, 5) === 30 + 20 * 8 + 20 * 4);

  const b = arena(deck);
  put(b, 0, 2, 'royal', 1);
  foe(b, 0, 'common', TOP_MID);
  run(b, 4.1);
  check('王室：照常攻击最前敌人（4.1 秒 3 次共 90）', b.sides[0].damage === 90, b.sides[0].damage + '');

  // 合成 2 点 → 对手 4 枚骰子被改造，点数不变，类型取对手卡组
  const c = arena(deck);
  put(c, 0, 2, 'royal', 1);
  put(c, 0, 7, 'royal', 1);
  const before = [0, 1, 2, 3, 4].map((i) => put(c, 1, i, 'fire', 1 + (i % 3)).pips);
  c.merge(0, 2, 7);
  const ev = c.events.filter((x) => x.t === 'royal');
  const changed = c.events.filter((x) => x.t === 'transform' && x.why === 'royal');
  const after = [0, 1, 2, 3, 4].map((i) => c.sides[1].board[i]);
  check(
    '王室：合成 2 点 → 对手 4 枚骰子被改造，点数不变，类型都来自对手卡组',
    ev.length === 1 && ev[0].side === 1 && ev[0].by === 0 && ev[0].slots.length === 4 && changed.length === 4 &&
      after.every((d, i) => d.pips === before[i] && deck.includes(d.type)),
    changed.length + ' 枚：' + after.map((d) => d.type).join(' / '),
  );

  // 改造数量按合成结果点数：3 点合成 → 4 点 → 8 枚，对手只有 6 枚时全部改造
  const d = arena(deck);
  put(d, 0, 2, 'royal', 3);
  put(d, 0, 7, 'royal', 3);
  for (let i = 0; i < 6; i++) put(d, 1, i, 'fire', 1);
  d.merge(0, 2, 7);
  check(
    '王室：改造数量 = 2 × 合成结果点数（4 点 → 8 枚，对手只有 6 枚时全部改造）',
    d.events.filter((x) => x.t === 'royal')[0].slots.length === 6 && d.events.filter((x) => x.t === 'transform' && x.why === 'royal').length === 6,
  );
}

// ———————————————————————— 连击：合成叠连击数，伤害随连击数提高 ————————————————————————
{
  const deck = ['combo', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：连击 7 阶 1 级伤害 50、间隔 1.2 秒、每层连击伤害 8',
    DICE.combo.startClass === 7 && sim.stat(DICE.combo, 'dmg', 7, 1) === 50 && sim.stat(DICE.combo, 'interval', 7, 1) === 1.2 &&
      sim.stat(DICE.combo, 'comboDmg', 7, 1) === 8,
  );
  check(
    '数据：连击 15 阶 5 级伤害 170、每层连击伤害 28',
    sim.stat(DICE.combo, 'dmg', 15, 5) === 50 + 10 * 8 + 10 * 4 && sim.stat(DICE.combo, 'comboDmg', 15, 5) === 8 + 2 * 8 + 1 * 4,
  );

  // 无连击时照常攻击：0.25 / 1.45 / 2.65 / 3.85 共 4 次
  const b = arena(deck);
  put(b, 0, 2, 'combo', 1);
  foe(b, 0, 'common', TOP_MID);
  run(b, 4.1);
  check('连击：无连击时照常攻击（4.1 秒 4 次共 200）', b.sides[0].damage === 200 && b.sides[0].combo === 0, b.sides[0].damage + '');

  // 合成连击骰 +1；合成其他骰子不变
  const c = arena(deck);
  put(c, 0, 2, 'combo', 1);
  put(c, 0, 7, 'combo', 1);
  put(c, 0, 3, 'fire', 1);
  put(c, 0, 8, 'fire', 1);
  c.merge(0, 2, 7);
  const ev = c.events.filter((x) => x.t === 'combo');
  check('连击：合成连击骰 → 连击数 +1 并发出事件', c.sides[0].combo === 1 && ev.length === 1 && ev[0].side === 0 && ev[0].count === 1 && ev[0].delta === 1);
  c.merge(0, 3, 8);
  check('连击：合成其他骰子不增加连击数', c.sides[0].combo === 1 && c.events.filter((x) => x.t === 'combo').length === 1);

  // 伤害 = 基础 + 连击数 × 每层
  const d = arena(deck);
  put(d, 0, 2, 'combo', 1);
  foe(d, 0, 'common', TOP_MID);
  d.sides[0].combo = 3;
  run(d, 1.0);
  check('连击：伤害 = 基础 50 + 连击数 3 × 8 = 74', d.sides[0].damage === 74, d.sides[0].damage + '');

  // 所有连击骰共享连击数
  const e = arena(deck);
  put(e, 0, 2, 'combo', 1);
  put(e, 0, 7, 'combo', 1);
  foe(e, 0, 'common', TOP_MID);
  e.sides[0].combo = 2;
  run(e, 1.0);
  check('连击：两枚连击骰都按连击数加伤害（各 50 + 16 = 66，共 132）', e.sides[0].damage === 132, e.sides[0].damage + '');

  // 连击骰离场不清零；换位不触发
  const f = arena(deck);
  put(f, 0, 2, 'combo', 1);
  put(f, 0, 7, 'combo', 1);
  f.merge(0, 2, 7);
  f.sides[0].board[7] = null;
  f.boardChanged(0);
  check('连击：连击骰离场后连击数保留', f.sides[0].combo === 1);
  const g = arena(deck);
  put(g, 0, 2, 'combo', 1);
  put(g, 0, 7, 'switch', 1);
  g.merge(0, 2, 7);
  check('连击：换位不触发连击', g.sides[0].combo === 0 && g.events.some((x) => x.t === 'swap'));
}

// ———————————————————————— 时间：降低对手骰子的攻速 ————————————————————————
{
  const deck = ['time', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：时间 7 阶 1 级伤害 10、间隔 1.0 秒、攻速降低 4%',
    DICE.time.startClass === 7 && sim.stat(DICE.time, 'dmg', 7, 1) === 10 && sim.stat(DICE.time, 'interval', 7, 1) === 1 &&
      near(sim.stat(DICE.time, 'atkDown', 7, 1), 0.04),
  );
  check('数据：时间 15 阶 5 级攻速降低 28%', near(sim.stat(DICE.time, 'atkDown', 15, 5), 0.28));

  const b = arena(deck);
  put(b, 0, 2, 'time', 1);
  foe(b, 0, 'common', TOP_MID);
  run(b, 4.1);
  check('时间：照常攻击最前敌人（1 点每 1 秒一次，4.1 秒 4 次共 40）', b.sides[0].damage === 40, b.sides[0].damage + '');

  // 范围按我方点数最高的时间骰；多枚叠加
  const c = arena(deck);
  put(c, 0, 0, 'time', 2);
  put(c, 0, 1, 'time', 5);
  check(
    '时间：对手点数 ≤ 我方最高点数时间骰（5 点）的骰子受影响，更高的不受影响，我方自己的骰子不受影响',
    near(c.timeDown(1, 1), 0.08) && near(c.timeDown(1, 5), 0.08) && c.timeDown(1, 6) === 0 && c.timeDown(0, 1) === 0,
    c.timeDown(1, 1) + ' / ' + c.timeDown(1, 6) + ' / ' + c.timeDown(0, 1),
  );
  // 15 阶已解锁「时间偷取」：与最高点数（2 点）相同的对手骰子免疫，所以查 1 点
  const cap = arena(deck, { time: 15 });
  cap.sides[0].levels.time = 5;
  for (let i = 0; i < 4; i++) put(cap, 0, i, 'time', i === 0 ? 2 : 1);
  check(
    '时间：合计上限 95%（4 枚 × 28% = 112% → 95%），同点数对手骰子免疫',
    near(cap.timeDown(1, 1), 0.95) && cap.timeDown(1, 2) === 0,
    cap.timeDown(1, 1) + ' / ' + cap.timeDown(1, 2),
  );

  // 实际效果：对手 3 点寒冰每 0.5 秒出手一次，3.3 秒内由 7 次降到 6 次
  const d = arena(deck);
  put(d, 1, 0, 'ice', 3);
  foe(d, 1, 'common', TOP_MID);
  const iceHit = Math.round(d.statOf(1, 'ice', 'dmg'));
  run(d, 3.3);
  const base = d.sides[1].damage;
  const e = arena(deck);
  put(e, 0, 0, 'time', 3);
  put(e, 1, 0, 'ice', 3);
  foe(e, 1, 'common', TOP_MID);
  run(e, 3.3);
  check(
    '时间：对手 3 点寒冰 3.3 秒内由 7 次降到 6 次（每击 ' + iceHit + '）',
    base === iceHit * 7 && e.sides[1].damage === iceHit * 6,
    base + ' / ' + e.sides[1].damage,
  );

  // 周期技能也变慢：对手的滚石（15 秒固定间隔）
  const f = arena(deck);
  put(f, 1, 0, 'rock', 1);
  run(f, 15.2);
  const g = arena(deck);
  put(g, 0, 0, 'time', 1);
  put(g, 1, 0, 'rock', 1);
  run(g, 15.2);
  check(
    '时间：周期技能也变慢（对手滚石 15 秒固定间隔，4% 时 15.2 秒还没滚出）',
    f.events.some((x) => x.t === 'boulder') && !g.events.some((x) => x.t === 'boulder'),
  );

  // 被噤声的时间骰仍然生效；状态计时不受影响
  const h = arena(deck);
  put(h, 0, 0, 'time', 3);
  h.sides[0].board[0].silence = 5;
  check('时间：被噤声的时间骰仍然提供减益', near(h.timeDown(1, 1), 0.04), h.timeDown(1, 1) + '');
  const i2 = arena(deck);
  put(i2, 0, 0, 'time', 3);
  put(i2, 1, 0, 'fire', 1);
  i2.sides[1].board[0].silence = 10;
  run(i2, 10.2);
  check('时间：状态计时不受影响（对手被噤声 10 秒后准时解除）', i2.sides[1].board[0].silence === 0, i2.sides[1].board[0].silence + '');
}

// ———————————————————————— 急流：提高对手怪物的移速 ————————————————————————
{
  const deck = ['flow', 'fire', 'ice', 'iron', 'poison'];
  check(
    '数据：急流 7 阶 1 级对手移速 +7%，不攻击',
    DICE.flow.startClass === 7 && DICE.flow.target === 'none' && near(sim.stat(DICE.flow, 'flowUp', 7, 1), 0.07),
  );
  check('数据：急流 15 阶 5 级基础 13% + 强化 10% = 23%', near(sim.stat(DICE.flow, 'flowUp', 15, 5), 0.23));

  const b = arena(deck);
  put(b, 0, 2, 'flow', 1);
  foe(b, 0, 'common', TOP_MID);
  run(b, 4);
  check('急流：不攻击（4 秒内我方伤害 0）', b.sides[0].damage === 0, b.sides[0].damage + '');

  // 公式：(基础 + 每阶级) × 点数 + 每强化，多枚累加
  const c = arena(deck);
  put(c, 0, 0, 'flow', 3);
  check('急流：1 枚 3 点 → 21%', near(c.flowUp(0), 0.21), c.flowUp(0) + '');
  put(c, 0, 1, 'flow', 1);
  check('急流：多枚累加（3 点 + 1 点 → 28%）', near(c.flowUp(0), 0.28), c.flowUp(0) + '');
  const d = arena(deck, { flow: 15 });
  d.sides[0].levels.flow = 5;
  put(d, 0, 0, 'flow', 1);
  check('急流：15 阶 5 级 1 点 → 13% + 10% = 23%', near(d.flowUp(0), 0.23), d.flowUp(0) + '');

  // 上限 1000%
  const e = arena(deck, { flow: 15 });
  e.sides[0].levels.flow = 5;
  for (let i = 0; i < 15; i++) put(e, 0, i, 'flow', 7);
  check('急流：合计上限 +1000%（15 枚 7 点 15 阶 5 级 = 1515% → 1000%）', near(e.flowUp(0), 10), e.flowUp(0) + '');

  // 只影响对手的怪物；与减速叠加；定身时仍为 0
  const f = arena(deck);
  put(f, 0, 0, 'flow', 1);
  const mine = foe(f, 0, 'common', 5, 1e9, 1);
  const theirs = foe(f, 1, 'common', 5, 1e9, 1);
  check('急流：只提高对手怪物的移速（我方 1.00，对手 1.07）', near(f.enemySpeed(mine), 1) && near(f.enemySpeed(theirs), 1.07));
  theirs.frost = 3;
  theirs.frostVal = 0.1;
  check('急流：与减速叠加（30% 减速 + 7% 加速 = 0.749）', near(f.enemySpeed(theirs), 0.7 * 1.07), f.enemySpeed(theirs) + '');
  theirs.locked = 1;
  check('急流：定身时速度仍为 0', f.enemySpeed(theirs) === 0);
}

// ———————————————————————— v1.5：核弹 ————————————————————————
{
  const deck = ['nuclear', 'nuclear', 'nuclear', 'nuclear', 'nuclear'];
  check(
    '数据：核弹 7 阶 1 级伤害 50、间隔 1.0 秒、核弹伤害 20%、范围 100%',
    DICE.nuclear.startClass === 7 && sim.stat(DICE.nuclear, 'dmg', 7, 1) === 50 && sim.stat(DICE.nuclear, 'interval', 7, 1) === 1 &&
      sim.stat(DICE.nuclear, 'nukeDmg', 7, 1) === 20 && sim.stat(DICE.nuclear, 'nukeRange', 7, 1) === 100,
  );
  check(
    '数据：核弹 15 阶 5 级伤害 210、间隔 0.92 秒、核弹伤害 32%、范围 120%',
    sim.stat(DICE.nuclear, 'dmg', 15, 5) === 50 + 10 * 8 + 20 * 4 && near(sim.stat(DICE.nuclear, 'interval', 15, 5), 0.92) &&
      sim.stat(DICE.nuclear, 'nukeDmg', 15, 5) === 20 + 1.5 * 8 && sim.stat(DICE.nuclear, 'nukeRange', 15, 5) === 100 + 5 * 4,
  );

  // 合成时向最前方的敌人投核弹：半径 4 格内的普通 / 大型怪即死（SP × 1.5，不送幽灵），首领按最大生命比例受伤
  const b = arena(deck);
  put(b, 0, 0, 'nuclear', 1);
  put(b, 0, 1, 'nuclear', 1);
  const inside = foe(b, 0, 'common', 8, 1000);
  const front = foe(b, 0, 'big', 12, 5000);
  const outside = foe(b, 0, 'common', 7, 1000);
  const boss = foe(b, 0, 'boss', 11, 1e6);
  b.merge(0, 0, 1);
  check('核弹：半径 4 格内的普通与大型怪即死，4 格外的不受影响', inside.dead && front.dead && !outside.dead && outside.hp === 1000);
  check('核弹：首领按最大生命 × 20% × 点数受伤（100 万 × 20% × 2 = 40 万）', boss.hp === 1e6 - 400000, boss.hp + '');
  check('核弹：击杀 SP × 1.5（2 只 × 15）', b.sides[0].sp === 30, b.sides[0].sp + '');
  check('核弹：不送幽灵，被击杀的怪照常出现在对手场地', b.enemiesOn(1).length === 2 && !b.enemiesOn(1).some((e) => e.kind === 'ghost'));
  check('核弹：事件带半径与即死数量', b.events.some((x) => x.t === 'nuke' && x.radius === 4 && x.kills === 2 && x.mini === false));

  // 强化提高范围；阶级提高首领伤害
  const c = arena(deck, { nuclear: 15 });
  c.sides[0].levels.nuclear = 5;
  put(c, 0, 0, 'nuclear', 2);
  put(c, 0, 1, 'nuclear', 2);
  const boss2 = foe(c, 0, 'boss', 12, 1e6);
  const edge = foe(c, 0, 'common', 7.3, 1000);
  const out = foe(c, 0, 'common', 7, 1000);
  c.merge(0, 0, 1);
  check('核弹：15 阶 5 级范围 4.8 格、首领伤害 32% × 3 点（剩 4 万）', edge.dead && !out.dead && boss2.hp === 40000, boss2.hp + '');

  // 没有敌人时不投
  const d = arena(deck);
  put(d, 0, 0, 'nuclear', 1);
  put(d, 0, 1, 'nuclear', 1);
  d.merge(0, 0, 1);
  check('核弹：己方没有敌人时不投核弹', !d.events.some((x) => x.t === 'nuke'));
}

// ———————————————————————— v1.5：泡泡 ————————————————————————
{
  const deck = ['bubble', 'bubble', 'bubble', 'bubble', 'bubble'];
  check(
    '数据：泡泡 7 阶 1 级伤害 50、间隔 1.0 秒、每层暴击加成 10%',
    DICE.bubble.startClass === 7 && sim.stat(DICE.bubble, 'dmg', 7, 1) === 50 && sim.stat(DICE.bubble, 'interval', 7, 1) === 1 &&
      near(sim.stat(DICE.bubble, 'bubbleCrit', 7, 1), 0.1),
  );
  check('数据：泡泡 15 阶 5 级伤害 90、每层暴击加成 34%', sim.stat(DICE.bubble, 'dmg', 15, 5) === 50 + 10 * 4 && near(sim.stat(DICE.bubble, 'bubbleCrit', 15, 5), 0.1 + 0.03 * 8 + 0.03 * 4));

  // 召唤出来的泡泡骰自带一层
  const b = arena(deck);
  b.sides[0].sp = 1000;
  b.summon(0);
  const first = b.sides[0].board.find(Boolean);
  check('泡泡：召唤出来的泡泡骰自带一层泡泡', first.type === 'bubble' && first.bubbles === 1);

  // 合成时给己方随机 N 枚（N = 合成结果点数）各罩一层
  const c = arena(deck);
  for (let i = 0; i < 8; i++) put(c, 0, i, 'bubble', 1);
  c.merge(0, 0, 1);
  const bubbled = c.sides[0].board.filter((d) => d && d.bubbles > 0).length;
  check('泡泡：合成后 2 枚骰子各得一层泡泡', bubbled === 2 && c.sides[0].board[1].pips === 2, bubbled + '');

  // 两枚带泡泡的骰子合成：结果上下左右各得一层，结果本身不带泡泡
  // （随机挑选固定取最靠前的两枚，方便核对：0、1 号格来自随机挑选，13、7 号格来自扩散）
  const d = arena(deck);
  d.rng.shuffle = (arr) => arr;
  for (let i = 0; i < SLOTS; i++) put(d, 0, i, 'bubble', 1);
  d.sides[0].board[11].bubbles = 1;
  d.sides[0].board[12].bubbles = 1;
  d.merge(0, 11, 12);
  check(
    '泡泡：两枚带泡泡的骰子合成时结果上下左右各得一层，结果本身不带泡泡',
    d.sides[0].board[12].bubbles === 0 && d.sides[0].board[13].bubbles === 1 && d.sides[0].board[7].bubbles === 1 &&
      d.sides[0].board[0].bubbles === 1 && d.sides[0].board[1].bubbles === 1 &&
      d.events.some((x) => x.t === 'bubble' && x.why === 'spread' && x.slots.join() === '13,7'),
    d.events.filter((x) => x.t === 'bubble').map((x) => x.why + ':' + x.slots.join('/')).join(' '),
  );

  // 暴击加成：基础 5% 时不出暴击，带一层泡泡（15%）时暴击
  const e = arena(['bubble', 'fire', 'fire', 'fire', 'fire']);
  e.rng.chance = (p) => p > 0.1;
  put(e, 0, 0, 'fire', 1);
  foe(e, 0, 'common', TOP_MID);
  run(e, 4);
  const plain = e.sides[0].damage;
  const f = arena(['bubble', 'fire', 'fire', 'fire', 'fire']);
  f.rng.chance = (p) => p > 0.1;
  put(f, 0, 0, 'fire', 1).bubbles = 1;
  foe(f, 0, 'common', TOP_MID);
  run(f, 4);
  check('泡泡：一层泡泡让普通攻击暴击（4 秒 5 次出手，170 → 340）', plain === 170 && f.sides[0].damage === 340, plain + ' / ' + f.sides[0].damage);

  // 抵消对手的负面效果：噤声、王室改造、耗尽、赏金标记、刺客降点
  const g = arena(deck);
  const gd = put(g, 0, 0, 'bubble', 1);
  gd.bubbles = 1;
  check('泡泡：抵消对手的噤声并消耗一层', g.applySilence(1, 1).length === 0 && gd.silence === 0 && gd.bubbles === 0);
  const h = arena(deck);
  const hd = put(h, 0, 0, 'bubble', 1);
  hd.bubbles = 1;
  check('泡泡：抵消对手的王室改造', h.applyRoyal(1, 2).length === 0 && hd.type === 'bubble' && hd.bubbles === 0);
  const i = arena(['bubble', 'fire', 'ice', 'iron', 'poison']);
  const id = put(i, 0, 0, 'bubble', 1);
  id.bubbles = 1;
  put(i, 1, 0, 'exhaust', 1);
  put(i, 1, 1, 'exhaust', 1);
  i.merge(1, 0, 1);
  check('泡泡：抵消对手的耗尽', id.exhaust === 0 && id.bubbles === 0);
  const j = arena(['bubble', 'fire', 'ice', 'iron', 'poison']);
  const jd = put(j, 0, 0, 'bubble', 1);
  jd.bubbles = 1;
  put(j, 1, 0, 'bounty', 1);
  put(j, 1, 1, 'bounty', 1);
  j.merge(1, 0, 1);
  check('泡泡：抵消对手的赏金标记', jd.marks.length === 0 && jd.bubbles === 0);
  const k = arena(['bubble', 'fire', 'ice', 'iron', 'poison']);
  const kd = put(k, 0, 0, 'bubble', 1);
  kd.bubbles = 1;
  put(k, 1, 0, 'assassin', 1);
  put(k, 1, 1, 'assassin', 1);
  k.merge(1, 0, 1);
  run(k, 2);
  check('泡泡：抵消对手刺客的降点', kd.pips === 1 && kd.bubbles === 0, kd.pips + ' / ' + kd.bubbles);

  // 抵消 Boss 的负面技能：沉默、变形、篡改、引力、陨石
  for (const [bossId, label, ok] of [
    ['silence', '沉默', (d) => d.silence === 0],
    ['knight', '变形', (d) => d.type === 'bubble'],
    ['ix10', '篡改', (d) => !d.hacked],
    ['gravitor', '引力', (d) => d.gravity === 0],
  ]) {
    const m = arena(deck);
    const md = put(m, 0, 0, 'bubble', 1);
    md.bubbles = 1;
    const boss = m.spawnEnemy({ kind: 'boss', side: 0, hp: 1e9, speed: 0, dist: 5, boss: bossId });
    boss.castT = 0;
    run(m, 0.1);
    check('泡泡：抵消 Boss 的' + label, ok(md) && md.bubbles === 0, JSON.stringify(ok(md)) + ' / ' + md.bubbles);
  }
  const n = arena(deck);
  const nd = put(n, 0, 0, 'bubble', 1);
  nd.bubbles = 1;
  const mage = n.spawnEnemy({ kind: 'boss', side: 0, hp: 1e9, speed: 0, dist: 5, boss: 'magician' });
  mage.castT = 0;
  run(n, 0.1);
  check('泡泡：抵消 Boss 的陨石', !n.events.some((x) => x.t === 'meteor') && nd.bubbles === 0);
  const o = arena(deck);
  put(o, 0, 0, 'bubble', 1).bubbles = 1;
  put(o, 0, 1, 'bubble', 1).bubbles = 1;
  const leon = o.spawnEnemy({ kind: 'boss', side: 0, hp: 1e9, speed: 0, dist: 5, boss: 'leon' });
  leon.castT = 0;
  run(o, 0.1);
  check('泡泡：抵消 Boss 的咆哮降点', o.sides[0].board.every((d) => !d || d.pips === 1) && o.sides[0].board.filter((d) => d && d.bubbles === 0).length === 1);

  // 不抵消时间的攻速降低（持续光环，不是技能）
  const p = arena(['bubble', 'fire', 'ice', 'iron', 'poison']);
  const pd = put(p, 0, 0, 'bubble', 1);
  pd.bubbles = 1;
  put(p, 1, 0, 'time', 1);
  run(p, 1);
  check('泡泡：不抵消时间的攻速降低', near(p.timeDown(0, 1), 0.04) && pd.bubbles === 1, p.timeDown(0, 1) + ' / ' + pd.bubbles);
}

// ———————————————————————— v1.5：沙沼 ————————————————————————
{
  const deck = ['sand', 'sand', 'sand', 'sand', 'sand'];
  check(
    '数据：沙沼 7 阶 1 级伤害 50、间隔 1.0 秒、流沙减速 25%、持续 8 秒，目标随机',
    DICE.sand.startClass === 7 && DICE.sand.target === 'random' && sim.stat(DICE.sand, 'dmg', 7, 1) === 50 && sim.stat(DICE.sand, 'interval', 7, 1) === 1 &&
      near(sim.stat(DICE.sand, 'sandSlow', 7, 1), 0.25) && sim.stat(DICE.sand, 'sandDur', 7, 1) === 8,
  );
  check('数据：沙沼 15 阶 5 级伤害 130、流沙减速 35%、持续 16 秒', sim.stat(DICE.sand, 'dmg', 15, 5) === 50 + 10 * 8 && near(sim.stat(DICE.sand, 'sandSlow', 15, 5), 0.25 + 0.025 * 4) && sim.stat(DICE.sand, 'sandDur', 15, 5) === 16);

  const b = arena(deck);
  put(b, 0, 0, 'sand', 1);
  run(b, 8.5);
  check('沙沼：1 点每 1 秒铺一块流沙（8.5 秒时场上 8 块）', b.sands.length === 8, b.sands.length + '');
  run(b, 2);
  check('沙沼：流沙持续 8 秒后消失（10.5 秒时仍是 8 块）', b.sands.length === 8, b.sands.length + '');
  const c = arena(deck);
  put(c, 0, 0, 'sand', 2);
  run(c, 8.6);
  check('沙沼：2 点每 0.5 秒铺一块（8.6 秒时 16 块）', c.sands.length === 16, c.sands.length + '');

  // 减速：半径 1.5 格内的怪物减速 25%；与冰霜、暴风雪相加后合计上限 80%
  const d = arena(deck);
  const e1 = foe(d, 0, 'common', 10, 1e9, 1);
  d.sands.push({ id: 9001, side: 0, dist: 11, t: 8, slow: 0.25 });
  run(d, 0.1);
  check('沙沼：半径 1.5 格内的怪物减速 25%（1.00 → 0.75）', near(e1.sand, 0.25) && near(d.enemySpeed(e1), 0.75), d.enemySpeed(e1) + '');
  e1.frost = 3;
  e1.frostVal = 0.2;
  e1.bliz = 3;
  e1.blizVal = 0.15;
  check('沙沼：有流沙时合计减速上限 80%', near(d.enemySpeed(e1), 0.2), d.enemySpeed(e1) + '');
  e1.sand = 0;
  check('沙沼：没有流沙时合计减速上限仍是 90%', near(d.enemySpeed(e1), 0.1), d.enemySpeed(e1) + '');
}

// ———————————————————————— v1.5：台风 ————————————————————————
{
  const deck = ['typhoon', 'typhoon', 'typhoon', 'typhoon', 'typhoon'];
  check(
    '数据：台风 7 阶 1 级伤害 20、间隔 0.6 秒、一阶段 4 秒、二阶段 1 秒',
    DICE.typhoon.startClass === 7 && sim.stat(DICE.typhoon, 'dmg', 7, 1) === 20 && sim.stat(DICE.typhoon, 'interval', 7, 1) === 0.6 &&
      sim.stat(DICE.typhoon, 'phase1', 7, 1) === 4 && sim.stat(DICE.typhoon, 'phase2', 7, 1) === 1,
  );
  check('数据：台风 15 阶 5 级伤害 140、一阶段 9.6 秒、二阶段 6.6 秒', sim.stat(DICE.typhoon, 'dmg', 15, 5) === 20 + 30 * 4 && near(sim.stat(DICE.typhoon, 'phase1', 15, 5), 9.6) && near(sim.stat(DICE.typhoon, 'phase2', 15, 5), 6.6));

  const b = arena(deck);
  const t = put(b, 0, 0, 'typhoon', 1);
  const s = b.sides[0];
  check('台风：基本状态间隔 0.6 秒', near(attackInterval(b, s, 0, t), 0.6));
  t.phase = 1;
  check('台风：一阶段间隔 0.1 秒', near(attackInterval(b, s, 0, t), 0.1));
  t.phase = 2;
  check('台风：二阶段间隔 0.1 秒', near(attackInterval(b, s, 0, t), 0.1));
  t.phase = 0;
  t.pips = 2;
  check('台风：2 点基本状态 0.3 秒', near(attackInterval(b, s, 0, t), 0.3), attackInterval(b, s, 0, t) + '');
  t.phase = 1;
  check('台风：2 点一阶段被钳到 0.1 秒', near(attackInterval(b, s, 0, t), 0.1), attackInterval(b, s, 0, t) + '');
  const c = arena(deck, { typhoon: 15 });
  const u = put(c, 0, 0, 'typhoon', 1);
  check('台风：15 阶基本状态 0.6 ÷ 1.24 = 0.484 秒', near(attackInterval(c, c.sides[0], 0, u), 0.6 / 1.24), attackInterval(c, c.sides[0], 0, u) + '');

  // 三阶段循环：基本 6 秒 → 一阶段 4 秒 → 二阶段 1 秒 → 基本
  const d = arena(deck);
  const v = put(d, 0, 0, 'typhoon', 1);
  foe(d, 0, 'common', TOP_MID);
  run(d, 5.9);
  const p0 = v.phase;
  run(d, 0.2);
  const p1 = v.phase;
  run(d, 4.0);
  const p2 = v.phase;
  run(d, 1.0);
  const p3 = v.phase;
  check('台风：基本 6 秒 → 一阶段 4 秒 → 二阶段 1 秒 → 回到基本', p0 === 0 && p1 === 1 && p2 === 2 && p3 === 0, [p0, p1, p2, p3].join(','));

  // 二阶段必定暴击（关掉随机暴击后，只有二阶段的命中带暴击）
  const e = arena(deck);
  put(e, 0, 0, 'typhoon', 1);
  foe(e, 0, 'common', TOP_MID);
  const crits = () => e.events.filter((x) => x.t === 'hit' && x.crit).length;
  run(e, 6.1);
  const basic = crits();
  run(e, 3.85);
  const one = crits();
  run(e, 1.1);
  const two = crits();
  check('台风：只有二阶段的命中暴击', basic === 0 && one === 0 && two > 0, [basic, one, two].join(','));
}

// ———————————————————————— v1.5：地雷 ————————————————————————
{
  const deck = ['landmine', 'landmine', 'landmine', 'landmine', 'landmine'];
  check(
    '数据：地雷 7 阶 1 级地雷伤害 4%、工厂伤害 8%、埋雷间隔 20 秒、存在 20 秒，不攻击',
    DICE.landmine.startClass === 7 && DICE.landmine.target === 'none' && sim.stat(DICE.landmine, 'mineDmg', 7, 1) === 4 &&
      sim.stat(DICE.landmine, 'factoryDmg', 7, 1) === 8 && sim.stat(DICE.landmine, 'layCd', 7, 1) === 20 && sim.stat(DICE.landmine, 'mineDur', 7, 1) === 20,
  );
  check('数据：地雷 15 阶地雷伤害 8%、工厂伤害 16%', sim.stat(DICE.landmine, 'mineDmg', 15, 1) === 8 && sim.stat(DICE.landmine, 'factoryDmg', 15, 1) === 16);

  const b = arena(deck);
  put(b, 0, 0, 'landmine', 1);
  foe(b, 0, 'common', TOP_MID);
  run(b, 0.1);
  check('地雷：每枚骰子安装一座工厂，不直接攻击', b.factories.length === 1 && b.mines.length === 0 && b.sides[0].damage === 0, b.factories.length + '');
  run(b, 20);
  const f = b.factories[0];
  check('地雷：工厂 20 秒后在 ±2 格内埋一颗地雷', b.mines.length === 1 && sim.pathDistance(b.mines[0].dist, f.dist) <= 2, b.mines.length + ' / ' + (b.mines[0] ? b.mines[0].dist : '-') + ' vs ' + f.dist);
  run(b, 19.4);
  check('地雷：没有怪物踩中时存在 20 秒（39.5 秒时仍在）', b.mines.length === 1, b.mines.length + '');

  // 踩中：对该怪物造成当前生命 × 4% 的伤害，最低 800；每颗只触发一次
  const c = arena(deck);
  put(c, 0, 0, 'landmine', 1);
  run(c, 0.1);
  const fc = c.factories[0];
  c.mines.push({ id: 9001, side: 0, dist: fc.dist, t: 20, pct: 0.04 });
  const first = foe(c, 0, 'common', fc.dist, 100000);
  const second = foe(c, 0, 'common', fc.dist, 100000);
  run(c, 0.1);
  check('地雷：踩中按当前生命 4% 造成伤害并只触发一次', first.hp === 96000 && second.hp === 100000 && c.mines.length === 0, first.hp + ' / ' + second.hp);
  const c2 = arena(deck);
  put(c2, 0, 0, 'landmine', 1);
  run(c2, 0.1);
  c2.mines.push({ id: 9002, side: 0, dist: c2.factories[0].dist, t: 20, pct: 0.04 });
  const tiny = foe(c2, 0, 'common', c2.factories[0].dist, 1000);
  run(c2, 0.1);
  check('地雷：伤害最低 800（1000 生命 → 剩 200）', tiny.hp === 200, tiny.hp + '');

  // 埋雷时落点有怪物：立即爆炸，不留下地雷
  const i = arena(deck);
  put(i, 0, 0, 'landmine', 1);
  run(i, 0.1);
  i.factories[0].dist = 12;
  i.factories[0].t = 0.01;
  for (let k = 0; k <= 8; k++) foe(i, 0, 'common', 10 + k * 0.5, 100000);
  run(i, 0.1);
  const hurt = i.enemiesOn(0).filter((x) => x.hp === 96000).length;
  check('地雷：埋雷时落点有怪物则立即爆炸', i.mines.length === 0 && hurt === 1 && i.events.some((x) => x.t === 'mine' && x.factory === false), i.mines.length + ' / ' + hurt);

  // 工厂落点上有怪物：不安装并立即爆炸，等一个埋雷间隔再重新安装
  const d = arena(deck);
  for (let k = 0; k < 48; k++) foe(d, 0, 'common', k * 0.5 + 0.25, 1000);
  const ld = put(d, 0, 0, 'landmine', 1);
  run(d, 0.1);
  check('地雷：工厂落点上有怪物时不安装并立即爆炸', d.factories.length === 0 && ld.factoryT > 19 && d.events.some((x) => x.t === 'mine' && x.factory === true), d.factories.length + ' / ' + ld.factoryT);

  // 移动模式：强化按钮免费切换；工厂向入口移动，碰到怪物即爆炸（按已损失生命计算，最低 800），到入口消失
  const e = arena(deck);
  put(e, 0, 0, 'landmine', 1);
  run(e, 0.1);
  const fe = e.factories[0];
  fe.dist = 10;
  fe.t = 1e9;
  check('地雷：强化按钮免费切换模式（等级与 SP 不变）', e.powerCost(0, 'landmine') === 0 && e.powerUp(0, 'landmine') === true && e.sides[0].mineMove === true && e.sides[0].levels.landmine === 1 && e.sides[0].sp === 0);
  run(e, 2);
  check('地雷：移动模式下工厂以 1.5 格/秒向入口移动（2 秒 10 → 7），不再埋雷', near(fe.dist, 7) && e.mines.length === 0, fe.dist + '');
  const hurt2 = foe(e, 0, 'common', 7, 100000);
  hurt2.hp = 50000;
  const far = foe(e, 0, 'common', 12, 100000);
  run(e, 0.1);
  check('地雷：工厂碰到怪物即爆炸（半径 2 格，已损失生命 × 8% = 4000），随后消失', hurt2.hp === 46000 && far.hp === 100000 && e.factories.length === 0, hurt2.hp + ' / ' + far.hp + ' / ' + e.factories.length);

  const g = arena(deck);
  put(g, 0, 0, 'landmine', 1);
  run(g, 0.1);
  g.factories[0].dist = 1;
  g.powerUp(0, 'landmine');
  run(g, 1);
  const gone = g.factories.length;
  g.powerUp(0, 'landmine');
  run(g, 0.1);
  check('地雷：工厂到达入口后消失，切回安装模式后重新生成', gone === 0 && g.factories.length === 1 && g.sides[0].mineMove === false, gone + ' / ' + g.factories.length);

  // 地雷骰被摧毁后工厂随之消失
  const h = arena(deck);
  put(h, 0, 0, 'landmine', 1);
  run(h, 0.1);
  h.removeDie(0, 0, 'test');
  run(h, 0.1);
  check('地雷：地雷骰被摧毁后工厂随之消失', h.factories.length === 0, h.factories.length + '');
}

// ———————————————————————— v1.6 护盾、原子、狂怒、美杜莎、海啸 ————————————————————————
{
  const deck = ['shield', 'atomic', 'rage', 'medusa', 'tsunami'];
  const medusaDeck = ['medusa', 'medusa', 'medusa', 'medusa', 'medusa'];
  const tsunamiDeck = ['tsunami', 'tsunami', 'tsunami', 'tsunami', 'tsunami'];

  // —— 数据 ——
  check('数据：护盾 7 阶 1 级伤害 20、间隔 1 秒、护盾持续 3 秒、冷却 10 秒',
    sim.stat(DICE.shield, 'dmg', 7, 1) === 20 && sim.stat(DICE.shield, 'interval', 7, 1) === 1 &&
      sim.stat(DICE.shield, 'shieldDur', 7, 1) === 3 && sim.stat(DICE.shield, 'shieldCd', 7, 1) === 10);
  check('数据：护盾 15 阶 5 级伤害 140、护盾持续 9 秒、冷却 9.2 秒',
    sim.stat(DICE.shield, 'dmg', 15, 5) === 140 && near(sim.stat(DICE.shield, 'shieldDur', 15, 5), 9) && near(sim.stat(DICE.shield, 'shieldCd', 15, 5), 9.2));
  check('数据：原子 7 阶 1 级伤害 35、间隔 0.8 秒、原子伤害 4%、公转 5.7 秒',
    sim.stat(DICE.atomic, 'dmg', 7, 1) === 35 && sim.stat(DICE.atomic, 'interval', 7, 1) === 0.8 &&
      sim.stat(DICE.atomic, 'atomDmg', 7, 1) === 4 && sim.stat(DICE.atomic, 'orbit', 7, 1) === 5.7);
  check('数据：原子 15 阶 5 级伤害 315、原子伤害 8.4%、公转 1.7 秒',
    sim.stat(DICE.atomic, 'dmg', 15, 5) === 315 && near(sim.stat(DICE.atomic, 'atomDmg', 15, 5), 8.4) && near(sim.stat(DICE.atomic, 'orbit', 15, 5), 1.7));
  check('数据：狂怒 7 阶 1 级伤害 200、每层伤害 2.5%、每层攻速 10%、叠层间隔 0.5 秒',
    sim.stat(DICE.rage, 'dmg', 7, 1) === 200 && sim.stat(DICE.rage, 'rageDmg', 7, 1) === 2.5 &&
      sim.stat(DICE.rage, 'rageSpd', 7, 1) === 10 && sim.stat(DICE.rage, 'rageCd', 7, 1) === 0.5);
  check('数据：狂怒 15 阶 5 级伤害 720、每层伤害 5.7%、每层攻速 26%',
    sim.stat(DICE.rage, 'dmg', 15, 5) === 720 && near(sim.stat(DICE.rage, 'rageDmg', 15, 5), 5.7) && near(sim.stat(DICE.rage, 'rageSpd', 15, 5), 26));
  check('数据：美杜莎 7 阶 1 级伤害 100、石化 0.75 秒/点、石化伤害 11%/点',
    sim.stat(DICE.medusa, 'dmg', 7, 1) === 100 && sim.stat(DICE.medusa, 'medusaDur', 7, 1) === 0.75 && sim.stat(DICE.medusa, 'medusaDmg', 7, 1) === 11);
  check('数据：美杜莎 15 阶 5 级伤害 220、石化 1.35 秒/点、石化伤害 23%/点',
    sim.stat(DICE.medusa, 'dmg', 15, 5) === 220 && near(sim.stat(DICE.medusa, 'medusaDur', 15, 5), 1.35) && near(sim.stat(DICE.medusa, 'medusaDmg', 15, 5), 23));
  check('数据：海啸 7 阶 1 级伤害 50、已损失 36%、当前 11%、碰撞 7 次',
    sim.stat(DICE.tsunami, 'dmg', 7, 1) === 50 && sim.stat(DICE.tsunami, 'tsunamiLost', 7, 1) === 36 &&
      sim.stat(DICE.tsunami, 'tsunamiCur', 7, 1) === 11 && sim.stat(DICE.tsunami, 'tsunamiHits', 7, 1) === 7);
  check('数据：海啸 15 阶 5 级已损失 68%、当前 15%、碰撞 15 次',
    near(sim.stat(DICE.tsunami, 'tsunamiLost', 15, 5), 68) && near(sim.stat(DICE.tsunami, 'tsunamiCur', 15, 5), 15) && sim.stat(DICE.tsunami, 'tsunamiHits', 15, 5) === 15);

  // —— 护盾 ——
  {
    const b = arena(deck);
    const d = put(b, 0, 0, 'shield', 1);
    d.cd = 1e9; // 只看护盾，不看普攻
    const e = foe(b, 0, 'common', 10);
    run(b, 2.1);
    check('护盾：召唤 2 秒后第一次安装，位置在最前面的怪物前方 0.6 格',
      b.shields.length === 1 && near(b.shields[0].dist, 10.6) && b.events.some((x) => x.t === 'shield' && x.side === 0),
      b.shields.length + ' / ' + (b.shields[0] ? b.shields[0].dist : '-'));
    e.speed = 1;
    const ahead = foe(b, 0, 'common', 20);
    ahead.speed = 1;
    run(b, 2);
    check('护盾：护盾后方 0.35 格内的怪物不能前进，已经越过的怪物照常前进',
      e.dist >= 10.25 && e.dist < 10.29 && near(ahead.dist, 22), e.dist + ' / ' + ahead.dist);
    run(b, 1.5);
    check('护盾：持续 3 秒后消失', b.shields.length === 0, b.shields.length + '');
    run(b, 7);
    check('护盾：冷却 10 秒后重新安装', b.shields.length === 1 && b.events.filter((x) => x.t === 'shield').length === 2,
      b.shields.length + ' / ' + b.events.filter((x) => x.t === 'shield').length);

    const c = arena(deck);
    put(c, 0, 0, 'shield', 1).cd = 1e9;
    run(c, 5);
    check('护盾：己方路径上没有怪物时不安装', c.shields.length === 0 && c.events.every((x) => x.t !== 'shield'), c.shields.length + '');

    const g = arena(deck);
    put(g, 0, 0, 'shield', 1).cd = 1e9;
    foe(g, 0, 'common', 10);
    run(g, 2.1);
    g.removeDie(0, 0, 'test');
    run(g, 0.1);
    check('护盾：护盾骰被摧毁后护盾随之消失', g.shields.length === 0, g.shields.length + '');

    const h = arena(deck);
    put(h, 0, 0, 'shield', 1).cd = 1e9;
    put(h, 0, 1, 'shield', 1).cd = 1e9;
    foe(h, 0, 'common', 10);
    run(h, 2.1);
    check('护盾：每枚护盾骰各自立起一面护盾', h.shields.length === 2, h.shields.length + '');

    const k = arena(deck);
    const dk = put(k, 0, 0, 'shield', 1);
    dk.cd = 1e9;
    dk.silence = 5;
    foe(k, 0, 'common', 10);
    run(k, 3);
    check('护盾：被噤声的骰子不安装护盾', k.shields.length === 0, k.shields.length + '');
  }
  // —— 原子 ——
  {
    const b = arena(deck);
    put(b, 0, 2, 'atomic', 3).cd = 1e9;
    const e = foe(b, 0, 'common', TOP_MID, 1e6);
    run(b, 5.7);
    const hits = b.events.filter((x) => x.t === 'atomHit').length;
    check('原子：外圈 2 号格 3 点，每圈每枚原子各命中一次（3 次），每次 4% 当前生命',
      hits === 3 && e.hp === 884736 && b.sides[0].damage === 115264, hits + ' / ' + e.hp + ' / ' + b.sides[0].damage);

    const c = arena(deck);
    put(c, 0, 7, 'atomic', 3).cd = 1e9;
    foe(c, 0, 'common', TOP_MID, 1e6);
    run(c, 6);
    check('原子：中间 7 号格碰不到路径（无命中）', c.events.every((x) => x.t !== 'atomHit') && c.sides[0].damage === 0, c.sides[0].damage + '');

    const g = arena(deck);
    put(g, 0, 2, 'atomic', 7).cd = 1e9;
    foe(g, 0, 'common', TOP_MID, 1e9);
    run(g, 5.7);
    check('原子：7 点时每圈 7 枚原子各命中一次', g.events.filter((x) => x.t === 'atomHit').length === 7, g.events.filter((x) => x.t === 'atomHit').length + '');

    const h = arena(deck);
    put(h, 0, 2, 'atomic', 1).cd = 1e9;
    foe(h, 0, 'common', TOP_MID, 1e9);
    run(h, 11.4);
    check('原子：同一枚原子对同一只怪物每圈最多命中一次（两圈 2 次）', h.events.filter((x) => x.t === 'atomHit').length === 2, h.events.filter((x) => x.t === 'atomHit').length + '');

    const k = arena(deck);
    const dk = put(k, 0, 2, 'atomic', 1);
    dk.cd = 1e9;
    dk.silence = 1;
    foe(k, 0, 'common', TOP_MID, 1e9);
    run(k, 0.9);
    check('原子：被噤声的骰子原子停止旋转', dk.atomT === 0, dk.atomT + '');

    const m = arena(deck, { atomic: 9 });
    m.sides[0].levels.atomic = 5;
    put(m, 0, 2, 'atomic', 1).cd = 1e9;
    const em = foe(m, 0, 'common', TOP_MID, 1e6);
    run(m, 1.7);
    check('原子：9 阶 5 级每次命中 6.6% 当前生命、公转 1.7 秒（1.7 秒内命中 1 次）',
      m.events.filter((x) => x.t === 'atomHit').length === 1 && em.hp === 934000, m.events.filter((x) => x.t === 'atomHit').length + ' / ' + em.hp);
  }
  // —— 狂怒 ——
  {
    const b = arena(deck);
    b.rng.chance = () => true; // 必定暴击
    const d = put(b, 0, 0, 'rage', 1);
    foe(b, 0, 'common', TOP_MID, 1e9);
    run(b, 3);
    const gains = b.events.filter((x) => x.t === 'rage' && x.level > 0).length;
    check('狂怒：暴击时叠层（3 秒内至少 3 层）', d.rage >= 3 && gains === d.rage, d.rage + ' / ' + gains);

    const c = arena(deck);
    c.rng.chance = () => true;
    const dc = put(c, 0, 0, 'rage', 7);
    foe(c, 0, 'common', TOP_MID, 1e9);
    run(c, 1.0);
    check('狂怒：两次叠层至少间隔 0.5 秒（7 点 1 秒内不超过 3 层）', dc.rage >= 2 && dc.rage <= 3, dc.rage + '');

    const g = arena(deck);
    g.rng.chance = () => true;
    const dg = put(g, 0, 0, 'rage', 1);
    foe(g, 0, 'common', TOP_MID, 1e9);
    run(g, 2.5);
    const before = dg.rage;
    foe(g, 0, 'common', TOP_MID + 1, 10);
    run(g, 1.2);
    check('狂怒：自己击杀怪物时清零', before > 0 && dg.rage === 0 && g.events.some((x) => x.t === 'rage' && x.level === 0), before + ' / ' + dg.rage);

    const h = arena(deck);
    const dh = put(h, 0, 0, 'rage', 1);
    dh.rage = 4;
    foe(h, 0, 'common', TOP_MID, 1e9);
    dh.cd = 0;
    run(h, DT);
    check('狂怒：4 层时伤害 200 ×（1 + 4 × 2.5%）= 220', h.sides[0].damage === 220, h.sides[0].damage + '');
    check('狂怒：4 层 1 点时出手间隔 1 ÷（1 + 4 × 10%）≈ 0.714 秒', near(attackInterval(h, h.sides[0], 0, dh), 1 / 1.4, 1e-6), attackInterval(h, h.sides[0], 0, dh) + '');

    const m = arena(deck);
    m.rng.chance = () => true;
    const dm = put(m, 0, 0, 'rage', 2);
    dm.rage = 20;
    foe(m, 0, 'common', TOP_MID, 1e9);
    run(m, 1.5);
    check('狂怒：层数上限 10 × 点数（2 点最多 20 层）', dm.rage === 20, dm.rage + '');

    const n = arena(deck);
    const dn = put(n, 0, 0, 'rage', 1);
    dn.rage = 5;
    n.transformDie(0, 0, 'rage', 'test');
    check('狂怒：变形后层数清零', dn.rage === 0 && dn.rageCd === 0, dn.rage + '');
  }
  // —— 美杜莎 ——
  {
    const b = arena(medusaDeck);
    const e = foe(b, 0, 'common', 10, 1e6);
    b.sides[0].sp = 1000;
    b.summon(0);
    check('美杜莎：召唤时石化己方全场，并造成当前生命 11% × 总点数 的伤害',
      e.hp === 890000 && near(e.frozen, 0.75) && near(e.stone, 0.75) && b.events.some((x) => x.t === 'medusa' && x.merge === false && x.dots === 1),
      e.hp + ' / ' + e.frozen + ' / ' + e.stone);
    e.speed = 1;
    run(b, 0.5);
    check('美杜莎：石化期间怪物不能移动', e.dist === 10, e.dist + '');

    const c = arena(medusaDeck);
    put(c, 0, 0, 'medusa', 2);
    put(c, 0, 1, 'medusa', 3);
    const ec = foe(c, 0, 'common', 10, 1e6);
    c.castMedusa(0, false);
    check('美杜莎：两项都随场上美杜莎总点数提高（2 + 3 点：石化 3.75 秒、伤害 55%）',
      near(ec.frozen, 3.75) && ec.hp === 450000, ec.frozen + ' / ' + ec.hp);

    const g = arena(medusaDeck);
    put(g, 0, 0, 'medusa', 1);
    put(g, 0, 1, 'medusa', 1);
    const eg = foe(g, 0, 'common', 10, 1e6);
    g.merge(0, 0, 1);
    check('美杜莎：合成时触发且石化时间翻倍（结果 2 点：石化 0.75 × 2 × 2 = 3 秒、伤害 22%）',
      near(eg.frozen, 3) && eg.hp === 780000 && g.events.some((x) => x.t === 'medusa' && x.merge === true && x.dots === 2),
      eg.frozen + ' / ' + eg.hp);

    const h = arena(['fire', 'fire', 'fire', 'fire', 'fire']);
    put(h, 0, 0, 'medusa', 1);
    put(h, 0, 1, 'medusa', 1);
    foe(h, 0, 'common', 10, 1e6);
    h.merge(0, 0, 1);
    check('美杜莎：合成结果不是美杜莎且场上没有美杜莎时不触发', h.events.every((x) => x.t !== 'medusa'), '');

    const k = arena(medusaDeck);
    put(k, 0, 0, 'fire', 1);
    foe(k, 0, 'common', 10, 1e6);
    k.transformDie(0, 0, 'medusa', 'test');
    check('美杜莎：变形得到美杜莎不触发', k.events.every((x) => x.t !== 'medusa'), '');
  }

  // —— 海啸 ——
  {
    const b = arena(tsunamiDeck);
    b.sides[0].sp = 1000;
    b.summon(0);
    check('海啸：召唤时从终点卷出一道海啸（1 点：速度 4 格/秒、碰撞 7 次）',
      b.tsunamis.length === 1 && near(b.tsunamis[0].dist, PATH_LENGTH) && near(b.tsunamis[0].speed, 4) && b.tsunamis[0].hits === 7 &&
        b.events.some((x) => x.t === 'tsunami' && x.side === 0),
      b.tsunamis.length + ' / ' + (b.tsunamis[0] ? b.tsunamis[0].speed + ' / ' + b.tsunamis[0].hits : '-'));

    const c = arena(tsunamiDeck);
    const e = foe(c, 0, 'common', 20, 1e6);
    e.hp = 500000;
    c.launchTsunami(0, 0, 1);
    run(c, 1.05);
    const hits = c.events.filter((x) => x.t === 'tsunamiHit');
    check('海啸：碰撞按已损失生命与当前生命中较高的一项结算（36% / 11%）并推回 2 格',
      hits.length === 1 && e.hp === 320000 && e.dist === 18 && hits[0].left === 6, hits.length + ' / ' + e.hp + ' / ' + e.dist);

    const g = arena(tsunamiDeck);
    const eg = foe(g, 0, 'common', 20, 1e12);
    g.launchTsunami(0, 0, 1);
    run(g, 6);
    const pushes = g.events.filter((x) => x.t === 'tsunamiHit' && x.target === eg.id).length;
    check('海啸：同一道海啸对同一只怪物最多推回 4 次', pushes === 4, pushes + '');

    const h = arena(tsunamiDeck);
    for (let i = 0; i < 8; i++) foe(h, 0, 'common', 20, 1e12);
    h.launchTsunami(0, 0, 1);
    run(h, 1.05);
    const all = h.events.filter((x) => x.t === 'tsunamiHit');
    check('海啸：碰撞 7 次后消失（第 8 只怪物不受影响）',
      all.length === 7 && h.tsunamis.length === 0 && h.enemies.filter((x) => !x.dead && x.hp === 1e12).length === 1,
      all.length + ' / ' + h.tsunamis.length);

    const k = arena(tsunamiDeck);
    k.launchTsunami(0, 0, 1);
    run(k, 6.1);
    check('海啸：到达入口后消失', k.tsunamis.length === 0, k.tsunamis.length + '');

    const m = arena(tsunamiDeck);
    put(m, 0, 0, 'tsunami', 2);
    put(m, 0, 1, 'tsunami', 2);
    m.merge(0, 0, 1);
    check('海啸：合成时触发，速度随合成结果点数提高（3 点：5.2 格/秒）',
      m.tsunamis.length === 1 && near(m.tsunamis[0].speed, 5.2) && m.tsunamis[0].hits === 7,
      m.tsunamis.length + ' / ' + (m.tsunamis[0] ? m.tsunamis[0].speed : '-'));

    const n = arena(tsunamiDeck);
    n.sides[0].levels.tsunami = 5;
    n.launchTsunami(0, 0, 1);
    check('海啸：5 级强化时碰撞次数 7 + 2 × 4 = 15', n.tsunamis[0].hits === 15, n.tsunamis[0].hits + '');
  }
}
// ———————————————————————— 输出 ————————————————————————
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '（' + r.detail + '）' : ''));
console.log('\n骰子校验：' + (results.length - failed.length) + ' / ' + results.length + ' 通过');
if (failed.length) process.exit(1);
