// 无界面批量模拟入口：tools/simulate.mjs 会打包这个文件并在 Node 里运行。
import { SIM_DT } from '../core/balance';
import type { Side } from '../core/types';
import { Battle, BattleOptions } from './Battle';

export * from '../core/balance';
export { DICE, DICE_ORDER, START_CLASS, stat } from '../core/diceData';
export * from '../core/traitData';
export { AI_PROFILES, BOSS_POOLS, PRESET_DECKS } from '../core/enemyData';
export { Battle } from './Battle';
export { attackInterval } from './combat';
export * from './path';

export interface SimResult {
  winner: Side | null;
  waves: number;
  duration: number;
  kills: number;
  merges: number;
  summons: number;
  powers: number;
  leaks: number;
  damage: number;
  bestHit: number;
  spLeft: number;
  hearts: number;
}

export function runBattle(opts: BattleOptions, maxSeconds = 3600): SimResult {
  const b = new Battle({ ...opts, recordEvents: false });
  const maxSteps = Math.round(maxSeconds / SIM_DT);
  let steps = 0;
  while (b.winner === null && steps < maxSteps) {
    b.step(SIM_DT);
    steps++;
  }
  const p = b.sides[0];
  return {
    winner: b.winner,
    waves: p.wave.wave,
    duration: b.time,
    kills: p.kills,
    merges: p.merges,
    summons: p.summons,
    powers: p.powers,
    leaks: p.leaks,
    damage: p.damage,
    bestHit: p.bestHit,
    spLeft: p.sp,
    hearts: p.hearts,
  };
}
