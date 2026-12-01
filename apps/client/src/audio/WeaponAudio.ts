import { COMBAT, allowsPostureAction } from '@freefall/shared';
import type { AudioEnvironmentId, ImpactSurface, PlayerState, PlayersSnapshot, WeaponSlot } from '@freefall/shared';
import type { AudioEngine } from './AudioEngine.ts';
import { PRIORITY } from './VoiceBudget.ts';
import { PLANET_WEAPON_MIX, WEAPON_ASSET_IDS, WEAPON_RECORDINGS, WEAPON_SWITCH_ASSET } from './WeaponAudioCatalog.ts';
import type { WeaponSound } from './WeaponAudioCatalog.ts';
import { playerWeapon } from '../game/Loadouts.ts';

export interface Listener { x: number; y?: number; z: number; yaw: number }
export interface SoundSource { x: number; z: number; y?: number }

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

interface Voice {
  at: number;
  /** Close (0) to distant (1). */
  blend: number;
  out: AudioNode;
  sources: Set<AudioScheduledSourceNode>;
}

type HandlingCue = 'remove' | 'insert' | 'finish' | 'switch';
const HANDLING_LATE_TICKS = 3;
const RECORDED_MAX_TRAVEL_SECONDS = .115;
/** Level of the synthesised low end under recorded shots, scaled per weapon by `combat.json › audio.weapons.*.bodyGain`. */
const SHOT_BODY_MIX = .4;
/** Low-shelf boost of the recorded reports in dB. */
const SHOT_SHELF_DB = 3.5;

/** Admit only newly observed authoritative transitions. A baseline, a life change or a stale phase is silent. */
export function weaponHandlingCue(player: PlayerState, previous: PlayerState | undefined, from: number, tick: number):
  { action: HandlingCue; slot: WeaponSlot } | undefined {
  if (!previous?.hp || !player.hp || previous.life !== player.life || tick <= from) return;
  const crossed = (at: number) => from < at && at <= tick && tick - at <= HANDLING_LATE_TICKS;
  const gear = player.equipment;
  const action = gear?.action;
  if (gear && (action === 'primary' || action === 'secondary') && crossed(gear.started)) return { action: 'switch', slot: action };
  const reload = player.reload;
  if (action || (player.posture && !allowsPostureAction(player.posture, 'reload'))) return;
  if (reload) {
    const { phase, slot, removalAt, insertAt } = reload;
    if ((phase === 'MAGAZINE_INSERTION' || phase === 'RELOAD_COMPLETE' || phase === 'SHELL_INSERTION') && crossed(insertAt)) return { action: 'insert', slot };
    if (phase === 'MAGAZINE_REMOVAL' && crossed(removalAt)) return { action: 'remove', slot };
  }
  const before = previous.reload;
  // On the normal wire path READY is encoded as reloadUntil=0 with no reload object.
  if (before?.phase === 'RELOAD_COMPLETE' && gear?.slot === before.slot && player.reloadUntil === 0 &&
      (!reload || (reload.phase === 'READY' && reload.at === before.until)) && crossed(before.until)) {
    return { action: 'finish', slot: before.slot };
  }
}

export class WeaponAudio {
  private readonly engine: AudioEngine;
  private curve?: Float32Array<ArrayBuffer>;
  private readonly transient = new Set<() => void>();
  private ownHandling?: PlayersSnapshot;
  private remoteHandling?: PlayersSnapshot;
  private planetMix?: { reflections: number; distantCutoff: number };
  private random = 0x51ed;
  private readonly counts = { own: 0, remote: 0, remove: 0, insert: 0, finish: 0, switch: 0, casing: 0, dry: 0, unavailable: 0 };

  constructor(engine: AudioEngine) {
    this.engine = engine;
    engine.assets.retain(WEAPON_ASSET_IDS);
  }

  setEnvironment(id: AudioEnvironmentId, planet?: string): void {
    if (this.engine.environment !== id) this.engine.setEnvironment(id);
    this.planetMix = id === 'open-field' && planet ? PLANET_WEAPON_MIX[planet] : undefined;
  }

