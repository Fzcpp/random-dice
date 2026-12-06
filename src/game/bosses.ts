// Boss 技能。冷却取 NamuWiki 数值，技能描述取 wiki.gg Bosses。
import {
  BERSERK_HP, BERSERK_WAVE, BOSS_HP_REMAIN, CLOUD_DURATION, DASH_DISTANCE, GRAVITY_DELAY,
  METEOR_DELAY, PATH_LENGTH, SILENCE_DURATION, SLOTS, TUNING,
} from '../core/balance';
import { BOSSES } from '../core/enemyData';
import type { Side } from '../core/types';
import type { Battle, Die, Enemy, SideState } from './Battle';

function diceSlots(s: SideState, ok: (d: Die) => boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < SLOTS; i++) {
    const d = s.board[i];
    if (d && ok(d)) out.push(i);
  }
  return out;
}

/** 小怪阶段结束后生成 Boss：生命 = TUNING.bossHpPerWave × 波次 + 0.5 × 场上剩余小怪生命之和 */
export function spawnBoss(b: Battle, s: SideState): number {
  const wave = s.wave.wave;
  const bossId = b.bossOrder[(wave - 1) % b.bossOrder.length];
  let remain = 0;
  for (const e of b.enemiesOn(s.index)) if (e.kind !== 'boss') remain += e.hp;
  let hp = TUNING.bossHpPerWave * wave + BOSS_HP_REMAIN * remain;
  const berserk = wave >= BERSERK_WAVE;
  if (berserk) hp *= BERSERK_HP;
  const e = b.spawnEnemy({ kind: 'boss', boss: bossId, side: s.index, hp, speed: b.mobSpeed('boss', wave), dist: 0, berserk });
  e.castT = BOSSES[bossId].firstCast;
  return e.id;
}

function roar(b: Battle, s: SideState, e: Enemy, slots: number[]): void {
  const all = diceSlots(s, () => true);
  const n = Math.min(all.length, Math.floor(all.length / 2) + (e.berserk ? 1 : 0));
  b.rng.shuffle(all);
  for (let i = 0; i < n; i++) {
    // 泡泡：抵消一次咆哮降点
    if (b.bubbleBlock(s.index, all[i])) continue;
    b.reducePips(s.index, all[i], 1, 'roar');
    slots.push(all[i]);
  }
}

