#!/usr/bin/env node
/**
 * 特性场景校验：逐条验证 14 枚传说骰子的特性在 10 阶解锁、9 阶不生效。
 *
 *   node tools/trait-check.mjs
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
const outfile = join(cacheDir, 'random-dice-traits.mjs');
await build({ entryPoints: ['src/game/sim.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' });
const sim = await import(pathToFileURL(outfile).href + '?t=' + Date.now());
const { Battle, DICE, SIM_DT, SLOTS, PATH_LENGTH, DEADLY_ZONE_FROM, DEADLY_ZONE_TO, TRAIT_CLASS } = sim;

const DT = SIM_DT;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
}
function near(a, b, eps = 1e-6) {
  return Math.abs(a - b) <= eps;
}

/** 新对局：关掉自然刷怪、对手 AI 与 SP，双方各给 99 心，方便手动摆盘 */
function arena(deck, classes = {}, seed = 11) {
  const b = new Battle({ seed, player: { deck, classes }, opponent: { deck, classes: {} }, difficulty: 'normal' });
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
function foe(b, side, kind, dist, hp = 1e9, speed = 0, boss = null) {
  return b.spawnEnemy({ kind, side, hp, speed, dist, boss });
}
function diceOn(b, side) {
  return b.sides[side].board.filter(Boolean);
}
function clearEnemies(b) {
  b.enemies.length = 0;
}
/** 上边线正中间（x = 0, z = -2.5），到 2 号格 1.5 格、到 7 号格 2.5 格 */
const TOP_MID = 10.5;

// ———————————————————————— 解锁阶级 ————————————————————————
{
  const deck = ['growth', 'joker', 'summoner', 'assassin', 'hell'];
  const ids = Object.keys(sim.TRAITS);
  const off = arena(deck, Object.fromEntries(ids.map((id) => [id, TRAIT_CLASS - 1])));
  const on = arena(deck, Object.fromEntries(ids.map((id) => [id, TRAIT_CLASS])));
  check('特性：共 14 个，都挂在传说骰子上', ids.length === 14 && ids.every((id) => DICE[id].rarity === 'legendary'));
  check('特性：9 阶不生效', ids.every((id) => !off.traitOn(0, id) && !off.traitOn(1, id)));
  check('特性：10 阶生效', ids.every((id) => on.traitOn(0, id)));
}

// ———————————————————————— 安全第一（成长） ————————————————————————
{
  const deck = ['growth', 'growth', 'growth', 'growth', 'growth'];
  const b = arena(deck, { growth: 10 });
  put(b, 0, 0, 'growth', 1);
  let maxPips = 1;
  for (let i = 0; i < Math.round(60 / DT); i++) {
    b.step(DT);
    maxPips = Math.max(maxPips, b.sides[0].board[0].pips);
  }
  check('安全第一：成长最多长到 3 点', maxPips === 3 && b.sides[0].board[0].pips === 3);
  check('安全第一：3 点时不再变形', b.sides[0].board[0].type === 'growth');

  const c = arena(deck, { growth: 9 });
  put(c, 0, 0, 'growth', 1);
  let maxC = 1;
  for (let i = 0; i < Math.round(100 / DT); i++) {
    c.step(DT);
    maxC = Math.max(maxC, c.sides[0].board[0].pips);
  }
  check('安全第一：9 阶仍可长到 7 点', maxC === 7);

  const j = arena(['growth', 'joker', 'fire', 'ice', 'iron'], { growth: 10 });
  check('安全第一：3 点的成长正常出现', j.resolveType(0, 'growth', 3) === 'growth');
  check('安全第一：4 点以上的成长换成其他骰子', j.resolveType(0, 'growth', 4) !== 'growth' && j.resolveType(0, 'growth', 7) !== 'growth');
  check('安全第一：9 阶时 4 点的成长照常出现', c.resolveType(0, 'growth', 4) === 'growth');

  put(j, 0, 2, 'growth', 3);
  put(j, 0, 3, 'growth', 3);
  j.merge(0, 2, 3);
  check('安全第一：两枚 3 点成长合成后不是成长', j.sides[0].board[3].pips === 4 && j.sides[0].board[3].type !== 'growth');

  put(j, 0, 0, 'joker', 4);
  put(j, 0, 1, 'growth', 4);
  j.merge(0, 0, 1);
  check('安全第一：小丑复制 4 点成长时也不会出现成长', j.sides[0].board[1].pips === 5 && j.sides[0].board[1].type !== 'growth');
}

// ———————————————————————— 形状记忆（小丑） ————————————————————————
{
  const deck = ['joker', 'fire', 'ice', 'iron', 'wind'];
  const b = arena(deck, { joker: 10 });
  put(b, 0, 0, 'joker', 1);
  put(b, 0, 1, 'fire', 1);
  const merged = b.merge(0, 0, 1);
  const copy = b.sides[0].board[1];
  check('形状记忆：复制后得到对方的类型', merged && copy.type === 'fire' && copy.pips === 2);
  check('形状记忆：复制体带 15 秒倒计时', near(copy.copyT, 15, 0.01));
  run(b, 14.5);
  check('形状记忆：14.5 秒时仍是复制体', b.sides[0].board[1].type === 'fire');
  run(b, 1);
  const back = b.sides[0].board[1];
  check('形状记忆：15 秒后变回小丑', back.type === 'joker');
  check('形状记忆：变回后进入 3 秒冷却', back.copyLock > 2 && back.copyLock <= 3);
  put(b, 0, 2, 'fire', 2);
  put(b, 0, 3, 'joker', 2);
  check('形状记忆：冷却中不能复制其他骰子', !b.canMerge(0, 1, 2));
  check('形状记忆：冷却中小丑仍可与小丑合成', b.canMerge(0, 1, 3));
  run(b, 3.1);
  check('形状记忆：冷却结束后可以复制', b.canMerge(0, 1, 2));

  // 复制体再被合成：剩余倒计时跟着走
  b.merge(0, 1, 2);
  put(b, 0, 4, 'fire', 3);
  run(b, 5);
  b.merge(0, 2, 4);
  const lineage = b.sides[0].board[4];
  check('形状记忆：复制体被再次合成后倒计时保留', lineage.pips === 4 && lineage.copyT > 9.5 && lineage.copyT < 10.5);
  run(b, 10.2);
  check('形状记忆：倒计时结束后仍是变回小丑', b.sides[0].board[4].type === 'joker');

  const c = arena(deck, { joker: 9 });
  put(c, 0, 0, 'joker', 1);
  put(c, 0, 1, 'fire', 1);
  c.merge(0, 0, 1);
  run(c, 20);
  check('形状记忆：9 阶复制后不再变回', c.sides[0].board[1].type === 'fire' && c.sides[0].board[1].copyT === 0);
}

// ———————————————————————— 召唤仪式（召唤师） ————————————————————————
{
  const deck = ['summoner', 'fire', 'ice', 'iron', 'wind'];
  const b = arena(deck, { summoner: 10 });
  const s = put(b, 0, 0, 'summoner', 3);
  const e = foe(b, 0, 'common', 5);
  const hp0 = e.hp;
  run(b, 29);
  check('召唤仪式：30 秒前不触发', s.pips === 3 && diceOn(b, 0).length === 1);
  check('召唤仪式：召唤师不再造成基础伤害', e.hp === hp0 && b.sides[0].damage === 0);
  run(b, 1.5);
  check('召唤仪式：30 秒时失去 1 点', s.pips === 2);
  check('召唤仪式：随后召唤一枚 1 点骰子', diceOn(b, 0).length === 2 && diceOn(b, 0).some((d) => d !== s && d.pips === 1));
  run(b, 30);
  check('召唤仪式：60 秒时再失去 1 点并召唤', s.pips === 1 && diceOn(b, 0).length === 3);
  run(b, 30);
  check('召唤仪式：1 点时耗尽消散并再召唤一枚', b.sides[0].board[0] === null && diceOn(b, 0).length === 3);
  check('召唤仪式：全程没有召唤师出手', b.events.filter((x) => x.t === 'attack' && x.kind === 'summoner').length === 0);

  const c = arena(deck, { summoner: 9 });
  const s9 = put(c, 0, 0, 'summoner', 3);
  const e9 = foe(c, 0, 'common', 5);
  const hp9 = e9.hp;
  run(c, 31);
  check('召唤仪式：9 阶照常攻击且不触发', e9.hp < hp9 && s9.pips === 3 && diceOn(c, 0).length === 1);
}

// ———————————————————————— 目标锁定（刺客） ————————————————————————
{
  const deck = ['assassin', 'fire', 'ice', 'iron', 'wind'];
  const b = arena(deck, { assassin: 10 });
  const delay = b.statOf(0, 'assassin', 'assassSpeed');
  put(b, 1, 7, 'fire', 3);
  put(b, 1, 3, 'ice', 1);
  put(b, 0, 0, 'assassin', 2);
  put(b, 0, 1, 'assassin', 2);
  b.merge(0, 0, 1);
  const ev = b.events.filter((x) => x.t === 'assassinate');
  check('目标锁定：暗杀打到对手的同一格（空格也触发）', ev.length === 1 && ev[0].slot === 1 && ev[0].from === 0 && ev[0].fromSlot === 1 && near(ev[0].delay, delay));
  check('目标锁定：弹道飞行中对手盘面不变', b.sides[1].board[7].pips === 3 && b.sides[1].board[3].pips === 1 && diceOn(b, 1).length === 2);
  run(b, delay + 0.2);
  check('目标锁定：弹道到时命中空格，对手盘面仍不变', b.sides[1].board[7].pips === 3 && b.sides[1].board[3].pips === 1 && diceOn(b, 1).length === 2 && b.events.some((x) => x.t === 'assassinMiss' && x.slot === 1));

  put(b, 1, 1, 'fire', 3);
  put(b, 0, 0, 'assassin', 2);
  put(b, 0, 1, 'assassin', 2);
  b.merge(0, 0, 1);
  run(b, delay + 0.2);
  check('目标锁定：同一格有骰子时降 1 点', b.sides[1].board[1].pips === 2 && b.sides[1].board[7].pips === 3);

  put(b, 1, 1, 'fire', 1);
  put(b, 0, 0, 'assassin', 2);
  put(b, 0, 1, 'assassin', 2);
  b.merge(0, 0, 1);
  run(b, delay + 0.2);
  check('目标锁定：同一格是 1 点骰时被摧毁', b.sides[1].board[1] === null);

  const d = arena(deck, { assassin: 10 });
  put(d, 0, 0, 'assassin', 3);
  const e = foe(d, 0, 'common', 5);
  const hp0 = e.hp;
  run(d, 10);
  check('目标锁定：刺客不再造成基础伤害', e.hp === hp0 && d.sides[0].damage === 0);

  const c = arena(deck, { assassin: 9 });
  put(c, 1, 7, 'fire', 3);
  put(c, 1, 3, 'ice', 1);
  put(c, 0, 0, 'assassin', 2);
  put(c, 0, 1, 'assassin', 2);
  c.merge(0, 0, 1);
  const ev9 = c.events.filter((x) => x.t === 'assassinate');
  const hitSlot = ev9.length === 1 ? ev9[0].slot : -1;
  check('目标锁定：9 阶暗杀随机挑一枚对手骰子', hitSlot === 7 || hitSlot === 3);
  check('目标锁定：9 阶弹道飞行中不生效', hitSlot === 7 ? c.sides[1].board[7].pips === 3 : c.sides[1].board[3].pips === 1);
  run(c, c.statOf(0, 'assassin', 'assassSpeed') + 0.2);
  check('目标锁定：9 阶暗杀命中后降 1 点', hitSlot === 7 ? c.sides[1].board[7].pips === 2 : c.sides[1].board[3] === null);
  const e9 = foe(c, 0, 'common', 5);
  const hp9 = e9.hp;
  run(c, 10);
  check('目标锁定：9 阶刺客照常攻击', e9.hp < hp9);
}

// ———————————————————————— 早霜（暴风雪） ————————————————————————
{
  const deck = ['blizzard', 'fire', 'ice', 'iron', 'wind'];
  const b = arena(deck, { blizzard: 10 });
  const mine = [foe(b, 0, 'common', 3, 1e9, 1), foe(b, 0, 'speed', 10, 1e9, 1.5), foe(b, 0, 'big', 12, 1e9, 8 / 9), foe(b, 0, 'boss', 14, 1e9, 0.55, 'snake')];
  const theirs = foe(b, 1, 'common', 5, 1e9, 1);
  put(b, 0, 0, 'blizzard', 3);
  put(b, 0, 1, 'blizzard', 3);
  b.merge(0, 0, 1);
  const dur = 1 + (2 * 2) / 6;
  check('早霜：合成时冻结己方全部怪物（含首领）', mine.every((x) => near(x.frozen, dur) && b.enemySpeed(x) === 0));
  check('早霜：不影响对手场地', theirs.frozen === 0);
  run(b, dur - 0.2);
  check('早霜：冻结期间不前进', mine[0].dist === 3);
  run(b, 0.5);
  check('早霜：冻结结束后恢复移动', mine[0].dist > 3 && mine[0].frozen <= 0);

  const frostDur = (pips, cls) => {
    const x = arena(deck, { blizzard: cls });
    const e = foe(x, 0, 'common', 3);
    put(x, 0, 0, 'blizzard', pips);
    put(x, 0, 1, 'blizzard', pips);
    x.merge(0, 0, 1);
    return e.frozen;
  };
  check('早霜：1 点冻结 1 秒', near(frostDur(1, 10), 1));
  check('早霜：3 点冻结 1.67 秒', near(frostDur(3, 10), 1 + 4 / 6));
  check('早霜：6 点冻结 2.67 秒', near(frostDur(6, 10), 1 + 10 / 6));
  check('早霜：9 阶不冻结', frostDur(3, 9) === 0);

  const s10 = arena(deck, { blizzard: 10 });
  const e10 = foe(s10, 0, 'common', 3);
  put(s10, 0, 0, 'blizzard', 1);
  run(s10, 3);
  check('早霜：暴风雪减速减半', e10.bliz === 1 && near(e10.blizVal, s10.statOf(0, 'blizzard', 'blizSlow') * 0.5, 1e-9));
  const s9 = arena(deck, { blizzard: 9 });
  const e9 = foe(s9, 0, 'common', 3);
  put(s9, 0, 0, 'blizzard', 1);
  run(s9, 3);
  check('早霜：9 阶减速不减半', e9.bliz === 1 && near(e9.blizVal, s9.statOf(0, 'blizzard', 'blizSlow'), 1e-9));
}

// ———————————————————————— 致命地带（地狱） ————————————————————————
{
  const deck = ['hell', 'fire', 'ice', 'iron', 'wind'];
  const b = arena(deck, { hell: 10 });
  put(b, 0, 0, 'hell', 2);
  put(b, 0, 1, 'fire', 1);
  run(b, DT);
  const unit = b.statOf(0, 'hell', 'hellChance');
  check('致命地带：不再给相邻骰子即死', b.sides[0].hell.every((v) => v === 0));
  check('致命地带：地带概率 = 地狱概率 × 点数', near(b.sides[0].deadly, unit * 2, 1e-9));
  put(b, 0, 2, 'hell', 5);
  run(b, DT);
  check('致命地带：多枚地狱取最大值', near(b.sides[0].deadly, unit * 5, 1e-9));
  b.sides[0].board[2] = null;
  b.boardChanged(0);
  run(b, DT);

  const from = PATH_LENGTH * DEADLY_ZONE_FROM;
  const to = PATH_LENGTH * DEADLY_ZONE_TO;
  const chance = unit * 2;
  const trial = (kind, dist, n, boss = null) => {
    let kills = 0;
    for (let i = 0; i < n; i++) {
      clearEnemies(b);
      const e = foe(b, 0, kind, dist, 1e9, 0, boss);
      b.damage(e, 1, 0);
      if (e.dead) kills++;
    }
    clearEnemies(b);
    return kills;
  };
  const N = 4000;
  const inside = trial('common', (from + to) / 2, N);
  check('致命地带：地带内受伤按概率即死', inside > N * chance * 0.85 && inside < N * chance * 1.15, inside + ' / ' + N + '，期望 ' + (N * chance).toFixed(0));
  check('致命地带：地带起点与终点都算地带内', trial('common', from, 600) > 0 && trial('common', to, 600) > 0);
  check('致命地带：地带外不即死', trial('common', from - 0.1, 600) === 0 && trial('common', to + 0.1, 600) === 0);
  check('致命地带：大型怪不即死', trial('big', (from + to) / 2, 600) === 0);
  check('致命地带：首领不即死', trial('boss', (from + to) / 2, 600, 'snake') === 0);

  const c = arena(deck, { hell: 9 });
  put(c, 0, 0, 'hell', 2);
  put(c, 0, 1, 'fire', 1);
  run(c, DT);
  check('致命地带：9 阶仍给相邻骰子即死', near(c.sides[0].hell[1], c.statOf(0, 'hell', 'hellChance') * 2, 1e-9) && c.sides[0].deadly === 0);
  let kills9 = 0;
  for (let i = 0; i < 600; i++) {
    clearEnemies(c);
    const e = foe(c, 0, 'common', (from + to) / 2);
    c.damage(e, 1, 0);
    if (e.dead) kills9++;
  }
  check('致命地带：9 阶地带内不即死', kills9 === 0);
}

// ———————————————————————— 时间偷取（时间） ————————————————————————
{
  const deck = ['time', 'fire', 'ice', 'iron', 'poison'];
  const b = arena(deck, { time: 10 });
  put(b, 0, 0, 'time', 3);
  put(b, 1, 0, 'fire', 3);
  put(b, 1, 1, 'fire', 2);
  const each = b.statOf(0, 'time', 'atkDown');
  check('时间偷取：对手同点数骰子不再被减速', b.timeDown(1, 3) === 0, b.timeDown(1, 3) + '');
  check('时间偷取：点数更低的对手骰子照常被减速', near(b.timeDown(1, 2), each), b.timeDown(1, 2) + '');
  check(
    '时间偷取：我方同点数时间骰按被影响的对手段数提高攻速（1 枚 → 4%），点数不同的时间骰没有加成',
    near(b.timeStolen(0, 3), each) && b.timeStolen(0, 2) === 0,
    b.timeStolen(0, 3) + ' / ' + b.timeStolen(0, 2),
  );

  const c = arena(deck, { time: 9 });
  put(c, 0, 0, 'time', 3);
  put(c, 1, 0, 'fire', 3);
  put(c, 1, 1, 'fire', 2);
  check(
    '时间偷取：9 阶仍按原规则减速（同点数也减速）且没有偷取加成',
    near(c.timeDown(1, 3), c.statOf(0, 'time', 'atkDown')) && c.timeStolen(0, 3) === 0,
    c.timeDown(1, 3) + ' / ' + c.timeStolen(0, 3),
  );

  // 实际出手：10 阶时对手同点数的 3 点寒冰按原速出手（2.3 秒 5 次），9 阶时被 4 枚时间骰减速（每枚 8%，合计 32% → 3 次）
  // 这里不关暴击，伤害合计会随机，所以只数出手次数
  const hits = (b) => b.events.filter((x) => x.t === 'hit' && x.side === 1 && !x.heal).length;
  const e = arena(deck, { time: 10 });
  for (let i = 0; i < 4; i++) put(e, 0, i, 'time', 3);
  put(e, 1, 0, 'ice', 3);
  foe(e, 1, 'common', TOP_MID);
  run(e, 2.3);
  const f = arena(deck, { time: 9 });
  for (let i = 0; i < 4; i++) put(f, 0, i, 'time', 3);
  put(f, 1, 0, 'ice', 3);
  foe(f, 1, 'common', TOP_MID);
  run(f, 2.3);
  check(
    '时间偷取：10 阶时对手同点数骰子按原速出手（2.3 秒 5 次），9 阶时被 4 枚时间骰减速（每枚 8%，合计 32% → 3 次）',
    hits(e) === 5 && hits(f) === 3,
    hits(e) + ' / ' + hits(f),
  );
}

// ———————————————————————— 反转（连击） ————————————————————————
{
  const deck = ['combo', 'fire', 'ice', 'iron', 'poison'];
  const b = arena(deck, { combo: 10 });
  put(b, 0, 2, 'combo', 1);
  put(b, 0, 7, 'combo', 1);
  put(b, 0, 3, 'fire', 1);
  put(b, 0, 8, 'fire', 1);
  b.merge(0, 2, 7);
  check('反转：合成连击骰 → 连击数 −2（不低于 0）', b.sides[0].combo === 0, b.sides[0].combo + '');
  b.merge(0, 3, 8);
  check('反转：合并非连击骰 → 连击数 +1', b.sides[0].combo === 1, b.sides[0].combo + '');
  put(b, 0, 0, 'combo', 1);
  put(b, 0, 1, 'combo', 1);
  b.merge(0, 0, 1);
  check('反转：连击数 1 时合成连击骰 → 0（不低于 0）', b.sides[0].combo === 0, b.sides[0].combo + '');

  const c = arena(deck, { combo: 9 });
  put(c, 0, 2, 'combo', 1);
  put(c, 0, 7, 'combo', 1);
  put(c, 0, 3, 'fire', 1);
  put(c, 0, 8, 'fire', 1);
  c.merge(0, 2, 7);
  c.merge(0, 3, 8);
  check('反转：9 阶仍是合成连击骰 +1、合并非连击骰不变', c.sides[0].combo === 1, c.sides[0].combo + '');
}

// ———————————————————————— 小型化（核弹） ————————————————————————
{
  const deck = ['nuclear', 'nuclear', 'nuclear', 'nuclear', 'nuclear'];
  const b = arena(deck, { nuclear: 10 });
  put(b, 0, 0, 'nuclear', 1);
  put(b, 0, 1, 'nuclear', 1);
  b.merge(0, 0, 1);
  b.removeDie(0, 1, 'test');
  const common = foe(b, 0, 'common', 12, 1000);
  const big = foe(b, 0, 'big', 12, 5000);
  const boss = foe(b, 0, 'boss', 12, 1e6);
  const away = foe(b, 0, 'common', 9, 1000);
  run(b, 1.1);
  const mini = () => b.events.filter((x) => x.t === 'nuke' && x.mini);
  check(
    '小型化：1 秒后发射第一枚小型核弹（半径 2 格，只即死普通与快速怪）',
    mini().length === 1 && near(mini()[0].radius, 2) && common.dead && !big.dead && away.hp === 1000,
    mini().length + ' / ' + (mini()[0] ? mini()[0].radius : '-') + ' / ' + big.hp,
  );
  check('小型化：不即死的怪物按最大生命 × 核弹伤害（10 阶 24.5%）× 50% × 点数受伤', big.hp === 3775 && boss.hp === 755000, big.hp + ' / ' + boss.hp);
  run(b, 1);
  run(b, 1);
  check('小型化：2 秒与 3 秒后各再发射一枚（共 3 枚）', mini().length === 3 && big.hp === 1325 && boss.hp === 265000, mini().length + ' / ' + big.hp + ' / ' + boss.hp);

  const c = arena(deck, { nuclear: 9 });
  put(c, 0, 0, 'nuclear', 1);
  put(c, 0, 1, 'nuclear', 1);
  c.merge(0, 0, 1);
  c.removeDie(0, 1, 'test');
  const alive = foe(c, 0, 'common', 12, 1000);
  run(c, 3.2);
  check('小型化：9 阶不发射小型核弹', c.events.filter((x) => x.t === 'nuke').length === 0 && !alive.dead, alive.hp + '');

  const d = arena(['nuclear', 'fire', 'fire', 'fire', 'fire'], { nuclear: 10 });
  d.rng.pick = () => 'fire';
  put(d, 0, 0, 'nuclear', 1);
  put(d, 0, 1, 'nuclear', 1);
  d.merge(0, 0, 1);
  d.removeDie(0, 1, 'test');
  foe(d, 0, 'common', 12, 1000);
  run(d, 3.2);
  check('小型化：合成结果不是核弹时不发射', d.sides[0].board[1] === null && d.events.filter((x) => x.t === 'nuke').length === 0);
}

// ———————————————————————— 沙云（沙沼） ————————————————————————
{
  const deck = ['sand', 'sand', 'sand', 'sand', 'sand'];
  const b = arena(deck, { sand: 10 });
  put(b, 0, 0, 'sand', 1);
  const theirs = foe(b, 1, 'common', 10, 1e9, 0);
  run(b, 2.5);
  check(
    '沙云：不再铺流沙，改为在对手路径上、最前面的怪物附近放小沙云（半径 1 格）',
    b.sands.length === 0 && b.sandClouds.length === 2 && b.sandClouds.every((c) => c.side === 1 && c.radius === 1),
    b.sands.length + ' / ' + b.sandClouds.length,
  );
  check('沙云：沙云内的怪物受到的伤害减少 25%（两朵叠加 50%）', near(theirs.sandCloud, 0.5), theirs.sandCloud + '');
  for (let k = 0; k < 5; k++) b.sandClouds.push({ id: 9100 + k, side: 1, dist: 10, t: 8, radius: 2, reduce: 0.25 });
  run(b, 0.05);
  check('沙云：多朵叠加，合计上限 99%', near(theirs.sandCloud, 0.99), theirs.sandCloud + '');

  const c = arena(deck, { sand: 10 });
  c.sides[0].levels.sand = 5;
  put(c, 0, 0, 'sand', 1);
  foe(c, 1, 'common', 10, 1e9, 0);
  run(c, 1.5);
  check('沙云：5 级强化减伤 45%', c.sandClouds.length === 1 && near(c.sandClouds[0].reduce, 0.45), c.sandClouds.length + ' / ' + (c.sandClouds[0] ? c.sandClouds[0].reduce : '-'));

  const d = arena(deck, { sand: 10 });
  put(d, 0, 0, 'sand', 1);
  put(d, 0, 1, 'sand', 1);
  foe(d, 1, 'common', 10, 1e9, 0);
  d.merge(0, 0, 1);
  check(
    '沙云：沙云骰参与合成时在对手最前面的怪物附近放 2 朵沙云（半径 2 格）',
    d.sandClouds.length === 2 && d.sandClouds.every((x) => x.side === 1 && x.radius === 2 && Math.abs(x.dist - 10) <= 2),
    d.sandClouds.map((x) => x.dist.toFixed(1)).join(','),
  );

  const e = arena(deck, { sand: 9 });
  put(e, 0, 0, 'sand', 1);
  foe(e, 1, 'common', 10, 1e9, 0);
  run(e, 2.5);
  check('沙云：9 阶照常铺流沙、不放沙云', e.sands.length === 2 && e.sandClouds.length === 0, e.sands.length + ' / ' + e.sandClouds.length);

  const f = arena(deck, { sand: 10 });
  const victim = foe(f, 1, 'common', 10, 10000, 0);
  f.sandClouds.push({ id: 9200, side: 1, dist: 10, t: 8, radius: 1, reduce: 0.25 });
  run(f, 0.05);
  f.damage(victim, 1000, 0);
  check('沙云：沙云内的怪物受伤减少 25%（1000 → 750）', victim.hp === 9250, victim.hp + '');
}

// ———————————————————————— 蝴蝶效应（台风） ————————————————————————
{
  const deck = ['typhoon', 'fire', 'fire', 'fire', 'fire'];
  const b = arena(deck, { typhoon: 10 });
  const t = put(b, 0, 0, 'typhoon', 1);
  put(b, 0, 1, 'fire', 1);
  put(b, 0, 2, 'fire', 1);
  run(b, 12.2);
  check('蝴蝶效应：一阶段（10 阶 6.1 秒）结束后回到基本状态，不自动进入二阶段', t.phase === 0, t.phase + '');
  b.merge(0, 1, 2);
  check('蝴蝶效应：己方任意两枚骰子合成时所有台风骰进入二阶段', t.phase === 2 && near(t.phaseT, 3.1), t.phase + ' / ' + t.phaseT);
  run(b, 3.2);
  check('蝴蝶效应：二阶段持续 1 秒（+0.7/阶级，10 阶 3.1 秒）后回到基本状态', t.phase === 0, t.phase + '');

  const c = arena(deck, { typhoon: 15 });
  const u = put(c, 0, 0, 'typhoon', 1);
  put(c, 0, 1, 'fire', 1);
  put(c, 0, 2, 'fire', 1);
  c.merge(0, 1, 2);
  check('蝴蝶效应：15 阶二阶段持续 6.6 秒', near(u.phaseT, 6.6), u.phaseT + '');

  const d = arena(deck, { typhoon: 9 });
  const v = put(d, 0, 0, 'typhoon', 1);
  run(d, 11.5);
  check('蝴蝶效应：9 阶照常自动进入二阶段（基本 6 秒 + 一阶段 5.4 秒 = 11.4 秒）', v.phase === 2, v.phase + '');
}

// ———————————————————————— 双重泡泡（泡泡） ————————————————————————
{
  const deck = ['bubble', 'bubble', 'bubble', 'bubble', 'bubble'];
  const b = arena(deck, { bubble: 10 });
  b.sides[0].sp = 1000;
  b.summon(0);
  const first = b.sides[0].board.find(Boolean);
  check('双重泡泡：召唤出来的泡泡骰不再自带泡泡', first.type === 'bubble' && first.bubbles === 0, first.bubbles + '');

  const c = arena(deck, { bubble: 10 });
  const d = put(c, 0, 0, 'bubble', 1);
  c.addBubbles(0, [0], 'merge');
  c.addBubbles(0, [0], 'merge');
  c.addBubbles(0, [0], 'merge');
  check('双重泡泡：最多叠 2 层', d.bubbles === 2, d.bubbles + '');
  check('双重泡泡：2 层抵消两次负面效果', c.applySilence(1, 1).length === 0 && c.applySilence(1, 1).length === 0 && d.bubbles === 0);
  check('双重泡泡：第 3 次不再抵消', c.applySilence(1, 1).length === 1 && d.silence > 0, d.silence + '');

  // 扩散：两层上限下，随机挑选与扩散可以叠在同一枚上，结果上下左右各得一层
  const e = arena(deck, { bubble: 10 });
  e.rng.shuffle = (arr) => arr;
  for (let i = 0; i < SLOTS; i++) put(e, 0, i, 'bubble', 1);
  e.sides[0].board[11].bubbles = 1;
  e.sides[0].board[12].bubbles = 1;
  e.sides[0].board[13].bubbles = 1;
  e.merge(0, 11, 12);
  check(
    '双重泡泡：扩散给结果上下左右的骰子各加一层（已有的 1 层叠到 2 层），结果本身不带泡泡',
    e.sides[0].board[13].bubbles === 2 && e.sides[0].board[7].bubbles === 1 && e.sides[0].board[12].bubbles === 0 &&
      e.events.some((x) => x.t === 'bubble' && x.why === 'spread' && x.slots.join() === '13,7'),
    e.events.filter((x) => x.t === 'bubble').map((x) => x.why + ':' + x.slots.join('/')).join(' '),
  );

  const f = arena(deck, { bubble: 9 });
  f.sides[0].sp = 1000;
  f.summon(0);
  const g = f.sides[0].board.find(Boolean);
  const gSlot = f.sides[0].board.indexOf(g);
  f.addBubbles(0, [gSlot], 'merge');
  f.addBubbles(0, [gSlot], 'merge');
  check('双重泡泡：9 阶最多 1 层，召唤自带一层', g.bubbles === 1, g.bubbles + '');

  // 暴击加成按层数相加：10 阶 1 层 24%、2 层 43%
  const h = arena(['bubble', 'fire', 'fire', 'fire', 'fire'], { bubble: 10 });
  h.rng.chance = (p) => p >= 0.3;
  put(h, 0, 0, 'fire', 1).bubbles = 1;
  foe(h, 0, 'common', TOP_MID);
  run(h, 4);
  const one = h.sides[0].damage;
  const i = arena(['bubble', 'fire', 'fire', 'fire', 'fire'], { bubble: 10 });
  i.rng.chance = (p) => p >= 0.3;
  put(i, 0, 0, 'fire', 1).bubbles = 2;
  foe(i, 0, 'common', TOP_MID);
  run(i, 4);
  check('双重泡泡：暴击加成按层数相加（10 阶 1 层 24% 不暴击、2 层 43% 暴击）', one === 170 && i.sides[0].damage === 360, one + ' / ' + i.sides[0].damage);
}

// ———————————————————————— 电击护盾（护盾） ————————————————————————
{
  const deck = ['shield', 'fire', 'fire', 'fire', 'fire'];
  const b = arena(deck, { shield: 10 });
  put(b, 0, 0, 'shield', 1).cd = 1e9;
  const hurt = foe(b, 0, 'common', 10, 1e6);
  hurt.hp = 500000;
  const full = foe(b, 0, 'common', 10.5, 1e6);
  const far = foe(b, 0, 'common', 5, 1e6);
  far.hp = 500000;
  run(b, 2.1);
  const sh = b.events.find((x) => x.t === 'shield');
  check('电击护盾：10 阶护盾持续时间缩短到 75%（4.5 → 3.375 秒）', sh !== undefined && near(sh.dur, 3.375), sh ? sh.dur + '' : '无');
  run(b, 1.05);
  const shocks = b.events.filter((x) => x.t === 'shieldShock');
  check('电击护盾：每秒电击相邻怪物，造成已损失生命 6% 的伤害；满血与 1.5 格外的怪物不受影响',
    shocks.length === 1 && shocks[0].count === 1 && hurt.hp === 470000 && full.hp === 1e6 && far.hp === 500000,
    shocks.length + ' / ' + hurt.hp + ' / ' + full.hp + ' / ' + far.hp);

  const c = arena(deck, { shield: 9 });
  put(c, 0, 0, 'shield', 1).cd = 1e9;
  const ec = foe(c, 0, 'common', 10, 1e6);
  ec.hp = 500000;
  run(c, 3.2);
  const shc = c.events.find((x) => x.t === 'shield');
  check('电击护盾：9 阶不生效（持续 4 秒、不电击）',
    shc !== undefined && near(shc.dur, 4) && c.events.every((x) => x.t !== 'shieldShock') && ec.hp === 500000,
    (shc ? shc.dur + '' : '无') + ' / ' + ec.hp);
}
// ———————————————————————— 大原子（原子） ————————————————————————
{
  const deck = ['atomic', 'fire', 'fire', 'fire', 'fire'];
  const b = arena(deck, { atomic: 10 });
  put(b, 0, 7, 'atomic', 1).cd = 1e9;
  const e = foe(b, 0, 'common', TOP_MID, 1e6);
  run(b, 7.2);
  check('大原子：10 阶半径扩大 35%，中间 7 号格也能碰到路径',
    b.events.filter((x) => x.t === 'atomHit').length === 1 && e.hp === 951000,
    b.events.filter((x) => x.t === 'atomHit').length + ' / ' + e.hp);

  const c = arena(deck, { atomic: 9 });
  put(c, 0, 7, 'atomic', 1).cd = 1e9;
  foe(c, 0, 'common', TOP_MID, 1e6);
  run(c, 7.2);
  check('大原子：9 阶中间 7 号格碰不到路径', c.events.every((x) => x.t !== 'atomHit'), '');

  const g = arena(deck, { atomic: 10 });
  const dg = put(g, 0, 7, 'atomic', 1);
  dg.cd = 1e9;
  foe(g, 0, 'common', TOP_MID, 1e6);
  run(g, 7.125);
  check('大原子：转速降低 20%（7.125 秒转一圈）', near(dg.atomT, 1, 0.02), dg.atomT + '');

  const h = arena(deck, { atomic: 10 });
  put(h, 0, 2, 'atomic', 1).cd = 1e9;
  foe(h, 0, 'common', 12.7, 1e6);
  run(h, 7.2);
  const i = arena(deck, { atomic: 9 });
  put(i, 0, 2, 'atomic', 1).cd = 1e9;
  foe(i, 0, 'common', 12.7, 1e6);
  run(i, 7.2);
  check('大原子：10 阶外圈 2 号格的原子能碰到 2.66 格外的路径点，9 阶碰不到',
    h.events.some((x) => x.t === 'atomHit') && i.events.every((x) => x.t !== 'atomHit'),
    h.events.filter((x) => x.t === 'atomHit').length + ' / ' + i.events.filter((x) => x.t === 'atomHit').length);
}
// ———————————————————————— 输出 ————————————————————————
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '（' + r.detail + '）' : ''));
console.log('\n特性校验：' + (results.length - failed.length) + ' / ' + results.length + ' 通过');
if (failed.length) process.exit(1);