  warm(): void { this.engine.preload(WEAPON_ASSET_IDS); }

  metrics() { return { ...this.counts }; }

  private rand(): number {
    this.random = (Math.imul(this.random, 1664525) + 1013904223) >>> 0;
    return this.random / 0x100000000;
  }

  /**
   * Creates the spatial output chain of one sound event, or undefined if it is inaudible or over budget.
   * The reservation covers all layers and their travel delay.
   */
  private voice(owner: string, source: SoundSource, listener: Listener, own: boolean, seconds: number,
    gain = 1, priority?: number, recorded = false, perOwner?: number): Voice | undefined {
    const context = this.engine.context;
    const bus = this.engine.bus('weapons');
    if (!context || !bus || context.state !== 'running') return;
    const { audibleDistance, distantBlendStart, distantBlendEnd, speedOfSound } = COMBAT.audio;
    const dx = source.x - listener.x, dz = source.z - listener.z;
    const horizontal = Math.hypot(dx, dz);
    const distance = own ? 0 : priority === undefined && !recorded ? horizontal :
      Math.hypot(horizontal, (source.y ?? listener.y ?? 0) - (listener.y ?? 0));
    if (distance > audibleDistance) return;
    const blend = smooth(distantBlendStart, distantBlendEnd, distance);
    const sources = new Set<AudioScheduledSourceNode>();
    const travel = recorded ? Math.min(RECORDED_MAX_TRAVEL_SECONDS, distance / speedOfSound) : distance / speedOfSound;
    const release = this.engine.reserve(owner, seconds + travel + (recorded ? .025 : .10),
      priority ?? (own ? PRIORITY.threat : PRIORITY.combat - Math.min(14, distance / 6)), () => {
        if (release) this.transient.delete(release);
        for (const source of sources) source.stop();
        out.disconnect(); wet?.disconnect(); dry.disconnect(); filter.disconnect(); pan.disconnect();
      }, perOwner);
    if (!release) return;
    if (recorded || priority !== undefined) this.transient.add(release);
    const at = context.currentTime + .005 + travel;
    const pan = context.createStereoPanner();
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    const right = distance > .5 ? (dx * Math.cos(listener.yaw) + dz * Math.sin(listener.yaw)) / distance : 0;
    const front = distance > .5 ? (dx * Math.sin(listener.yaw) - dz * Math.cos(listener.yaw)) / distance : 1;
    pan.pan.value = Math.max(-.85, Math.min(.85, right * .85));
    // Sources behind the listener lose some brilliance.
    const distantCutoff = recorded ? this.planetMix?.distantCutoff ?? 1900 : 1600;
    filter.frequency.value = (17_000 - (17_000 - distantCutoff) * blend) * (front < 0 ? .7 : 1);
    filter.Q.value = .4;
    const dry = context.createGain();
    dry.gain.value = gain / (1 + distance / 14);
    dry.connect(filter).connect(pan).connect(bus);
    const out = context.createGain();
    out.connect(dry);
    const send = this.engine.send;
    const wet = send ? context.createGain() : undefined;
    if (send && wet) {
      // Distant sources are dominated by reflections.
      const reflections = recorded ? this.planetMix?.reflections ?? .78 : 1;
      wet.gain.value = reflections * gain * (.35 + blend * .9) / (1 + distance / 40);
      out.connect(wet).connect(send);
    }
    return { at, blend, out, sources };
  }

