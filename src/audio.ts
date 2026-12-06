/**
 * 随机骰子 3D —— WebAudio 运行时合成音频模块。
 *
 * 全部音效与背景音乐都在运行时用 Web Audio API 合成，不引入任何外部音频文件、
 * 不发起任何网络请求，纯相对路径，可安全跑在 iframe 里。
 *
 * 设计要点：
 *   - 惰性创建 AudioContext：unlock() 之前所有方法都是安全空操作（不抛错、不出声）。
 *   - 路由：sfxBus / musicBus → master → DynamicsCompressor 限幅 → destination。
 *   - 限流：同名音效 40 ms 内不重复触发；单发 voice 总数上限 24，避免密集战斗爆音。
 *   - 音乐：lookahead 调度器（setInterval 轮询 + AudioContext 时钟排期），不随主循环漂移。
 */

/** 全部一次性音效名。 */
export type SfxName =
  | 'click' | 'error' | 'summon' | 'merge' | 'powerup' | 'pip' | 'hit' | 'crit' | 'zap' | 'freeze' | 'poison'
  | 'boom' | 'sp' | 'waveStart' | 'bossSpawn' | 'bossSkill' | 'meteor' | 'leak' | 'heartLost' | 'victory' | 'defeat'
  | 'coin' | 'unlock' | 'upgrade' | 'silence' | 'shuffle' | 'pin' | 'laser' | 'amp' | 'clone'
  | 'swap' | 'teleport' | 'exhaust' | 'berserker' | 'barrier'
  | 'rekindle' | 'boulder' | 'heal' | 'royal' | 'combo'
  | 'nuke' | 'bubblePop' | 'mineBlast' | 'typhoonShift';

/** 背景音乐曲目。 */
export type MusicTrack = 'menu' | 'battle' | 'boss';

type AudioContextCtor = new (contextOptions?: AudioContextOptions) => AudioContext;

interface FilterSpec {
  type: BiquadFilterType;
  freq: number;
  to?: number;
  q?: number;
}

interface ToneSpec {
  freq: number;
  to?: number;
  type?: OscillatorType;
  dur?: number;
  attack?: number;
  decay?: number;
  sustain?: number;
  release?: number;
  gain?: number;
  at?: number;
  detune?: number;
  pan?: number;
  filter?: FilterSpec;
  vibrato?: { rate: number; depth: number };
}

interface NoiseSpec {
  dur: number;
  gain?: number;
  filter?: BiquadFilterType;
  freq?: number;
  to?: number;
  q?: number;
  attack?: number;
  release?: number;
  at?: number;
  pan?: number;
}

interface MusicPlayer {
  track: MusicTrack;
  gain: GainNode;
  timer: number | null;
  nextTime: number;
  step: number;
  alive: boolean;
}

const MASTER_GAIN = 0.9;
const SFX_GAIN = 0.85;
const MUSIC_GAIN = 0.45;

const VOICE_LIMIT = 24;
const RETRIGGER_GUARD_MS = 40;
const CROSSFADE = 0.6;
const LOOKAHEAD = 0.15;
const TICK_MS = 25;

const TRACK_BPM: Record<MusicTrack, number> = { menu: 80, battle: 120, boss: 140 };

/** 菜单：两小节一循环的 A 小调五声旋律（每 8 分音符一个音）。 */
const MENU_MELODY: number[] = [
  69, 72, 76, 74, 72, 69, 67, 64,
  69, 72, 74, 76, 72, 69, 67, 65,
];
const MENU_PAD: number[] = [57, 60, 64];
const MENU_BASS: number[] = [45, 41, 48, 43];

/** 战斗：四小节循环的和声与贝斯网格（每小节 16 个 16 分音符）。 */
const BATTLE_CHORDS: Array<{ root: number; tones: number[] }> = [
  { root: 45, tones: [57, 60, 64, 69] },
  { root: 41, tones: [53, 57, 60, 65] },
  { root: 48, tones: [48, 55, 60, 64] },
  { root: 43, tones: [55, 59, 62, 67] },
];
const BATTLE_BASS: number[][] = [
  [45, 0, 45, 0, 45, 0, 45, 43, 45, 0, 45, 0, 45, 43, 45, 0],
  [41, 0, 41, 0, 41, 0, 41, 43, 41, 0, 41, 0, 41, 43, 41, 0],
  [48, 0, 48, 0, 48, 0, 48, 43, 48, 0, 48, 0, 45, 43, 48, 0],
  [43, 0, 43, 0, 43, 0, 43, 45, 43, 0, 43, 0, 41, 43, 43, 0],
];

/** Boss：小调不协和的紧张循环。 */
const BOSS_CHORDS: Array<{ root: number; tones: number[] }> = [
  { root: 45, tones: [69, 72, 75, 81] },
  { root: 45, tones: [69, 72, 75, 81] },
  { root: 44, tones: [68, 71, 75, 80] },
  { root: 43, tones: [67, 70, 74, 79] },
];

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

