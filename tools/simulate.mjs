#!/usr/bin/env node
/**
 * 批量模拟对局，用于校准数值。
 *
 *   node tools/simulate.mjs --n=200
 *   node tools/simulate.mjs --n=300 --decks=rookie-iron,iron-ice --difficulty=hard
 *   node tools/simulate.mjs --n=200 --mirror            # 同一卡组互打，检验先后手是否平衡
 *   node tools/simulate.mjs --n=60 --vs=poison-fire     # 指定对手卡组（默认用难度档位的 AI 卡组）
 *   node tools/simulate.mjs --sweep --n=200             # 每个卡组对三档难度的胜率与时长
 *   node tools/simulate.mjs --sweep --vs-easy=... --vs-normal=... --vs-hard=...   # 三档分别指定对手卡组
 *   node tools/simulate.mjs --matrix --n=30             # 预设卡组两两互打的胜率矩阵
 *
 * 卡组写法：预设 id，或用 | 连接的 5 个骰子 id（例如 wind|ice|fire|poison|electric，校准探针允许重复）。
 *
 * 覆盖项只影响本次模拟，不改源码：
 *   --boss / --growth / --spawn / --spawnStep / --spawnMin   balance.ts 的 TUNING
 *   --mod-elec-mul / --mod-elec-add                           改造电力弹射递增的乘数与加数（balance.ts 的 TUNING）
 *   --stat=<骰子>.<数值>.<base|perClass|perPower>=<值>        diceData.ts 的数值，可重复
 *   --p-quality / --p-interval / --o-quality / --o-interval   玩家侧 / 对手侧 AI 的决策质量与间隔
 *   --p-knobs / --o-knobs                                       玩家侧 / 对手侧 AI 的其余策略旋钮（JSON）
 *   --p-classes / --o-classes                                   玩家侧 / 对手侧骰子阶级覆盖（JSON，例如 '{"modifiedelectric":15}'；"*" 表示其余全部；缺省取稀有度起始阶级）
 *   --jobs=<线程数>                                           默认取 CPU 核数，最多 8
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const args = {};
const statSpecs = [];
for (const a of process.argv.slice(2)) {
  const s = a.replace(/^--/, '');
  const i = s.indexOf('=');
  const key = i < 0 ? s : s.slice(0, i);
  const value = i < 0 ? 'true' : s.slice(i + 1);
  if (key === 'stat') statSpecs.push(value);
  else args[key] = value;
}

const n = Number(args.n ?? 200);
const difficulty = args.difficulty ?? 'normal';
const seed0 = Number(args.seed ?? 1);
const mirror = args.mirror === 'true';
const tuning = {};
if (args.boss) tuning.bossHpPerWave = Number(args.boss);
if (args.growth) tuning.mobHpGrowth = Number(args.growth);
if (args.spawn) tuning.spawnIntervalFirst = Number(args.spawn);
if (args.spawnStep) tuning.spawnIntervalStep = Number(args.spawnStep);
if (args.spawnMin) tuning.spawnIntervalMin = Number(args.spawnMin);
if (args['mod-elec-mul']) tuning.modElecArcMul = Number(args['mod-elec-mul']);
if (args['mod-elec-add']) tuning.modElecArcAdd = Number(args['mod-elec-add']);
const aiOverrides = [{}, {}];
if (args['p-quality']) aiOverrides[0].quality = Number(args['p-quality']);
if (args['p-interval']) aiOverrides[0].interval = Number(args['p-interval']);
if (args['o-quality']) aiOverrides[1].quality = Number(args['o-quality']);
if (args['o-interval']) aiOverrides[1].interval = Number(args['o-interval']);
if (args['p-knobs']) Object.assign(aiOverrides[0], JSON.parse(args['p-knobs']));
if (args['o-knobs']) Object.assign(aiOverrides[1], JSON.parse(args['o-knobs']));
const sideClasses = [{}, {}];
if (args['p-classes']) Object.assign(sideClasses[0], JSON.parse(args['p-classes']));
if (args['o-classes']) Object.assign(sideClasses[1], JSON.parse(args['o-classes']));

/** 把 --stat 覆盖项写进打包后的 DICE 表（运行时读取，没有模块级缓存） */
function applyStats(sim, specs = statSpecs) {
  for (const spec of specs) {
    const eq = spec.indexOf('=');
    const [id, key, field] = (eq < 0 ? spec : spec.slice(0, eq)).split('.');
    const value = Number(eq < 0 ? NaN : spec.slice(eq + 1));
    const line = sim.DICE[id] && sim.DICE[id].stats[key];
    if (!line || !(field in line) || !Number.isFinite(value)) throw new Error('无效的 --stat：' + spec);
    line[field] = value;
  }
}

