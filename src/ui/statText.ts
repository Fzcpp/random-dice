// 骰子属性的中文名与数值格式，HUD 与图鉴共用。
import { fmt, pct } from './dom';

export const STAT_LABEL: Record<string, string> = {
  dmg: '伤害',
  interval: '出手间隔',
  splash: '溅射伤害',
  chain: '连锁伤害',
  speedUp: '攻速加成',
  poison: '中毒伤害/秒',
  slow: '减速/层',
  lockChance: '定身概率',
  lockDur: '定身时间',
  mineSp: '每次产出 SP',
  mineCd: '产出间隔',
  lightBuff: '相邻攻速加成',
  trapDmg: '陷阱伤害',
  trapDur: '陷阱持续',
  sacSp: '返还 SP/点',
  crack: '易伤/层',
  gas: '毒雾伤害/秒',
  gasDur: '毒雾持续',
  absorbSp: '每次吸取 SP',
  absorbCd: '吸取间隔',
  gustDur: '阵风持续',
  gustCd: '阵风间隔',
  gearRate: '相连加成',
  growDur: '成长间隔',
  blizSlow: '减速/层',
  blizCd: '冷却',
  hellChance: '即死概率',
};

const PCT_KEYS = new Set(['slow', 'lockChance', 'crack', 'gearRate', 'blizSlow', 'hellChance', 'lightBuff', 'speedUp']);
const SEC_KEYS = new Set(['interval', 'lockDur', 'mineCd', 'trapDur', 'gasDur', 'absorbCd', 'gustDur', 'gustCd', 'growDur', 'blizCd']);

export function statText(key: string, v: number): string {
  if (PCT_KEYS.has(key)) return pct(v, 1);
  if (SEC_KEYS.has(key)) return v.toFixed(2) + ' 秒';
  return Number.isInteger(v) ? fmt(v) : v.toFixed(1);
}