  private noise(voice: Voice, start: number, duration: number, type: BiquadFilterType, frequency: number, q: number,
    level: number, attack = .001, to?: number): AudioBufferSourceNode | undefined {
    const context = this.engine.context!;
    const buffer = this.engine.noiseBuffer;
    if (!buffer || level <= 0) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    // Looping white noise has no audible seam, so a random start offset can never cut a long layer short.
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, start);
    if (to) filter.frequency.exponentialRampToValueAtTime(to, start + duration);
    filter.Q.value = q;
    const gain = context.createGain();
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(level, start + attack);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    source.connect(filter).connect(gain).connect(voice.out);
    source.start(start, this.rand() * buffer.duration);
    source.stop(start + duration + .02);
    voice.sources.add(source);
    source.onended = () => { voice.sources.delete(source); source.disconnect(); filter.disconnect(); gain.disconnect(); };
    return source;
  }

  private tone(voice: Voice, start: number, duration: number, from: number, to: number, level: number,
    type: OscillatorType = 'sine', saturate = false): OscillatorNode | undefined {
    const context = this.engine.context!;
    if (level <= 0) return;
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + duration);
    const gain = context.createGain();
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(level, start + .004);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    const shaper = saturate ? this.shaper() : undefined;
    (shaper ? oscillator.connect(shaper) : oscillator).connect(gain).connect(voice.out);
    oscillator.start(start);
    oscillator.stop(start + duration + .02);
    voice.sources.add(oscillator);
    oscillator.onended = () => { voice.sources.delete(oscillator); oscillator.disconnect(); shaper?.disconnect(); gain.disconnect(); };
    return oscillator;
  }

  /** Soft clipper (one per tone, shared curve) that adds harmonics to the low body for small speakers. */
  private shaper(): WaveShaperNode {
    if (!this.curve) {
      this.curve = new Float32Array(1024);
      for (let i = 0; i < this.curve.length; i++) {
        const x = i / (this.curve.length - 1) * 2 - 1;
        this.curve[i] = Math.tanh(x * 2.4) / Math.tanh(2.4);
      }
    }
    const shaper = this.engine.context!.createWaveShaper();
    shaper.curve = this.curve;
    return shaper;
  }

  private recording(id: string): AudioBuffer | undefined {
    const buffer = this.engine.assets.get(id);
    if (!buffer) this.engine.preload([id]);
    return buffer;
  }

  /** `shelf`: low-shelf boost in dB (below ~170 Hz) that thickens thin close-mic recordings. */
  private sample(voice: Voice, buffer: AudioBuffer, pitch: number, level = 1, offset = 0, shelf = 0): void {
    const context = this.engine.context!;
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.playbackRate.value = pitch;
    const gain = level === 1 ? undefined : context.createGain();
    const eq = shelf > 0 ? context.createBiquadFilter() : undefined;
    if (eq) {
      eq.type = 'lowshelf';
      eq.frequency.value = 170;
      eq.gain.value = shelf;
    }
    let head: AudioNode = node;
    if (eq) head = head.connect(eq);
    if (gain) {
      gain.gain.value = level;
      head = head.connect(gain);
    }
    head.connect(voice.out);
    voice.sources.add(node);
    node.onended = () => { voice.sources.delete(node); node.disconnect(); eq?.disconnect(); gain?.disconnect(); };
    node.start(voice.at + offset);
  }

  /**
   * Synthesised low end under a recorded report: the short close-mic samples carry the crack and the action but little
   * chest pressure. A saturated, falling sine gives the punch (its harmonics stay audible on small speakers), a clean
   * sine the sub and low-passed noise the muzzle blast. Heavier weapons (`bodyGain`) get a longer, lower body. With
   * distance the punch fades and only a soft boom remains. Every layer ends inside the reserved voice length.
   */
  private body(voice: Voice, sound: WeaponSound, span: number, closeness: number): void {
    const { bodyHz, bodyGain } = COMBAT.audio.weapons[sound];
    const weight = SHOT_BODY_MIX * bodyGain;
    const heavy = Math.max(0, Math.min(1, (bodyGain - .5) / .7));
    const room = Math.max(.04, span - .015);
    const hz = bodyHz * (.97 + this.rand() * .06);
    const { at } = voice;
    const far = 1 - closeness;
    this.tone(voice, at, Math.min(room, .075 + .06 * heavy), hz * 2.5, hz * .9, .5 * weight * closeness, 'sine', true);
    this.tone(voice, at + .003, Math.min(room, .15 + .14 * heavy), hz * 1.15, hz * .5, .42 * weight * (.4 + .6 * closeness));
    this.noise(voice, at, Math.min(room, .07 + .07 * heavy), 'lowpass', 1100, .7, .3 * weight * closeness, .0015, 170);
    if (far > .05) this.noise(voice, at + .012, Math.min(room, .22), 'lowpass', 300, .5, .24 * weight * far, .012, 90);
  }

  shot(sound: WeaponSound, shooter: string, source: SoundSource, listener: Listener, own: boolean, hardFloor = false): boolean {
    if (!this.engine.running) return false;
    const { audibleDistance, distantBlendStart, distantBlendEnd } = COMBAT.audio;
    const distance = own ? 0 : Math.hypot(source.x - listener.x, source.z - listener.z, (source.y ?? listener.y ?? 0) - (listener.y ?? 0));
    if (distance > audibleDistance) return false;
    const mix = smooth(distantBlendStart, distantBlendEnd, distance);
    const profile = WEAPON_RECORDINGS[sound];
    const variation = this.rand() < .5 ? 0 : 1;
    const near = mix < 1 ? this.recording(profile.near[variation]) ?? this.recording(profile.near[1 - variation]) : undefined;
    const distant = mix > 0 ? this.recording(profile.distant) : undefined;
    if (!near && !distant) { this.counts.unavailable++; return false; }
    const pitch = (profile.pitch ?? 1) * (.98 + this.rand() * .04);
    const casing = hardFloor && own && profile.casing && this.rand() < .28 ? this.recording(profile.casing) : undefined;
    const casingOffset = .15;
    const length = Math.max((near?.duration ?? 0) / pitch, (distant?.duration ?? 0) / pitch,
      casing ? casingOffset + casing.duration : 0);
    const priority = own ? PRIORITY.threat - 1 : PRIORITY.combat - Math.min(14, distance / 6);
    const voice = this.voice(shooter, source, listener, own, length, profile.level * (.96 + this.rand() * .08), priority, true, profile.voices);
    if (!voice) return false;
    if (near) this.sample(voice, near, pitch, distant ? 1 - mix : 1, 0, SHOT_SHELF_DB);
    if (distant) this.sample(voice, distant, pitch, near ? mix : 1, 0, SHOT_SHELF_DB * .6);
    this.body(voice, sound, length, 1 - mix);
    if (casing) {
      this.sample(voice, casing, 1, .24, casingOffset);
      this.counts.casing++;
    }
    this.counts[own ? 'own' : 'remote']++;
    if (profile.pump) this.mechanics(`${shooter}-pump`, source, listener, own, [[.3, 640, 2.4, .5], [.36, 2300, 6, .26], [.44, 1350, 3.5, .46]]);
    return true;
  }

  /**
   * Own empty trigger: hammer/striker click synthesised from noise and a short metallic ring, so no recording is
   * needed. Kestrel sounds lower and heavier than the P-01 striker.
   */
  dryFire(slot: WeaponSlot, owner: string, listener: Listener): boolean {
    if (!this.engine.running) return false;
    const voice = this.voice(`${owner}-dry`, listener, listener, true, .09, slot === 'primary' ? .62 : .54, PRIORITY.combat);
    if (!voice) return false;
    const primary = slot === 'primary';
    const { at } = voice;
    this.noise(voice, at, .018, 'bandpass', primary ? 2900 : 4100, 5, .55, .0008);
    this.noise(voice, at + .006, .03, 'bandpass', primary ? 1250 : 1700, 2.5, .22, .001);
    this.tone(voice, at + .002, .045, primary ? 2350 : 3100, primary ? 2200 : 2950, .045, 'triangle');
    this.counts.dry++;
    return true;
  }

  /**
   * Fragmentation blast, synthesised in layers: the supersonic crack, a saturated pressure punch with sub tail, the
   * thick mid body, a long rumble and its terrain echoes. Close by, soil and stones rain down afterwards (depending on
   * the surface) and a very close blast leaves a faint ringing in the ears. Distance removes the crack and the debris
   * first and lets the echoes dominate.
   */
  explosion(source: SoundSource, listener: Listener, distance: number, surface?: ImpactSurface): void {
    const profile = COMBAT.audio.explosion;
    const priority = distance < 12 ? PRIORITY.combat + 17 : PRIORITY.combat - Math.min(14, distance / 5);
    const voice = this.voice('blast', source, listener, false, 3.1, profile.gain * .74, priority);
    if (!voice) return;
    const { at, blend } = voice;
    const near = 1 - blend;
    const pitch = .93 + this.rand() * .14;
    this.noise(voice, at, .028 + .03 * blend, 'highpass', 2200 - 1500 * blend, .6, .12 + .62 * near, .0005);
    this.noise(voice, at, .2 + blend * .22, 'lowpass', 6800 - 5200 * blend, .7, .86, .0015, 210);
    this.tone(voice, at, .5, profile.bodyHz * 2.2 * pitch, profile.bodyHz * .6, .9, 'sine', true);
    this.tone(voice, at + .006, .95, profile.bodyHz * 1.15 * pitch, profile.bodyHz * .42, .5);
    this.noise(voice, at + .01, .55, 'bandpass', 430 * pitch, .8, .46, .004, 130);
    this.noise(voice, at + .045, 1.5 + .9 * blend, 'lowpass', 760 - 330 * blend, .55, profile.tailGain * .5, .07, 85);
    this.noise(voice, at + .3 + .12 * blend, .95 + .45 * blend, 'lowpass', 560, .5, profile.tailGain * (.15 + .22 * blend), .09, 140);
    this.noise(voice, at + .74 + .22 * blend, 1.05, 'lowpass', 400, .5, profile.tailGain * (.07 + .15 * blend), .13, 110);
    if (distance < 30) {
      const soft = surface === 'snow' || surface === 'sand';
      const hard = surface === 'rock' || surface === 'frozen-rock' || surface === 'concrete' || surface === 'ice' || surface === 'metal';
      const level = (1 - distance / 30) * (soft ? .14 : .22);
      for (let i = 0; i < 11; i++) {
        const when = at + .32 + i * .085 + this.rand() * .16;
        const frequency = soft ? 520 + this.rand() * 420 : hard ? 2300 + this.rand() * 2600 : 1100 + this.rand() * 1500;
        this.noise(voice, when, .025 + this.rand() * .045, 'bandpass', frequency, soft ? 1.1 : 2.4, level * (1 - i / 16), .002);
      }
      if (surface === 'metal') {
        for (let i = 0; i < 3; i++) {
          const ring = 2500 + this.rand() * 1800;
          this.tone(voice, at + .35 + this.rand() * .7, .24, ring, ring * .985, level * .3, 'triangle');
        }
      }
    }
    if (distance < 7) {
      const ears = this.voice('blast-ears', listener, listener, true, 2.4, 1, PRIORITY.world);
      if (ears) this.tone(ears, ears.at + .05, 2.2, 3850 + this.rand() * 250, 3700, .03 * (1 - distance / 7));
    }
  }

  /** A flying canister striking the ground or a wall: a dull thud on soft ground, a click and ring on hard surfaces. */
  grenadeImpact(source: SoundSource, listener: Listener, strength: number, surface: ImpactSurface): void {
    if (strength < .8 || Math.hypot(source.x - listener.x, source.z - listener.z) > 32) return;
    const voice = this.voice('grenade-contact', source, listener, false, .32, Math.min(1, strength / 9) * .6, PRIORITY.world + 2);
    if (!voice) return;
    const { at } = voice;
    const pitch = .94 + this.rand() * .12;
    switch (surface) {
      case 'snow': case 'sand':
        this.noise(voice, at, .07, 'lowpass', 360 * pitch, .7, .5, .003);
        break;
      case 'metal':
        this.noise(voice, at, .02, 'bandpass', 3600 * pitch, 4, .42, .0008);
        this.tone(voice, at, .24, 2650 * pitch, 2560 * pitch, .13, 'triangle');
        this.tone(voice, at + .002, .14, 4150 * pitch, 4080 * pitch, .06, 'triangle');
        break;
      case 'rock': case 'frozen-rock': case 'concrete': case 'ice':
        this.noise(voice, at, .022, 'bandpass', 2500 * pitch, 3, .5, .0008);
        this.noise(voice, at, .05, 'lowpass', 520 * pitch, .7, .3, .002);
        this.tone(voice, at, .09, 1950 * pitch, 1780 * pitch, .1, 'triangle');
        break;
      case 'wood':
        this.noise(voice, at, .06, 'bandpass', 900 * pitch, 2.5, .55, .001);
        this.tone(voice, at, .07, 430 * pitch, 380 * pitch, .16);
        break;
      default:
        this.noise(voice, at, .08, 'lowpass', 680 * pitch, .7, .55, .002);
        this.noise(voice, at, .03, 'bandpass', 1600 * pitch, 2, .18, .001);
    }
  }

  private mechanics(owner: string, source: SoundSource, listener: Listener, own: boolean, steps: [number, number, number, number][]): void {
    const voice = this.voice(owner, source, listener, own, Math.max(...steps.map(([delay]) => delay)) + .2, own ? .55 : .4);
    if (!voice || (!own && voice.blend > .4)) return;
    for (const [delay, frequency, q, level] of steps) {
      this.noise(voice, voice.at + delay, .035, 'bandpass', frequency, q, level);
    }
  }

  /** Local snapshots are immediate. Remote snapshots follow the existing pose playback clock. */
  handling(packet: PlayersSnapshot, listener: Listener, ownId: string, own: boolean, ready: boolean): void {
    const previous = own ? this.ownHandling : this.remoteHandling;
    if (previous && packet.tick <= previous.tick) return;
    if (own) this.ownHandling = packet;
    else this.remoteHandling = packet;
    if (!previous || !ready || !this.engine.running) return;
    for (const player of packet.players) {
      if ((player.id === ownId) !== own) continue;
      if (!own && Math.hypot(player.x - listener.x, player.z - listener.z) > 32) continue;
      const before = previous.players.find(({ id }) => id === player.id);
      const cue = weaponHandlingCue(player, before, previous.tick, packet.tick);
      if (!cue) continue;
      const id = cue.action === 'switch' ? WEAPON_SWITCH_ASSET : WEAPON_RECORDINGS[playerWeapon(player, cue.slot).sounds.fire][cue.action];
      if (!id) continue;
      const buffer = this.recording(id);
      if (!buffer) { this.counts.unavailable++; continue; }
      const voice = this.voice(`${player.id}-handling`, player, listener, own, buffer.duration, own ? .70 : .56,
        own ? PRIORITY.combat : PRIORITY.world, true);
      if (!voice) continue;
      this.sample(voice, buffer, 1);
      this.counts[cue.action]++;
    }
  }

  clearTransient(): void {
    for (const release of this.transient) release();
    this.ownHandling = this.remoteHandling = undefined;
  }

  grenadeRelease(operator: string, source: SoundSource, listener: Listener, own: boolean): void {
    if (!own && Math.hypot(source.x - listener.x, source.z - listener.z) > 30) return;
    const voice = this.voice(`${operator}-throw`, source, listener, own, .3, own ? .62 : .5, PRIORITY.world + 4);
    if (!voice) return;
    // Arm swish, then the spoon flips off the fuse with a short metallic ping.
    this.noise(voice, voice.at, .12, 'bandpass', 1300, 2.2, .3, .03, 520);
    this.noise(voice, voice.at + .02, .014, 'bandpass', 4200, 5, .16, .0006);
    this.tone(voice, voice.at + .02, .1, 3350, 3150, .05, 'triangle');
  }

  /**
   * OBD-7 „Dart“: Druckluftpistole. Ein trockener Klick, ein abfallendes Zischen und ein dumpfer Schub, danach piept die
   * Leuchtmarke einmal scharf. Kein Knall: Gegner sollen den Markierer nicht als Waffe hören.
   */
  dartShot(owner: string, source: SoundSource, listener: Listener, own: boolean): void {
    if (!own && Math.hypot(source.x - listener.x, source.z - listener.z) > 45) return;
    const voice = this.voice(`${owner}-dart`, source, listener, own, .32, own ? .72 : .55, PRIORITY.combat);
    if (!voice) return;
    const { at } = voice;
    // Dumpfes Druckluft-„Plopp“: tiefer Stoß, gedämpfter Luftausstoß, leises Klacken des Verschlusses.
    this.noise(voice, at, .025, 'lowpass', 1300, .7, .5, .0006, 420);
    this.noise(voice, at + .004, .18, 'bandpass', 650, .9, .3, .003, 240);
    this.tone(voice, at, .11, 185, 62, .42, 'sine', true);
    this.tone(voice, at + .018, .05, 360, 230, .07, 'triangle');
  }

  /**
   * Orbitalschlag: Zu der Explosion der Granaten kommt ein martialischer Einschlag. Ein harter Überschallknall, dann der
   * Aufprall mit gesättigtem Tiefbass und einem stark verlangsamten Geschützdonner, das Echo vom Gelände und ein langes
   * Grollen, das über das ganze Gelände rollt (hörbar bis an die Grenze der Hörweite).
   */
  orbitalImpact(source: SoundSource, listener: Listener, distance: number): void {
    const voice = this.voice('orbital', source, listener, false, 7, 1.25, PRIORITY.combat + 20);
    if (!voice) return;
    const { at, blend } = voice;
    const near = 1 - blend;
    // Überschallknall des Geschosses, unmittelbar vor dem Aufprall.
    this.noise(voice, at, .035, 'highpass', 1400 - 700 * blend, .6, .25 + .45 * near, .0004);
    const hit = at + .05;
    // Aufprall: Druckstoß, Tiefbass, Krachen.
    this.tone(voice, hit, .4, 170, 42, 1, 'sine', true);
    this.tone(voice, hit, 2, 58, 18, 1, 'sine', true);
    this.tone(voice, hit + .01, 1.3, 96, 30, .7, 'triangle', true);
    this.noise(voice, hit, .7, 'lowpass', 2600 - 1500 * blend, .8, .8 + .2 * near, .001, 110);
    this.noise(voice, hit + .02, .5, 'bandpass', 320, .9, .6, .004, 90);
    // Geschützdonner aus der Aufnahme, stark verlangsamt: echte Textur statt reinem Rauschen.
    const report = this.recording(WEAPON_RECORDINGS.rifle.near[0]);
    if (report) this.sample(voice, report, .3, .95, .05);
    const distant = this.recording(WEAPON_RECORDINGS.rifle.distant);
    if (distant) this.sample(voice, distant, .24, .8, .42 + .2 * blend);
    // Echo vom Gelände: ein zweiter, dumpferer Schlag.
    this.tone(voice, hit + .45 + .2 * blend, 1, 64, 22, .5, 'sine', true);
    this.noise(voice, hit + .45 + .2 * blend, 1, 'lowpass', 520, .6, .35, .02, 80);
    // Grollen.
    this.noise(voice, hit + .08, 5, 'lowpass', 300, .5, .6 + .25 * blend, .2, 45);
    this.noise(voice, hit + 1 + .3 * blend, 3, 'lowpass', 220, .5, .3 + .12 * blend, .3, 60);
    if (distance < 60) {
      // Nah: Erde und Steine regnen lange nach.
      for (let i = 0; i < 18; i++) {
        this.noise(voice, hit + .5 + i * .13 + this.rand() * .2, .03 + this.rand() * .06, 'bandpass', 600 + this.rand() * 1400, 1.6,
          .22 * (1 - distance / 60) * (1 - i / 22), .002);
      }
    }
  }

  meleeSwing(operator: string, source: SoundSource, listener: Listener, own: boolean): void {
    if (!own && Math.hypot(source.x - listener.x, source.z - listener.z) > 30) return;
    const voice = this.voice(`${operator}-melee`, source, listener, own, .18, own ? .76 : .53, PRIORITY.combat);
    if (voice) this.noise(voice, voice.at, .115, 'bandpass', 540, 1.1, .39, .018, 1950);
  }

  resupply(operator: string, source: SoundSource, listener: Listener, own: boolean): void {
    this.mechanics(`${operator}-supply`, source, listener, own, [[0, 420, 2, .5], [.08, 1200, 4, .35], [.3, 2100, 8, .3], [.42, 1800, 8, .25]]);
  }
}