/** 预设 id → 预设卡组；否则按 | 分隔的 5 个骰子 id 解析 */
function resolveDeck(sim, spec) {
  const preset = sim.PRESET_DECKS.find((d) => d.id === spec);
  if (preset) return { id: preset.id, name: preset.name, dice: preset.dice };
  const dice = spec.split('|');
  if (dice.length !== 5 || dice.some((id) => !sim.DICE[id])) return null;
  return { id: spec, name: dice.map((id) => sim.DICE[id].name).join('+'), dice };
}

function runJob(sim, job, useMirror) {
  const profile = sim.AI_PROFILES[job.difficulty];
  const out = {
    deck: job.deck.id, opponent: job.opponent ? job.opponent.id : null, difficulty: job.difficulty, n: job.n,
    wins: 0, draws: 0, waves: [], durations: [], kills: 0, merges: 0, summons: 0, powers: 0, leaks: 0,
  };
  for (let i = 0; i < job.n; i++) {
    const r = sim.runBattle({
      seed: job.seed + i * 7919,
      player: { deck: job.deck.dice, classes: sideClasses[0] },
      opponent: { deck: useMirror ? job.deck.dice : job.opponent ? job.opponent.dice : profile.deck, classes: sideClasses[1] },
      difficulty: job.difficulty,
      playerIsAi: true,
      aiOverrides,
      tuning,
    });
    if (r.winner === 0) out.wins++;
    else if (r.winner === null) out.draws++;
    out.waves.push(r.waves);
    out.durations.push(r.duration);
    out.kills += r.kills;
    out.merges += r.merges;
    out.summons += r.summons;
    out.powers += r.powers;
    out.leaks += r.leaks;
  }
  return out;
}

if (!isMainThread) {
  const sim = await import(workerData.bundle);
  applyStats(sim, workerData.statSpecs);
  // worker 不继承 process.argv，覆盖项只能通过 workerData 传进来
  Object.assign(tuning, workerData.tuning ?? {});
  aiOverrides.forEach((o, i) => Object.assign(o, (workerData.aiOverrides ?? [])[i] ?? {}));
  sideClasses.forEach((o, i) => Object.assign(o, (workerData.classes ?? [])[i] ?? {}));
  parentPort.postMessage(workerData.jobs.map((job) => runJob(sim, job, workerData.mirror === true)));
} else {
  await main();
}