/**
 * 游戏音频：程序化音效 + 程序化背景音乐。
 *
 * 用法：`import { audio } from './audio.js'`，在用户手势里调用 `audio.unlock()`。
 */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private sfxVolume = SFX_GAIN;
  private musicVolume = MUSIC_GAIN;

  private readonly lastPlayed = new Map<SfxName, number>();
  private readonly voiceEnds: number[] = [];

  private readonly players: MusicPlayer[] = [];
  private readonly timeouts: number[] = [];

  private desiredTrack: MusicTrack | null = null;
  private paused = false;

  constructor() {
    // 构造阶段刻意不做任何事：AudioContext 只能在 unlock() 里创建。
  }

  /** 供外部查询是否已经解锁（只读，副作用为空）。 */
  get ready(): boolean {
    return this.ctx !== null && this.ctx.state !== 'closed';
  }

  /**
   * 在用户手势里调用，创建 / 恢复 AudioContext。可以安全地反复调用。
   */
  unlock(): void {
    try {
      if (!this.ctx) {
        const Ctor = GameAudio.contextCtor();
        if (!Ctor) return;
        const ctx = new Ctor();
        this.ctx = ctx;
        this.buildGraph(ctx);
      }
      const ctx = this.ctx;
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        const p = ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(() => undefined);
      }
      // 之前请求过音乐但当时还没解锁，这里补上。
      if (this.desiredTrack) this.applyMusic();
    } catch {
      // Web Audio 不可用时保持静默，绝不抛错。
    }
  }

  /**
   * 播放一次性音效。未解锁或不支持 Web Audio 时是安全空操作。
   */
  play(name: SfxName, opts?: { volume?: number; pitch?: number }): void {
    try {
      const ctx = this.ctx;
      if (!ctx || this.paused || ctx.state === 'closed') return;
      const bus = this.sfxBus;
      if (!bus) return;

      const stamp = nowMs();
      const last = this.lastPlayed.get(name);
      if (last !== undefined && stamp - last < RETRIGGER_GUARD_MS) return;
      this.lastPlayed.set(name, stamp);

      this.pruneVoices(stamp);
      if (this.voiceEnds.length >= VOICE_LIMIT) return;

      const volume = clamp01(opts && opts.volume !== undefined ? opts.volume : 1);
      if (volume <= 0) return;
      const rawPitch = opts && opts.pitch !== undefined ? opts.pitch : 1;
      const pitch = Number.isFinite(rawPitch) && rawPitch > 0 ? Math.min(4, Math.max(0.25, rawPitch)) : 1;

      const dur = this.renderSfx(name, bus, ctx.currentTime, volume, pitch);
      this.voiceEnds.push(stamp + dur * 1000 + 60);
    } catch {
      // 任何异常都不允许冒泡到游戏逻辑。
    }
  }

  /** 设置音效 / 音乐音量（0..1），跨调用保持，平滑过渡。 */
  setVolumes(sfx: number, music: number): void {
    this.sfxVolume = clamp01(sfx);
    this.musicVolume = clamp01(music);
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.sfxBus) this.ramp(this.sfxBus.gain, this.sfxVolume, ctx.currentTime);
    if (this.musicBus) this.ramp(this.musicBus.gain, this.musicVolume, ctx.currentTime);
  }

  /** 切换背景音乐；null 停止音乐。切换时约 0.6 秒交叉淡入淡出。 */
  setMusic(track: MusicTrack | null): void {
    this.desiredTrack = track;
    this.applyMusic();
  }

  /** 暂停全部音频（页面隐藏、暂停菜单）。 */
  suspend(): void {
    if (this.paused) return;
    this.paused = true;
    for (const player of this.players) this.stopScheduler(player);
    const ctx = this.ctx;
    if (ctx && ctx.state === 'running') {
      const p = ctx.suspend();
      if (p && typeof p.catch === 'function') p.catch(() => undefined);
    }
  }

  /** 恢复音频。 */
  resume(): void {
    if (!this.paused) {
      const ctx = this.ctx;
      if (ctx && ctx.state === 'suspended') {
        const p = ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(() => undefined);
      }
      return;
    }
    this.paused = false;
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(() => undefined);
    }
    const active = this.players.filter((pl) => pl.alive);
    if (active.length === 0) {
      this.applyMusic();
      return;
    }
    for (const player of active) this.startScheduler(player);
  }

  /** 释放全部资源。之后的调用都是安全空操作。 */
  dispose(): void {
    for (const player of this.players) this.teardownPlayer(player);
    this.players.length = 0;
    for (const id of this.timeouts) {
      if (typeof window !== 'undefined') window.clearTimeout(id);
    }
    this.timeouts.length = 0;
    this.voiceEnds.length = 0;
    this.lastPlayed.clear();
    this.paused = false;

    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.sfxBus = null;
    this.musicBus = null;
    this.limiter = null;
    this.noiseBuffer = null;

    if (ctx) {
      try {
        const p = ctx.close();
        if (p && typeof p.catch === 'function') p.catch(() => undefined);
      } catch {
        // 忽略关闭异常。
      }
    }
  }

  // ---------------------------------------------------------------- 内部实现

  private static contextCtor(): AudioContextCtor | null {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
    return w.AudioContext || w.webkitAudioContext || null;
  }

  private buildGraph(ctx: AudioContext): void {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.setValueAtTime(-8, ctx.currentTime);
    limiter.knee.setValueAtTime(6, ctx.currentTime);
    limiter.ratio.setValueAtTime(12, ctx.currentTime);
    limiter.attack.setValueAtTime(0.003, ctx.currentTime);
    limiter.release.setValueAtTime(0.18, ctx.currentTime);
    limiter.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.setValueAtTime(MASTER_GAIN, ctx.currentTime);
    master.connect(limiter);

    const sfxBus = ctx.createGain();
    sfxBus.gain.setValueAtTime(this.sfxVolume, ctx.currentTime);
    sfxBus.connect(master);

    const musicBus = ctx.createGain();
    musicBus.gain.setValueAtTime(this.musicVolume, ctx.currentTime);
    musicBus.connect(master);

    const seconds = 2;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    this.master = master;
    this.sfxBus = sfxBus;
    this.musicBus = musicBus;
    this.limiter = limiter;
    this.noiseBuffer = buffer;
  }

  private ramp(param: AudioParam, target: number, time: number): void {
    try {
      const now = Math.max(time, 0);
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(target, now + 0.05);
    } catch {
      // 忽略参数异常。
    }
  }

  private pruneVoices(stamp: number): void {
    let write = 0;
    for (let i = 0; i < this.voiceEnds.length; i++) {
      if (this.voiceEnds[i] > stamp) this.voiceEnds[write++] = this.voiceEnds[i];
    }
    this.voiceEnds.length = write;
  }

  private connectOut(node: AudioNode, out: AudioNode, pan?: number): void {
    const ctx = this.ctx;
    if (!ctx) {
      node.connect(out);
      return;
    }
    if (pan === undefined || pan === 0 || typeof ctx.createStereoPanner !== 'function') {
      node.connect(out);
      return;
    }
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), ctx.currentTime);
    node.connect(panner);
    panner.connect(out);
  }

  /** 单个振荡器音：可做频率滑音、ADSR、滤波、颤音。 */
  private tone(bus: AudioNode, at: number, spec: ToneSpec): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const t0 = at + (spec.at || 0);
    const dur = Math.max(0.02, spec.dur === undefined ? 0.2 : spec.dur);
    const attack = Math.min(Math.max(spec.attack === undefined ? 0.004 : spec.attack, 0.0005), dur * 0.6);
    const decay = Math.max(0.005, spec.decay === undefined ? dur - attack : spec.decay);
    const sustain = Math.min(1, Math.max(0, spec.sustain === undefined ? 0 : spec.sustain));
    const release = Math.max(0.005, spec.release === undefined ? Math.min(0.18, dur * 0.5) : spec.release);
    const peak = Math.max(0.0002, spec.gain === undefined ? 0.2 : spec.gain);

    const osc = ctx.createOscillator();
    osc.type = spec.type || 'sine';
    const f0 = Math.max(20, spec.freq);
    osc.frequency.setValueAtTime(f0, t0);
    if (spec.to !== undefined && spec.to > 0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, spec.to), t0 + dur);
    }
    if (spec.detune) osc.detune.setValueAtTime(spec.detune, t0);

    const gain = ctx.createGain();
    const tA = t0 + attack;
    const tD = tA + decay;
    const tEnd = Math.max(tD, t0 + dur);
    const tRel = tEnd + release;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(peak, tA);
    if (sustain > 0) {
      gain.gain.linearRampToValueAtTime(peak * sustain, tD);
      gain.gain.setValueAtTime(peak * sustain, tEnd);
    } else {
      gain.gain.exponentialRampToValueAtTime(0.0001, tD);
    }
    gain.gain.exponentialRampToValueAtTime(0.0001, tRel);

    let tail: AudioNode = osc;
    if (spec.filter) {
      const filter = ctx.createBiquadFilter();
      filter.type = spec.filter.type;
      filter.frequency.setValueAtTime(Math.max(20, spec.filter.freq), t0);
      if (spec.filter.to !== undefined && spec.filter.to > 0) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(20, spec.filter.to), t0 + dur);
      }
      filter.Q.setValueAtTime(spec.filter.q === undefined ? 1 : spec.filter.q, t0);
      tail.connect(filter);
      tail = filter;
    }
    tail.connect(gain);
    this.connectOut(gain, bus, spec.pan);

    if (spec.vibrato) {
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(Math.max(0.1, spec.vibrato.rate), t0);
      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(spec.vibrato.depth, t0);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      lfo.start(t0);
      lfo.stop(tRel + 0.02);
    }

    osc.start(t0);
    osc.stop(tRel + 0.02);
  }

  /** 噪声层：可做带通 / 低通扫频，用来做气流、爆炸、脚步、碎纸声。 */
  private noise(bus: AudioNode, at: number, spec: NoiseSpec): void {
    const ctx = this.ctx;
    const buffer = this.noiseBuffer;
    if (!ctx || !buffer) return;

    const t0 = at + (spec.at || 0);
    const dur = Math.max(0.015, spec.dur);
    const attack = Math.min(Math.max(spec.attack === undefined ? 0.003 : spec.attack, 0.0005), dur * 0.6);
    const release = Math.max(0.004, spec.release === undefined ? Math.min(0.12, dur * 0.6) : spec.release);
    const peak = Math.max(0.0002, spec.gain === undefined ? 0.1 : spec.gain);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = spec.filter || 'bandpass';
    filter.frequency.setValueAtTime(Math.max(20, spec.freq === undefined ? 1200 : spec.freq), t0);
    if (spec.to !== undefined && spec.to > 0) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, spec.to), t0 + dur);
    }
    filter.Q.setValueAtTime(spec.q === undefined ? 1 : spec.q, t0);

    const gain = ctx.createGain();
    const tA = t0 + attack;
    const tRel = t0 + dur + release;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(peak, tA);
    gain.gain.exponentialRampToValueAtTime(0.0001, tRel);

    src.connect(filter);
    filter.connect(gain);
    this.connectOut(gain, bus, spec.pan);

    const maxOffset = Math.max(0, buffer.duration - dur - 0.05);
    src.start(t0, Math.random() * maxOffset);
    src.stop(tRel + 0.02);
  }

  // ------------------------------------------------------------ 音效渲染

  /** 返回该音效的总时长（秒），用于 voice 计数。 */
  private renderSfx(name: SfxName, bus: AudioNode, at: number, volume: number, pitch: number): number {
    const ctx = this.ctx;
    if (!ctx) return 0;

    const voice = ctx.createGain();
    voice.gain.setValueAtTime(volume, at);
    voice.connect(bus);

    const out = voice;
    const jitter = (amount: number): number => 1 + (Math.random() * 2 - 1) * amount;
    const f = (midi: number): number => midiToFreq(midi) * pitch;

    switch (name) {
      case 'swap': {
        // 换位：两声交叉的上下滑音。
        this.tone(out, at, {
          freq: f(64), to: f(71), type: 'triangle', dur: 0.12, attack: 0.004, decay: 0.11, gain: 0.13,
        });
        this.tone(out, at + 0.09, {
          freq: f(71), to: f(64), type: 'triangle', dur: 0.12, attack: 0.004, decay: 0.11, gain: 0.11,
        });
        return 0.3;
      }
      case 'teleport': {
        // 传送：下行扫频 + 收束的噪声。
        this.tone(out, at, {
          freq: f(88), to: f(60), type: 'sine', dur: 0.22, attack: 0.005, decay: 0.2, gain: 0.13,
          vibrato: { rate: 14, depth: 12 },
        });
        this.noise(out, at, { dur: 0.16, gain: 0.05, filter: 'bandpass', freq: 2400, to: 700, q: 2 });
        return 0.3;
      }
      case 'exhaust': {
        // 耗尽：低沉的下滑音。
        this.tone(out, at, {
          freq: f(57), to: f(45), type: 'sawtooth', dur: 0.3, attack: 0.01, decay: 0.28, gain: 0.12,
          filter: { type: 'lowpass', freq: 1200, to: 400, q: 1.5 },
        });
        return 0.36;
      }
      case 'berserker': {
        // 狂战士爆发：低频锯齿波上行 + 一阵噪声冲击。
        this.tone(out, at, {
          freq: f(45), to: f(57), type: 'sawtooth', dur: 0.34, attack: 0.006, decay: 0.32, gain: 0.14,
          filter: { type: 'lowpass', freq: 600, to: 2400, q: 1.2 },
        });
        this.noise(out, at, { dur: 0.2, gain: 0.07, filter: 'bandpass', freq: 900, to: 3000, q: 1.2, attack: 0.01 });
        return 0.4;
      }
      case 'barrier': {
        // 屏障挡下技能：两声清脆的高音铃 + 短促的金属噪声。
        this.tone(out, at, {
          freq: f(81), type: 'triangle', dur: 0.16, attack: 0.003, decay: 0.15, gain: 0.13,
        });
        this.tone(out, at + 0.07, {
          freq: f(88), type: 'sine', dur: 0.22, attack: 0.003, decay: 0.2, gain: 0.1,
        });
        this.noise(out, at, { dur: 0.06, gain: 0.05, filter: 'highpass', freq: 4200 });
        return 0.34;
      }
      case 'rekindle': {
        // 重燃：火苗窜起的上行滑音 + 一阵短促的噪声。
        this.tone(out, at, {
          freq: f(57), to: f(76), type: 'triangle', dur: 0.26, attack: 0.01, decay: 0.24, gain: 0.13,
        });
        this.noise(out, at, { dur: 0.22, gain: 0.06, filter: 'bandpass', freq: 700, to: 2600, q: 1.2, attack: 0.02 });
        return 0.34;
      }
      case 'boulder': {
        // 滚石：低沉的隆隆声 + 一下闷响。
        this.tone(out, at, {
          freq: f(38), to: f(33), type: 'sine', dur: 0.42, attack: 0.02, decay: 0.4, gain: 0.2,
        });
        this.noise(out, at, { dur: 0.34, gain: 0.07, filter: 'lowpass', freq: 500, to: 180, q: 1, attack: 0.03 });
        return 0.48;
      }
      case 'heal': {
        // 治疗：两声柔和上行的正弦铃音。
        this.tone(out, at, {
          freq: f(72), type: 'sine', dur: 0.2, attack: 0.008, decay: 0.19, gain: 0.11,
        });
        this.tone(out, at + 0.09, {
          freq: f(79), type: 'sine', dur: 0.26, attack: 0.008, decay: 0.24, gain: 0.1,
        });
        return 0.4;
      }
      case 'nuke': {
        // 核爆：厚重的低频轰击 + 一阵下行的噪声冲击。
        this.tone(out, at, {
          freq: f(38), to: f(26), type: 'sine', dur: 0.5, attack: 0.004, decay: 0.48, release: 0.16, gain: 0.2,
        });
        this.tone(out, at, {
          freq: f(46), to: f(28), type: 'sawtooth', dur: 0.34, attack: 0.006, decay: 0.32, gain: 0.09,
          filter: { type: 'lowpass', freq: 700, to: 180, q: 1.4 },
        });
        this.noise(out, at, {
          dur: 0.46, gain: 0.1, filter: 'lowpass', freq: 1800, to: 90, q: 1,
          attack: 0.004, release: 0.2,
        });
        this.noise(out, at, {
          dur: 0.4, gain: 0.06, filter: 'bandpass', freq: 700, to: 180, q: 1.2, at: 0.03, release: 0.18,
        });
        return 0.66;
      }
      case 'bubblePop': {
        // 泡泡破裂：短促明亮的「啵」声，高频快速下滑。
        this.tone(out, at, {
          freq: 2400 * pitch, to: 600 * pitch, type: 'sine',
          dur: 0.07, attack: 0.001, decay: 0.065, gain: 0.15,
        });
        this.tone(out, at + 0.015, {
          freq: 900 * pitch, to: 320 * pitch, type: 'triangle',
          dur: 0.09, attack: 0.002, decay: 0.085, gain: 0.08,
        });
        this.noise(out, at, { dur: 0.03, gain: 0.05, filter: 'bandpass', freq: 3200, to: 1600, q: 2 });
        return 0.19;
      }
      case 'mineBlast': {
        // 地雷爆炸：短促的中低频闷响 + 一下金属感的噪声。
        this.tone(out, at, {
          freq: 140 * pitch, to: 60 * pitch, type: 'sine',
          dur: 0.16, attack: 0.002, decay: 0.15, gain: 0.18,
        });
        this.tone(out, at, {
          freq: 220 * pitch, to: 90 * pitch, type: 'square',
          dur: 0.07, attack: 0.002, decay: 0.065, gain: 0.07,
          filter: { type: 'lowpass', freq: 900, to: 420, q: 1.2 },
        });
        this.noise(out, at, { dur: 0.12, gain: 0.09, filter: 'bandpass', freq: 2600, to: 1400, q: 3 });
        this.noise(out, at, {
          dur: 0.2, gain: 0.06, filter: 'lowpass', freq: 600, to: 200, at: 0.02, release: 0.1,
        });
        return 0.36;
      }
      case 'typhoonShift': {
        // 台风变身：上行的风声扫频 + 一阵带通噪声。
        this.noise(out, at, {
          dur: 0.36, gain: 0.1, filter: 'bandpass', freq: 400, to: 3400, q: 1.3,
          attack: 0.04, release: 0.12,
        });
        this.tone(out, at, {
          freq: f(45), to: f(72), type: 'sawtooth', dur: 0.34, attack: 0.03, decay: 0.2,
          sustain: 0.6, release: 0.14, gain: 0.1,
          filter: { type: 'lowpass', freq: 700, to: 2800, q: 1.4 },
        });
        this.noise(out, at, {
          dur: 0.2, gain: 0.05, filter: 'bandpass', freq: 5000, to: 1200, q: 2.2, at: 0.14, release: 0.14,
        });
        return 0.48;
      }
      case 'click': {
        // UI 轻点：短促三角波下滑。
        this.tone(out, at, {
          freq: 1500 * pitch, to: 880 * pitch, type: 'triangle',
          dur: 0.045, attack: 0.002, decay: 0.04, gain: 0.16,
        });
        this.noise(out, at, { dur: 0.018, gain: 0.045, filter: 'highpass', freq: 3200 });
        return 0.08;
      }
      case 'error': {
        // 低沉双蜂鸣：两声闷住的锯齿波。
        for (let i = 0; i < 2; i++) {
          this.tone(out, at + i * 0.1, {
            freq: 172 * pitch, to: 150 * pitch, type: 'sawtooth',
            dur: 0.075, attack: 0.003, decay: 0.07, gain: 0.13,
            filter: { type: 'lowpass', freq: 900, to: 700, q: 2 },
          });
        }
        return 0.26;
      }
      case 'summon': {
        // 召唤：上行风声 + 末尾的弹出音。
        this.noise(out, at, {
          dur: 0.22, gain: 0.1, filter: 'bandpass', freq: 500, to: 2600, q: 1.4,
          attack: 0.03, release: 0.12,
        });
        this.tone(out, at, {
          freq: 520 * pitch, to: 940 * pitch, type: 'sine',
          dur: 0.12, attack: 0.004, decay: 0.11, gain: 0.16, at: 0.15,
        });
        this.tone(out, at, {
          freq: 1560 * pitch, type: 'sine', dur: 0.08, attack: 0.002, decay: 0.075, gain: 0.06, at: 0.16,
        });
        return 0.36;
      }
      case 'merge': {
        // 合成：上行两音清脆铃音。
        this.tone(out, at, {
          freq: f(69), type: 'triangle', dur: 0.18, attack: 0.005, decay: 0.17, gain: 0.15,
        });
        this.tone(out, at, {
          freq: f(76), type: 'triangle', dur: 0.28, attack: 0.005, decay: 0.27, gain: 0.14, at: 0.11,
        });
        this.tone(out, at, {
          freq: f(81), type: 'sine', dur: 0.24, attack: 0.01, decay: 0.22, gain: 0.05, at: 0.11,
        });
        return 0.42;
      }
      case 'powerup': {
        // 强化：明亮四音琶音。
        const steps = [72, 76, 79, 84];
        for (let i = 0; i < steps.length; i++) {
          this.tone(out, at, {
            freq: f(steps[i]), type: 'triangle', dur: 0.16, attack: 0.004, decay: 0.15,
            gain: 0.12, at: i * 0.072,
          });
        }
        this.tone(out, at, {
          freq: f(88), type: 'sine', dur: 0.2, attack: 0.006, decay: 0.19, gain: 0.05, at: 0.24,
        });
        return 0.48;
      }
      case 'pip': {
        // 极小的计数提示音。
        this.tone(out, at, {
          freq: 2150 * pitch, to: 1750 * pitch, type: 'sine',
          dur: 0.028, attack: 0.001, decay: 0.026, gain: 0.07,
        });
        return 0.06;
      }
      case 'hit': {
        // 命中：软闷的一记低锤，60–160 ms。
        const j = jitter(0.08);
        this.tone(out, at, {
          freq: 150 * pitch * j, to: 68 * pitch * j, type: 'sine',
          dur: 0.075, attack: 0.002, decay: 0.07, gain: 0.13,
        });
        this.noise(out, at, { dur: 0.045, gain: 0.05, filter: 'lowpass', freq: 700 });
        return 0.14;
      }
      case 'crit': {
        // 暴击：更锐的一记打点 + 高频闪光。
        const j = jitter(0.06);
        this.noise(out, at, { dur: 0.05, gain: 0.09, filter: 'bandpass', freq: 2600, q: 2 });
        this.tone(out, at, {
          freq: 1500 * pitch * j, to: 640 * pitch * j, type: 'triangle',
          dur: 0.05, attack: 0.001, decay: 0.048, gain: 0.09,
        });
        this.tone(out, at, {
          freq: 2700 * pitch, to: 3500 * pitch, type: 'sine',
          dur: 0.12, attack: 0.004, decay: 0.115, gain: 0.06, at: 0.02,
        });
        this.tone(out, at, {
          freq: 3900 * pitch, type: 'sine', dur: 0.1, attack: 0.004, decay: 0.095, gain: 0.04, at: 0.05,
        });
        return 0.2;
      }
      case 'zap': {
        // 电击：短促带颤的锯齿电流。
        const j = jitter(0.12);
        this.tone(out, at, {
          freq: 900 * pitch * j, to: 700 * pitch * j, type: 'sawtooth',
          dur: 0.06, attack: 0.001, decay: 0.058, gain: 0.08,
          filter: { type: 'bandpass', freq: 1800, to: 2400, q: 3 },
          vibrato: { rate: 62, depth: 130 },
        });
        this.noise(out, at, { dur: 0.04, gain: 0.045, filter: 'bandpass', freq: 3200, q: 6 });
        return 0.12;
      }
      case 'freeze': {
        // 冰霜：玻璃质感的叮当。
        const notes = [2637, 3136, 3951, 4700];
        for (let i = 0; i < notes.length; i++) {
          const j = jitter(0.06);
          this.tone(out, at, {
            freq: notes[i] * pitch * j, type: 'sine',
            dur: 0.065, attack: 0.002, decay: 0.061, gain: 0.05 - i * 0.006, at: i * 0.01,
          });
        }
        this.noise(out, at, { dur: 0.05, gain: 0.025, filter: 'bandpass', freq: 6200, q: 3, at: 0.01 });
        return 0.16;
      }
      case 'poison': {
        // 剧毒：带气泡感的低咕噜。
        const j = jitter(0.1);
        this.tone(out, at, {
          freq: 330 * pitch * j, to: 190 * pitch * j, type: 'sine',
          dur: 0.085, attack: 0.004, decay: 0.08, gain: 0.09,
          vibrato: { rate: 17, depth: 22 },
        });
        this.tone(out, at, {
          freq: 250 * pitch * j, to: 150 * pitch * j, type: 'sine',
          dur: 0.05, attack: 0.003, decay: 0.046, gain: 0.05, at: 0.06,
        });
        return 0.15;
      }
      case 'boom': {
        // 爆炸：低频冲击 + 噪声尾。
        this.tone(out, at, {
          freq: 95 * pitch, to: 38 * pitch, type: 'sine',
          dur: 0.34, attack: 0.002, decay: 0.32, gain: 0.28,
        });
        this.noise(out, at, {
          dur: 0.5, gain: 0.2, filter: 'lowpass', freq: 1600, to: 120, q: 1,
          attack: 0.005, release: 0.3,
        });
        this.noise(out, at, {
          dur: 0.75, gain: 0.09, filter: 'lowpass', freq: 380, to: 90, attack: 0.02, release: 0.4,
        });
        return 1.0;
      }
      case 'sp': {
        // 获得 SP：金属小叮当。
        const j = jitter(0.07);
        this.tone(out, at, {
          freq: 1568 * pitch * j, type: 'sine', dur: 0.085, attack: 0.002, decay: 0.08, gain: 0.09,
        });
        this.tone(out, at, {
          freq: 2349 * pitch * j, type: 'sine', dur: 0.065, attack: 0.002, decay: 0.06, gain: 0.04, at: 0.012,
        });
        return 0.14;
      }
      case 'waveStart': {
        // 波次开始：号角式渐强。
        this.tone(out, at, {
          freq: 160 * pitch, to: 245 * pitch, type: 'sawtooth',
          dur: 0.7, attack: 0.26, decay: 0.2, sustain: 0.75, release: 0.3, gain: 0.1,
          filter: { type: 'lowpass', freq: 900, to: 1700, q: 2 },
        });
        this.tone(out, at, {
          freq: 245 * pitch, to: 360 * pitch, type: 'sawtooth', detune: 6,
          dur: 0.66, attack: 0.3, decay: 0.18, sustain: 0.7, release: 0.3, gain: 0.055,
          filter: { type: 'lowpass', freq: 1100, to: 2000, q: 2 },
        });
        return 1.05;
      }
      case 'bossSpawn': {
        // Boss 入场：低频咆哮。
        this.tone(out, at, {
          freq: 58 * pitch, type: 'sawtooth',
          dur: 1.25, attack: 0.32, decay: 0.4, sustain: 0.8, release: 0.5, gain: 0.17,
          filter: { type: 'lowpass', freq: 420, q: 3 },
          vibrato: { rate: 7, depth: 8 },
        });
        this.tone(out, at, {
          freq: 58 * pitch, detune: -18, type: 'sawtooth',
          dur: 1.2, attack: 0.35, decay: 0.4, sustain: 0.75, release: 0.5, gain: 0.09,
          filter: { type: 'lowpass', freq: 340, q: 3 },
        });
        this.noise(out, at, { dur: 1.4, gain: 0.09, filter: 'lowpass', freq: 220, to: 90, attack: 0.4, release: 0.6 });
        return 1.8;
      }
      case 'bossSkill': {
        // Boss 技能：黑暗的刺击。
        this.tone(out, at, {
          freq: 230 * pitch, to: 55 * pitch, type: 'sawtooth',
          dur: 0.2, attack: 0.002, decay: 0.19, gain: 0.16,
          filter: { type: 'lowpass', freq: 1300, to: 400, q: 3 },
        });
        this.noise(out, at, { dur: 0.14, gain: 0.09, filter: 'bandpass', freq: 700, q: 1.5 });
        return 0.32;
      }
      case 'meteor': {
        // 陨石：下落啸叫后接撞击。
        this.tone(out, at, {
          freq: 2000 * pitch, to: 330 * pitch, type: 'triangle',
          dur: 0.4, attack: 0.012, decay: 0.38, gain: 0.1,
        });
        this.noise(out, at, {
          dur: 0.36, gain: 0.17, filter: 'lowpass', freq: 1200, to: 200, q: 1,
          attack: 0.003, release: 0.22, at: 0.44,
        });
        this.tone(out, at, {
          freq: 82 * pitch, to: 40 * pitch, type: 'sine',
          dur: 0.26, attack: 0.002, decay: 0.25, gain: 0.2, at: 0.44,
        });
        return 0.86;
      }
      case 'leak': {
        // 漏怪：逐渐下滑的警报蜂鸣。
        const freqs = [1180, 980, 800];
        for (let i = 0; i < freqs.length; i++) {
          this.tone(out, at, {
            freq: freqs[i] * pitch, type: 'square',
            dur: 0.055, attack: 0.002, decay: 0.05, gain: 0.075, at: i * 0.085,
            filter: { type: 'lowpass', freq: 2600, q: 1 },
          });
        }
        return 0.32;
      }
      case 'heartLost': {
        // 掉心：玻璃碎裂 + 低沉心搏。
        this.noise(out, at, { dur: 0.08, gain: 0.15, filter: 'bandpass', freq: 5200, q: 1.2 });
        this.noise(out, at, { dur: 0.16, gain: 0.08, filter: 'bandpass', freq: 3400, q: 3, at: 0.03 });
        this.tone(out, at, {
          freq: 132 * pitch, to: 56 * pitch, type: 'sine',
          dur: 0.3, attack: 0.003, decay: 0.29, gain: 0.2, at: 0.02,
        });
        return 0.5;
      }
      case 'victory': {
        // 胜利：约 2 秒的上行号角。
        const steps = [72, 76, 79, 84];
        for (let i = 0; i < steps.length; i++) {
          this.tone(out, at, {
            freq: f(steps[i]), type: 'sawtooth',
            dur: 0.2, attack: 0.018, decay: 0.18, sustain: 0.55, release: 0.14, gain: 0.1, at: i * 0.16,
            filter: { type: 'lowpass', freq: 2400, q: 1.4 },
          });
        }
        for (const m of [60, 64, 67, 72]) {
          this.tone(out, at, {
            freq: f(m), type: 'sawtooth',
            dur: 0.95, attack: 0.03, decay: 0.3, sustain: 0.6, release: 0.5, gain: 0.055, at: 0.72,
            filter: { type: 'lowpass', freq: 2000, q: 1.2 },
          });
        }
        this.noise(out, at, { dur: 0.35, gain: 0.03, filter: 'highpass', freq: 6000, at: 0.7 });
        return 1.9;
      }
      case 'defeat': {
        // 失败：约 2 秒的下行乐句。
        const steps = [69, 65, 62, 57];
        for (let i = 0; i < steps.length; i++) {
          this.tone(out, at, {
            freq: f(steps[i]), type: 'sawtooth', detune: -6,
            dur: 0.28, attack: 0.02, decay: 0.26, sustain: 0.5, release: 0.2, gain: 0.1, at: i * 0.33,
            filter: { type: 'lowpass', freq: 1100, to: 700, q: 1.4 },
          });
        }
        this.tone(out, at, {
          freq: 55 * pitch, type: 'sine', dur: 1.6, attack: 0.08, decay: 0.5, sustain: 0.6, release: 0.6, gain: 0.1,
        });
        return 2.0;
      }
      case 'coin': {
        // 金币：两声快速的金属叮当。
        this.tone(out, at, {
          freq: 2093 * pitch, type: 'sine', dur: 0.085, attack: 0.002, decay: 0.08, gain: 0.085,
        });
        this.tone(out, at, {
          freq: 3136 * pitch, type: 'sine', dur: 0.14, attack: 0.002, decay: 0.135, gain: 0.065, at: 0.065,
        });
        return 0.24;
      }
      case 'unlock': {
        // 解锁：上行的闪烁光点。
        this.noise(out, at, {
          dur: 0.5, gain: 0.06, filter: 'bandpass', freq: 1200, to: 6000, q: 1.2,
          attack: 0.02, release: 0.2,
        });
        const steps = [84, 88, 91, 96, 100];
        for (let i = 0; i < steps.length; i++) {
          this.tone(out, at, {
            freq: f(steps[i]), type: 'sine', dur: 0.18, attack: 0.003, decay: 0.17,
            gain: 0.05, at: 0.05 + i * 0.06,
          });
        }
        return 0.8;
      }
      case 'upgrade': {
        // 升级：上行三和弦。
        const steps = [72, 76, 79];
        for (let i = 0; i < steps.length; i++) {
          this.tone(out, at, {
            freq: f(steps[i]), type: 'triangle', dur: 0.22, attack: 0.005, decay: 0.21,
            gain: 0.11, at: i * 0.085,
          });
        }
        this.tone(out, at, {
          freq: f(48), type: 'square', dur: 0.26, attack: 0.006, decay: 0.25, gain: 0.045,
          filter: { type: 'lowpass', freq: 700, q: 1 },
        });
        return 0.55;
      }
      case 'silence': {
        // 沉默：被闷住的下行扫频。
        this.tone(out, at, {
          freq: 820 * pitch, to: 140 * pitch, type: 'sine',
          dur: 0.42, attack: 0.006, decay: 0.4, gain: 0.12,
          filter: { type: 'lowpass', freq: 1200, to: 300, q: 1.2 },
        });
        this.noise(out, at, { dur: 0.38, gain: 0.045, filter: 'lowpass', freq: 500, to: 160, at: 0.02 });
        return 0.6;
      }
      case 'shuffle': {
        // 洗牌：连续几声纸片摩擦噪声。
        for (let i = 0; i < 5; i++) {
          this.noise(out, at, {
            dur: 0.05, gain: 0.09, filter: 'bandpass', freq: 2300 * jitter(0.18), q: 0.8,
            at: i * 0.075 + Math.random() * 0.02,
          });
        }
        this.noise(out, at, {
          dur: 0.18, gain: 0.05, filter: 'bandpass', freq: 1800, to: 3400, q: 0.7, at: 0.38,
        });
        return 0.62;
      }
      case 'pin': {
        // 弹珠：清脆的弹跳音，短促上扬。
        const j = jitter(0.1);
        this.tone(out, at, {
          freq: 620 * pitch * j, to: 1240 * pitch * j, type: 'triangle',
          dur: 0.06, attack: 0.002, decay: 0.055, gain: 0.1,
        });
        this.noise(out, at, { dur: 0.02, gain: 0.03, filter: 'highpass', freq: 4200 });
        return 0.1;
      }
      case 'laser': {
        // 激光：下行扫频的锯齿波 + 高频嘶声，铺满 0.7 秒的扫掠。
        this.tone(out, at, {
          freq: 2400 * pitch, to: 420 * pitch, type: 'sawtooth',
          dur: 0.5, attack: 0.004, decay: 0.46, gain: 0.09,
          filter: { type: 'bandpass', freq: 2600, to: 900, q: 2.5 },
        });
        this.tone(out, at, {
          freq: 1200 * pitch, to: 210 * pitch, type: 'square',
          dur: 0.5, attack: 0.004, decay: 0.46, gain: 0.035,
          filter: { type: 'lowpass', freq: 1800, to: 500, q: 1 },
        });
        this.noise(out, at, {
          dur: 0.45, gain: 0.04, filter: 'bandpass', freq: 5200, to: 1800, q: 2, release: 0.2,
        });
        return 0.6;
      }
      case 'amp': {
        // 增幅：上行的水声扫频 + 一声亮音。
        this.noise(out, at, {
          dur: 0.3, gain: 0.07, filter: 'bandpass', freq: 600, to: 3200, q: 1.6,
          attack: 0.04, release: 0.14,
        });
        this.tone(out, at, {
          freq: f(76), to: f(83), type: 'sine',
          dur: 0.16, attack: 0.006, decay: 0.15, gain: 0.09, at: 0.16,
        });
        return 0.4;
      }
      case 'clone': {
        // 克隆：两声重叠的「啪」，像盖章。
        this.tone(out, at, {
          freq: 480 * pitch, to: 300 * pitch, type: 'triangle',
          dur: 0.05, attack: 0.002, decay: 0.045, gain: 0.11,
        });
        this.tone(out, at, {
          freq: 720 * pitch, to: 460 * pitch, type: 'triangle',
          dur: 0.06, attack: 0.002, decay: 0.055, gain: 0.1, at: 0.07,
        });
        this.noise(out, at, { dur: 0.03, gain: 0.04, filter: 'bandpass', freq: 2600, q: 1.5, at: 0.07 });
        return 0.18;
      }
      case 'royal': {
        // 王室：一声清脆的铃音 + 上扬的琶音，像洗牌后亮牌。
        const steps = [72, 79, 76, 84];
        for (let i = 0; i < steps.length; i++) {
          this.tone(out, at, {
            freq: f(steps[i]), type: 'triangle', dur: 0.12, attack: 0.003, decay: 0.11,
            gain: 0.09, at: i * 0.055,
          });
        }
        this.noise(out, at, { dur: 0.12, gain: 0.04, filter: 'bandpass', freq: 3200, q: 1.2 });
        return 0.36;
      }
      case 'combo': {
        // 连击：两声短促的上扬敲击，音高随 pitch 略微升高。
        this.tone(out, at, {
          freq: 520 * pitch, to: 780 * pitch, type: 'square',
          dur: 0.06, attack: 0.002, decay: 0.055, gain: 0.08,
          filter: { type: 'lowpass', freq: 2400, q: 1 },
        });
        this.tone(out, at, {
          freq: 780 * pitch, to: 1040 * pitch, type: 'square',
          dur: 0.07, attack: 0.002, decay: 0.065, gain: 0.08, at: 0.07,
          filter: { type: 'lowpass', freq: 2800, q: 1 },
        });
        return 0.18;
      }
      default:
        return 0;
    }
  }

  // ------------------------------------------------------------ 音乐调度

  private applyMusic(): void {
    const ctx = this.ctx;
    const bus = this.musicBus;
    if (!ctx || !bus || this.paused) return;

    const want = this.desiredTrack;
    const current = this.players.find((p) => p.alive);
    if (!want) {
      if (current) this.fadeOutPlayers();
      return;
    }
    if (current && current.track === want) return;
    this.fadeOutPlayers();
    this.startPlayer(want);
  }

  private fadeOutPlayers(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const player of this.players) {
      if (!player.alive) continue;
      player.gain.gain.cancelScheduledValues(now);
      player.gain.gain.setValueAtTime(player.gain.gain.value, now);
      player.gain.gain.linearRampToValueAtTime(0.0001, now + CROSSFADE);
      const id = window.setTimeout(() => this.teardownPlayer(player), (CROSSFADE + 0.08) * 1000);
      this.timeouts.push(id);
    }
  }

  private startPlayer(track: MusicTrack): void {
    const ctx = this.ctx;
    const bus = this.musicBus;
    if (!ctx || !bus) return;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(1, now + CROSSFADE);
    gain.connect(bus);

    const player: MusicPlayer = {
      track,
      gain,
      timer: null,
      nextTime: now + 0.08,
      step: 0,
      alive: true,
    };
    this.players.push(player);
    this.startScheduler(player);
  }

  private startScheduler(player: MusicPlayer): void {
    const ctx = this.ctx;
    if (!ctx || !player.alive) return;
    if (player.timer !== null) return;
    player.nextTime = ctx.currentTime + 0.08;

    const stepDur = 60 / TRACK_BPM[player.track] / 4;
    const tick = (): void => {
      const live = this.ctx;
      if (!live || !player.alive) return;
      const horizon = live.currentTime + LOOKAHEAD;
      let guard = 0;
      while (player.nextTime < horizon && guard < 64) {
        this.scheduleStep(player.track, player.step, player.nextTime, player.gain);
        player.step++;
        player.nextTime += stepDur;
        guard++;
      }
    };
    player.timer = window.setInterval(tick, TICK_MS);
    tick();
  }

  private stopScheduler(player: MusicPlayer): void {
    if (player.timer !== null) {
      window.clearInterval(player.timer);
      player.timer = null;
    }
  }

  private teardownPlayer(player: MusicPlayer): void {
    this.stopScheduler(player);
    player.alive = false;
    try {
      player.gain.disconnect();
    } catch {
      // 忽略断开异常。
    }
    const index = this.players.indexOf(player);
    if (index >= 0) this.players.splice(index, 1);
  }

  private scheduleStep(track: MusicTrack, step: number, time: number, out: GainNode): void {
    switch (track) {
      case 'menu':
        this.scheduleMenu(step, time, out);
        break;
      case 'battle':
        this.scheduleBattle(step, time, out);
        break;
      case 'boss':
        this.scheduleBoss(step, time, out);
        break;
      default:
        break;
    }
  }

  /** 菜单：80 BPM 的安静环境琶音，每两小节一层柔和垫音。 */
  private scheduleMenu(step: number, time: number, out: GainNode): void {
    const s = step % 16;
    const bar = Math.floor(step / 16);

    if (s % 2 === 0) {
      const note = MENU_MELODY[(Math.floor(step / 2) % MENU_MELODY.length)];
      this.tone(out, time, {
        freq: midiToFreq(note), type: 'triangle',
        dur: 0.85, attack: 0.03, decay: 0.4, sustain: 0.22, release: 0.55, gain: 0.055,
      });
      this.tone(out, time, {
        freq: midiToFreq(note) * 2, type: 'sine',
        dur: 0.45, attack: 0.04, decay: 0.4, gain: 0.016,
      });
    }

    if (s === 0 && bar % 2 === 0) {
      for (const note of MENU_PAD) {
        this.tone(out, time, {
          freq: midiToFreq(note), type: 'sine',
          dur: 5.2, attack: 1.1, decay: 1.2, sustain: 0.7, release: 1.2, gain: 0.026,
        });
      }
      const bass = MENU_BASS[(bar / 2) % MENU_BASS.length];
      this.tone(out, time, {
        freq: midiToFreq(bass), type: 'sine',
        dur: 2.2, attack: 0.06, decay: 0.8, sustain: 0.4, release: 0.9, gain: 0.034,
      });
    }
  }

  /** 战斗：120 BPM 的推进脉冲 + 贝斯线 + 军鼓与踩镲。 */
  private scheduleBattle(step: number, time: number, out: GainNode): void {
    const s = step % 16;
    const bar = Math.floor(step / 16) % BATTLE_CHORDS.length;
    const chord = BATTLE_CHORDS[bar];
    const bassPattern = BATTLE_BASS[bar];

    if (s === 0 || s === 8 || s === 11) {
      this.tone(out, time, {
        freq: 130, to: 44, type: 'sine',
        dur: 0.14, attack: 0.002, decay: 0.13, gain: 0.16,
      });
    }
    if (s === 4 || s === 12) {
      this.noise(out, time, { dur: 0.09, gain: 0.055, filter: 'bandpass', freq: 1700, q: 0.7 });
    }
    if (s % 4 === 2) {
      this.noise(out, time, { dur: 0.035, gain: 0.035, filter: 'highpass', freq: 7200 });
    }

    const bass = bassPattern[s];
    if (bass > 0) {
      this.tone(out, time, {
        freq: midiToFreq(bass), type: 'sawtooth',
        dur: 0.17, attack: 0.005, decay: 0.15, sustain: 0.22, release: 0.08, gain: 0.085,
        filter: { type: 'lowpass', freq: 760, to: 300, q: 4 },
      });
    }

    if (s % 2 === 0) {
      const note = chord.tones[(s / 2) % chord.tones.length];
      this.tone(out, time, {
        freq: midiToFreq(note), type: 'triangle',
        dur: 0.14, attack: 0.004, decay: 0.13, gain: 0.028,
      });
    }
  }

  /** Boss：140 BPM 的紧张小调，更快的脉冲与不协和高音。 */
  private scheduleBoss(step: number, time: number, out: GainNode): void {
    const s = step % 16;
    const bar = Math.floor(step / 16) % BOSS_CHORDS.length;
    const chord = BOSS_CHORDS[bar];

    if (s % 4 === 0) {
      this.tone(out, time, {
        freq: midiToFreq(chord.root), type: 'sawtooth',
        dur: 0.16, attack: 0.004, decay: 0.14, sustain: 0.3, release: 0.1, gain: 0.1,
        filter: { type: 'lowpass', freq: 520, to: 220, q: 4 },
      });
    }
    if (s % 2 === 0) {
      const note = chord.tones[(s / 2) % chord.tones.length];
      this.tone(out, time, {
        freq: midiToFreq(note), type: 'sawtooth',
        dur: 0.11, attack: 0.004, decay: 0.1, gain: 0.024,
        filter: { type: 'lowpass', freq: 2200, to: 1400, q: 2 },
      });
      this.tone(out, time, {
        freq: midiToFreq(note), type: 'sawtooth', detune: 12,
        dur: 0.1, attack: 0.005, decay: 0.09, gain: 0.014,
        filter: { type: 'lowpass', freq: 2000, q: 2 },
      });
    }
    if (s === 0 && bar === 0) {
      this.tone(out, time, {
        freq: midiToFreq(chord.root + 12), type: 'sawtooth',
        dur: 0.1, attack: 0.002, decay: 0.09, gain: 0.05,
        filter: { type: 'lowpass', freq: 1400, to: 500, q: 3 },
      });
      this.noise(out, time, { dur: 0.12, gain: 0.03, filter: 'bandpass', freq: 2400, q: 1.2 });
    }
    if (s === 0 && Math.floor(step / 16) % 8 === 7) {
      this.noise(out, time, {
        dur: 1.6, gain: 0.028, filter: 'bandpass', freq: 500, to: 5200, q: 1.6,
        attack: 0.5, release: 0.5,
      });
    }
  }
}

/** 模块级单例，游戏其余部分直接 import 使用。 */
export const audio: GameAudio = new GameAudio();
