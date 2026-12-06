// 公共类型：规则核心与界面共用，不依赖 DOM 与 three.js。

export type Rarity = 'common' | 'rare' | 'unique' | 'legendary';

export type DiceId =
  | 'fire' | 'electric' | 'wind' | 'poison' | 'ice' | 'iron' | 'broken' | 'gamble' | 'lock'
  | 'mine' | 'light' | 'thorn' | 'sacrifice' | 'crack' | 'critical' | 'energy' | 'arrow' | 'slingshot' | 'randomgrowth'
  | 'sword' | 'smite'
  | 'mimic' | 'infect' | 'absorb' | 'mightywind' | 'gear'
  | 'death' | 'modifiedelectric' | 'crackedgrowth' | 'snowball' | 'wave' | 'clone' | 'pinball' | 'laser'
  | 'switch' | 'teleport' | 'speedgun' | 'exhaust'
  | 'berserker' | 'solitude' | 'barrier' | 'bounty'
  | 'flame' | 'rock' | 'healing'
  | 'growth' | 'joker' | 'summoner' | 'assassin' | 'blizzard' | 'hell'
  | 'silence' | 'royal' | 'combo' | 'time' | 'flow'
  | 'nuclear' | 'landmine' | 'sand' | 'typhoon' | 'bubble'
  | 'shield' | 'atomic' | 'rage' | 'medusa' | 'tsunami';

export type BossId =
  | 'snake' | 'silence' | 'knight' | 'magician' | 'leon' | 'ix10' | 'basilisk' | 'slime' | 'gravitor' | 'nimbus';

export type EnemyKind = 'common' | 'speed' | 'big' | 'boss' | 'ghost';

export type TargetMode = 'front' | 'strong' | 'weak' | 'random' | 'none';

export type Difficulty = 'easy' | 'normal' | 'hard';

/** 0 = 玩家，1 = 对手 */
export type Side = 0 | 1;

export interface StatLine {
  /** 起始阶级下的数值 */
  base: number;
  /** 每提升 1 阶级的变化量 */
  perClass?: number;
  /** 每次局内强化的变化量 */
  perPower?: number;
}

export type DiceRole = 'damage' | 'control' | 'economy' | 'support' | 'special';

export interface DiceDef {
  id: DiceId;
  name: string;
  rarity: Rarity;
  target: TargetMode;
  role: DiceRole;
  /** 卡片上的一句话说明 */
  desc: string;
  /** 起始阶级：普通 1、稀有 3、独特 5、传说 7 */
  startClass: number;
  /** 界面主色：发光色 */
  color: string;
  /** 骰胚哑光色：与发光色同色相 */
  body: string;
  stats: Record<string, StatLine>;
}

export interface BossDef {
  id: BossId;
  name: string;
  /** 首次施法延迟（秒） */
  firstCast: number;
  /** 技能冷却（秒） */
  cooldown: number;
  desc: string;
  berserk: string;
}