function cast(b: Battle, s: SideState, e: Enemy): void {
  const side = s.index;
  const slots: number[] = [];
  switch (e.boss) {
    case 'snake': {
      const wave = s.wave.wave;
      const dist = Math.min(PATH_LENGTH - 0.5, e.dist + (e.berserk ? 1.5 : 0));
      const normalHp = e.hp * (e.berserk ? 0.15 : 0.1);
      const fastHp = e.hp * (e.berserk ? 0.08 : 0.05);
      for (let i = 0; i < 2; i++) b.spawnEnemy({ kind: 'common', side, hp: normalHp, speed: b.mobSpeed('common', wave), dist });
      b.spawnEnemy({ kind: 'speed', side, hp: fastHp, speed: b.mobSpeed('speed', wave), dist });
      break;
    }
    case 'silence': {
      const n = e.berserk ? Math.min(5, 2 + e.castIndex) : 2;
      const pool = diceSlots(s, (d) => d.silence <= 0);
      b.rng.shuffle(pool);
      for (let i = 0; i < Math.min(n, pool.length); i++) {
        // 泡泡：抵消一次沉默
        if (b.bubbleBlock(side, pool[i])) continue;
        (s.board[pool[i]] as Die).silence = SILENCE_DURATION;
        slots.push(pool[i]);
      }
      break;
    }
    case 'knight': {
      for (let i = 0; i < SLOTS; i++) {
        // 泡泡：抵消一次变形
        if (!s.board[i] || b.bubbleBlock(side, i)) continue;
        b.transformDie(side, i, b.rng.pick(s.deck), 'knight');
        slots.push(i);
      }
      break;
    }
    case 'magician': {
      if (e.castIndex % 2 === 0) {
        const pool = diceSlots(s, () => true);
        if (pool.length) {
          const slot = b.rng.pick(pool);
          // 泡泡：抵消一次陨石
          if (!b.bubbleBlock(side, slot)) {
            const d = s.board[slot] as Die;
            b.meteors.push({ side, slot, dieId: d.id, t: METEOR_DELAY });
            if (e.berserk) e.shieldT = METEOR_DELAY;
            slots.push(slot);
            b.emit({ t: 'meteor', side, slot, delay: METEOR_DELAY });
          }
        }
      } else {
        e.hp = Math.min(e.maxHp, e.hp + e.maxHp * (e.berserk ? 0.3 : 0.2));
      }
      break;
    }
    case 'leon': {
      if (e.castIndex % 2 === 0) {
        roar(b, s, e, slots);
      } else if (e.locked <= 0) {
        e.dist = Math.min(PATH_LENGTH - 0.05, e.dist + DASH_DISTANCE);
      }
      break;
    }
    case 'ix10': {
      const n = e.berserk ? 3 : 2;
      const pool = diceSlots(s, (d) => !d.hacked);
      b.rng.shuffle(pool);
      for (let i = 0; i < Math.min(n, pool.length); i++) {
        // 泡泡：抵消一次篡改
        if (b.bubbleBlock(side, pool[i])) continue;
        (s.board[pool[i]] as Die).hacked = true;
        slots.push(pool[i]);
      }
      b.boardChanged(side);
      break;
    }
    case 'basilisk': {
      const pool = b.bossOrder.filter((id) => id !== 'basilisk');
      if (pool.length) {
        const bossId = b.rng.pick(pool);
        const mini = b.spawnEnemy({
          kind: 'boss',
          boss: bossId,
          side,
          hp: e.hp * 0.5,
          speed: b.mobSpeed('boss', s.wave.wave) * 2,
          dist: e.dist,
          mini: true,
          berserk: e.berserk,
        });
        mini.castT = BOSSES[bossId].firstCast;
      }
      break;
    }
    case 'gravitor': {
      const pool = diceSlots(s, (d) => d.gravity <= 0);
      if (pool.length) {
        const slot = b.rng.pick(pool);
        // 泡泡：抵消一次引力
        if (!b.bubbleBlock(side, slot)) {
          (s.board[slot] as Die).gravity = GRAVITY_DELAY;
          slots.push(slot);
        }
      }
      break;
    }
    case 'nimbus': {
      b.clouds.push({ id: b.nextId++, side, dist: e.dist, t: CLOUD_DURATION });
      break;
    }
    default:
      break;
  }
  e.castIndex++;
  if (e.boss) b.emit({ t: 'bossSkill', side, boss: e.boss, skill: e.boss, slots });
}

export function updateBosses(b: Battle, s: SideState, dt: number): void {
  for (const e of b.enemiesOn(s.index)) {
    if (e.kind !== 'boss' || !e.boss || e.boss === 'slime') continue;
    e.castT -= dt;
    if (e.castT > 0) continue;
    e.castT += BOSSES[e.boss].cooldown * b.bossCooldown(s.index, e);
    // 屏障：挡下时技能不施放，Boss 下次冷却结束后再试
    if (b.tryBarrier(s.index, e.boss)) continue;
    cast(b, s, e);
  }
}

/** Boss 被击杀：史莱姆分裂、沉默解除、狂暴 Boss 的临死技能 */
export function onBossDeath(b: Battle, e: Enemy, _by: Side): void {
  const s = b.sides[e.side];
  if (e.boss === 'slime' && e.splitGen < 2) {
    const n = e.berserk ? 3 : 2;
    for (let i = 0; i < n; i++) {
      b.spawnEnemy({
        kind: 'boss',
        boss: 'slime',
        side: e.side,
        hp: e.maxHp * 0.3,
        speed: e.speed * 0.8,
        dist: e.dist,
        mini: true,
        berserk: e.berserk,
        splitGen: e.splitGen + 1,
      });
    }
    return;
  }
  if (e.boss === 'silence') {
    for (const d of s.board) if (d) d.silence = 0;
  }
  if (!e.berserk) return;
  if (e.boss === 'knight' || e.boss === 'gravitor' || e.boss === 'nimbus') {
    if (!b.tryBarrier(e.side, e.boss)) cast(b, s, e);
  } else if (e.boss === 'leon') {
    if (!b.tryBarrier(e.side, 'leon')) {
      const slots: number[] = [];
      roar(b, s, e, slots);
      b.emit({ t: 'bossSkill', side: e.side, boss: 'leon', skill: 'roar', slots });
    }
  }
}