async function main() {
  const cacheDir = join(process.cwd(), 'node_modules', '.cache');
  mkdirSync(cacheDir, { recursive: true });
  const outfile = join(cacheDir, 'random-dice-sim.mjs');
  await build({
    entryPoints: ['src/game/sim.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    logLevel: 'error',
  });
  const bundle = pathToFileURL(outfile).href;
  const sim = await import(bundle + '?t=' + Date.now());
  applyStats(sim);
  // 阶级覆盖里的 "*" 表示所有没单独指定的骰子
  for (const o of sideClasses) {
    if (o['*'] === undefined) continue;
    const all = o['*'];
    delete o['*'];
    for (const id of Object.keys(sim.DICE)) if (o[id] === undefined) o[id] = all;
  }

  const decks = (args.decks ?? sim.PRESET_DECKS.map((d) => d.id).join(','))
    .split(',')
    .map((spec) => {
      const deck = resolveDeck(sim, spec);
      if (!deck) console.log('未知卡组：' + spec);
      return deck;
    })
    .filter(Boolean);
  let oppDeck = null;
  if (args.vs) {
    oppDeck = resolveDeck(sim, args.vs);
    if (!oppDeck) {
      console.log('未知对手卡组：' + args.vs);
      process.exitCode = 1;
      return;
    }
  }
  if (!decks.length) {
    process.exitCode = 1;
    return;
  }
  const byId = new Map(decks.map((d) => [d.id, d]));

  const jobs = [];
  if (args.matrix === 'true') {
    for (const a of decks) {
      for (const b of decks) jobs.push({ deck: a, opponent: b, n, seed: seed0 + jobs.length * 104729, difficulty });
    }
  } else if (args.sweep === 'true') {
    for (const a of decks) {
      for (const d of ['easy', 'normal', 'hard']) {
        const perDifficulty = args['vs-' + d] ? resolveDeck(sim, args['vs-' + d]) : null;
        if (args['vs-' + d] && !perDifficulty) console.log('未知对手卡组：' + args['vs-' + d]);
        jobs.push({ deck: a, opponent: perDifficulty ?? oppDeck, n, seed: seed0 + jobs.length * 104729, difficulty: d });
      }
    }
  } else {
    for (const a of decks) jobs.push({ deck: a, opponent: oppDeck, n, seed: seed0, difficulty });
  }

  const threads = Math.max(1, Math.min(jobs.length, Number(args.jobs ?? Math.min(8, os.cpus().length))));
  const slices = Array.from({ length: threads }, () => []);
  jobs.forEach((job, i) => slices[i % threads].push(job));
  const parts = await Promise.all(
    slices
      .filter((slice) => slice.length > 0)
      .map(
        (slice) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(new URL(import.meta.url), { workerData: { bundle, jobs: slice, tuning, aiOverrides, classes: sideClasses, mirror, statSpecs } });
            worker.once('message', resolve);
            worker.once('error', reject);
          }),
      ),
  );
  const results = parts.flat();

  const pct = (x) => (x * 100).toFixed(1) + '%';
  const avg = (list, f) => list.reduce((a, v) => a + f(v), 0) / Math.max(1, list.length);
  const median = (list) => {
    const s = [...list].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  const minutes = (sec) => (sec / 60).toFixed(1) + ' 分';
  const width = (s) => [...s].reduce((w, ch) => w + (ch.codePointAt(0) > 0x2e7f ? 2 : 1), 0);
  const padEnd = (s, w) => s + ' '.repeat(Math.max(0, w - width(s)));
  const padStart = (s, w) => ' '.repeat(Math.max(0, w - width(s))) + s;
  const overrideText = [
    Object.keys(tuning).length ? JSON.stringify(tuning) : '',
    statSpecs.length ? '数值 ' + statSpecs.join(' ') : '',
    aiOverrides.some((o) => Object.keys(o).length) ? 'AI ' + JSON.stringify(aiOverrides) : '',
    sideClasses.some((o) => Object.keys(o).length) ? '阶级 ' + JSON.stringify(sideClasses) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const nameW = Math.max(8, ...decks.map((d) => width(d.name)));

  if (args.matrix === 'true') {
    console.log('随机骰子 3D · 卡组强度矩阵');
    console.log('每格 ' + n + ' 场 · 难度 ' + difficulty + '（双方同档 AI）' + (overrideText ? ' · 覆盖 ' + overrideText : ''));
    console.log('行 = 玩家卡组，列 = 对手卡组，数值为行方胜率');
    console.log('');
    const cellW = Math.max(10, ...decks.map((d) => width(d.name) + 2));
    const cell = new Map(results.map((r) => [r.deck + '|' + r.opponent, r]));
    console.log(padEnd('', nameW) + decks.map((d) => padStart(d.name, cellW)).join(''));
    for (const a of decks) {
      let line = padEnd(a.name, nameW);
      const field = [];
      for (const b of decks) {
        const r = cell.get(a.id + '|' + b.id);
        const rate = r ? r.wins / r.n : 0;
        if (a.id !== b.id) field.push(rate);
        line += padStart(pct(rate), cellW);
      }
      line += padStart('平均 ' + pct(avg(field, (x) => x)), cellW + 4);
      console.log(line);
    }
    console.log('');
    for (const a of decks) {
      const rs = results.filter((r) => r.deck === a.id);
      console.log(
        padEnd(a.name, nameW) +
          ' 场次 ' + rs.reduce((t, r) => t + r.n, 0) +
          ' · 中位波次 ' + median(rs.flatMap((r) => r.waves)) +
          ' · 中位时长 ' + minutes(median(rs.flatMap((r) => r.durations))) +
          ' · 召唤 ' + avg(rs, (r) => r.summons / r.n).toFixed(1) +
          ' · 合成 ' + avg(rs, (r) => r.merges / r.n).toFixed(1) +
          ' · 强化 ' + avg(rs, (r) => r.powers / r.n).toFixed(1) +
          ' · 漏怪 ' + avg(rs, (r) => r.leaks / r.n).toFixed(1),
      );
    }
    return;
  }

  if (args.sweep === 'true') {
    console.log('随机骰子 3D · 三档难度汇总');
    console.log('每格 ' + n + ' 场 · 玩家卡组 vs 各档 AI 卡组（双方同档决策质量）' + (overrideText ? ' · 覆盖 ' + overrideText : ''));
    console.log('');
    const cellW = 22;
    console.log(padEnd('', nameW) + ['简单', '普通', '困难'].map((t) => padStart(t, cellW)).join(''));
    const cell = new Map(results.map((r) => [r.deck + '|' + r.difficulty, r]));
    for (const a of decks) {
      let line = padEnd(a.name, nameW);
      for (const d of ['easy', 'normal', 'hard']) {
        const r = cell.get(a.id + '|' + d);
        line += padStart(r ? pct(r.wins / r.n) + ' · 中位 ' + minutes(median(r.durations)) : '-', cellW);
      }
      console.log(line);
    }
    return;
  }

  console.log('随机骰子 3D · 批量模拟');
  console.log(
    '场次 ' + n +
      ' · 难度 ' + difficulty +
      ' · 模式 ' + (mirror ? '镜像（同卡组互打）' : oppDeck ? '对手卡组 ' + oppDeck.name : '玩家卡组 vs AI 卡组') +
      (overrideText ? ' · 覆盖 ' + overrideText : ''),
  );
  console.log('');
  for (const a of decks) {
    const r = results.find((x) => x.deck === a.id);
    if (!r) continue;
    const hist = {};
    for (const w of r.waves) {
      const k = Math.floor(w / 5) * 5;
      hist[k] = (hist[k] || 0) + 1;
    }
    console.log(
      padEnd(a.name, nameW) +
        ' 胜率 ' + pct(r.wins / r.n) +
        ' · 波次 均值 ' + avg(r.waves, (x) => x).toFixed(1) +
        ' / 中位 ' + median(r.waves) +
        ' · 时长 均值 ' + minutes(avg(r.durations, (x) => x)) +
        ' / 中位 ' + minutes(median(r.durations)) +
        ' · 召唤 ' + (r.summons / r.n).toFixed(1) +
        ' · 合成 ' + (r.merges / r.n).toFixed(1) +
        ' · 强化 ' + (r.powers / r.n).toFixed(1) +
        ' · 漏怪 ' + (r.leaks / r.n).toFixed(1) +
        (r.draws ? ' · 未结束 ' + r.draws : ''),
    );
    console.log(
      ' '.repeat(nameW + 1) +
        '波次分布 ' +
        Object.keys(hist)
          .sort((a, b) => Number(a) - Number(b))
          .map((k) => k + '-' + (Number(k) + 4) + ':' + pct(hist[k] / r.n))
          .join('  '),
    );
  }
}
