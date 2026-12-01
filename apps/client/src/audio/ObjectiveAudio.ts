import { NET, REINFORCEMENT, SUPPORT, groundHeight, relayCompound } from '@freefall/shared';
import type { MissionSnapshot, NestSnapshot, ObjectiveDefinition, PositionXZ, WorldDefinition } from '@freefall/shared';
import type { AudioEngine, AudioPosition, SampleVoice } from './AudioEngine.ts';
import { PRIORITY } from './VoiceBudget.ts';
import { signalAt } from '../ui/objectiveStages.ts';

/**
 * Klänge der Missionsziele (Missionskonzept 9, Klang): Generatorbrummen einer Relaisstation mit Strom, Uplink-Ton, der mit
 * dem Fortschritt steigt, Vorwarnung und Pfeifen des Sperrfeuers, Anflug der Nachschubkapsel und das Atmen eines Nests,
 * bevor sich ein Brutschlund öffnet. Alle Klänge entstehen prozedural (keine Fremddateien); sie laufen über dieselben
 * Busse, Stimmenbudgets und die Raumposition wie die Samples.
 */
type Staged = Extract<ObjectiveDefinition, { kind: 'staged' }>;
type Sound = 'hum' | 'uplink' | 'klaxon' | 'whistle' | 'whoosh' | 'breath' | 'ping' | 'descent' | 'slam' | 'clank' | 'freefall';

const SECONDS: Record<Sound, number> = { hum: 2, uplink: 1, klaxon: 1.6, whistle: 1.15, whoosh: 2.4, breath: 1, ping: .14, descent: 2.8,
  slam: 1.8, clank: 1.3, freefall: 6 };
/** Hörweiten (Meter): Referenz und Grenze. */
const HUM_RANGE = [3, 30] as const;
const UPLINK_RANGE = [5, 60] as const;
const WHISTLE_RANGE = [12, 130] as const;
const WHOOSH_RANGE = [10, 150] as const;
/** Orbitalschlag: Brausen des anfliegenden Geschosses (tief, weiter hörbar als das Sperrfeuer) und Abschuss im Orbit. */
const ORBITAL_RANGE = [25, 320] as const;
const ORBITAL_LAUNCH_PITCH = .3;
const BREATH_RANGE = [3, 26] as const;
/** MULE: Aufschlag des Containers und Aufklappen der Wände; Verstärkung: Zünden der Bremsjetpacks. */
const SLAM_RANGE = [12, 200] as const;
const CLANK_RANGE = [4, 70] as const;
const BURN_RANGE = [8, 140] as const;
/** Ab dieser Höhe über dem Boden hört der eigene Operator den Fahrtwind (er fällt selbst). */
const FREEFALL_HEIGHT = 25;
/** Uplink-Ton: Tonhöhe am Anfang und am Ende des Uplinks. */
const UPLINK_PITCH = [.82, 1.55] as const;
/** Peilton des Signalpeilers: Abstand der Töne (s) bei schwachem und bei vollem Signal. */
export const PING_INTERVAL = [1.6, .22] as const;

/** Abstand der Peiltöne (s) für eine Signalstärke (0–1). */
export const pingInterval = (strength: number): number => PING_INTERVAL[0] + (PING_INTERVAL[1] - PING_INTERVAL[0]) * Math.min(1, Math.max(0, strength));

/** Deterministisches Rauschen für die Klangsynthese. */
function noise(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
}

/** Synthese der Klänge als Mono-Samples (Wertebereich ±0,85). Exportiert für die Tests. */
export function synthesize(sound: Sound, rate: number): Float32Array<ArrayBuffer> {
  const length = Math.round(SECONDS[sound] * rate);
  const out = new Float32Array(length);
  const random = noise(0x5eed + sound.length * 97);
  const tau = Math.PI * 2;
  // Zustandsvariablen-Filter (Bandpass) für Rauschklänge.
  let low = 0, band = 0;
  const bandpass = (input: number, frequency: number, q: number) => {
    const f = 2 * Math.sin(Math.PI * Math.min(frequency, rate / 6) / rate);
    low += f * band;
    const high = input - low - q * band;
    band += f * high;
    return band;
  };
  let phase = 0;
  // Einpoliger Tiefpass (~150 Hz) für das Grollen.
  let rumble = 0, dark = 0;
  const rumbleRate = 1 - Math.exp(-tau * 150 / rate), darkRate = 1 - Math.exp(-tau * 700 / rate);
  for (let i = 0; i < length; i++) {
    const t = i / rate, u = t / SECONDS[sound];
    let value = 0;
    switch (sound) {
      case 'hum': {
        // Netzbrummen mit Obertönen und leichtem Schwanken (2 Hz, ganzzahlig in 2 s: nahtlose Schleife).
        const sway = 1 + .1 * Math.sin(tau * 2 * t);
        value = (Math.sin(tau * 50 * t) * .5 + Math.sin(tau * 100 * t) * .32 + Math.sin(tau * 150 * t) * .14 +
          Math.sin(tau * 300 * t) * .05) * sway + bandpass(random(), 900, 1.2) * .05;
        break;
      }
      case 'uplink': {
        // Datentakt: acht weiche Pulse je Sekunde auf 660 Hz mit Oktave (ganzzahlig in 1 s).
        const pulse = Math.max(0, Math.sin(Math.PI * ((t * 8) % 1) / .55)) * ((t * 8) % 1 < .55 ? 1 : 0);
        value = (Math.sin(tau * 660 * t) * .7 + Math.sin(tau * 1320 * t) * .22) * pulse * .8;
        break;
      }
      case 'klaxon': {
        // Zweiton-Warnung (Sperrfeuer): 520 und 390 Hz im Wechsel, rechteckig gefärbt.
        const tone = Math.floor(t / .4) % 2 ? 390 : 520;
        phase += tau * tone / rate;
        const square = Math.sin(phase) + Math.sin(phase * 3) / 3 + Math.sin(phase * 5) / 5;
        value = square * .55 * Math.min(1, ((t % .4) / .02), (.4 - (t % .4)) / .03);
        break;
      }
      case 'whistle': {
        // Granate im Anflug: fallender Pfeifton mit Vibrato, lauter werdend.
        const frequency = 1900 - 1200 * u * u + 18 * Math.sin(tau * 7 * t);
        phase += tau * frequency / rate;
        value = (Math.sin(phase) * .75 + bandpass(random(), frequency, .3) * .25) * (.15 + .85 * u) * Math.min(1, (1 - u) * 40);
        break;
      }
      case 'whoosh': {
        // Kapsel im Anflug: Rauschen mit fallendem Band, das anschwillt.
        value = bandpass(random(), 3200 - 2700 * u, .5) * (.1 + .9 * u ** 2) * 1.6 * Math.min(1, (1 - u) * 30);
        break;
      }
      case 'descent': {
        // Orbitalgeschoss im Anflug: kein Pfeifen, sondern ein tiefes, anschwellendes Brausen. Ein fallendes Rauschband
        // flattert in der Luft, darunter dröhnt ein gesättigter Grundton (120 → 55 Hz) mit Grollen.
        const frequency = 120 - 65 * u;
        phase += tau * frequency / rate;
        const drone = Math.tanh((Math.sin(phase) + .5 * Math.sin(phase * 2) + .25 * Math.sin(phase * 3)) * 1.8);
        const flutter = 1 + .3 * Math.sin(tau * 9 * t + 2 * Math.sin(tau * 2.3 * t));
        const roar = bandpass(random(), 560 - 360 * u, .8) * flutter;
        rumble += (random() - rumble) * rumbleRate;
        // Zum Schluss abgedunkelt (Tiefpass ~700 Hz): dumpf, nicht hell.
        dark += ((roar * 2.6 + drone * (.25 + .35 * u) + rumble * 3) - dark) * darkRate;
        value = dark * (.04 + .96 * u ** 2.2) * Math.min(1, (1 - u) * 60);
        break;
      }
      case 'slam': {
        // MULE schlägt auf: dumpfer Stoß, darüber unharmonisch nachklingendes Blech und kurzes Krachen.
        const thump = Math.sin(tau * (58 - 20 * Math.min(1, t * 3)) * t) * Math.exp(-t * 3.2) * 1.3;
        const metal = (Math.sin(tau * 173 * t) * .5 + Math.sin(tau * 411 * t) * .35 + Math.sin(tau * 737 * t) * .25 +
          Math.sin(tau * 1129 * t) * .16) * Math.exp(-t * 2.4);
        const crash = bandpass(random(), 900 - 500 * Math.min(1, t * 2), .7) * Math.exp(-t * 6) * 2.2;
        value = Math.tanh((thump + metal * .7 + crash) * 1.4) * Math.min(1, t / .002);
        break;
      }
      case 'clank': {
        // Wände klappen auf: Knarren der Scharniere, dann schwerer Blechschlag auf dem Boden.
        const hit = .78;
        if (t < hit) {
          phase += tau * (70 + 25 * Math.sin(tau * 3 * t)) / rate;
          const saw = ((phase / tau) % 1) * 2 - 1;
          value = saw * .25 * Math.sin(Math.PI * t / hit) + bandpass(random(), 1400, .5) * .08;
        } else {
          const s = t - hit;
          value = (Math.sin(tau * 96 * s) * .8 * Math.exp(-s * 7) + (Math.sin(tau * 263 * s) * .4 + Math.sin(tau * 611 * s) * .25) *
            Math.exp(-s * 5) + bandpass(random(), 700, .8) * Math.exp(-s * 14) * 1.5) * Math.min(1, s / .002);
        }
        break;
      }
      case 'freefall': {
        // Fahrtwind im freien Fall: anschwellendes, flatterndes Rauschen, das beim Zünden des Jetpacks abreißt.
        const flutter = 1 + .25 * Math.sin(tau * 7 * t + Math.sin(tau * 1.3 * t) * 3);
        const swell = Math.min(1, t / 1.2) * (u < .8 ? 1 : Math.max(0, 1 - (u - .8) / .2));
        rumble += (random() - rumble) * rumbleRate;
        value = (bandpass(random(), 520 + 260 * Math.sin(tau * .4 * t), .9) * 1.6 + rumble * 2.5) * flutter * swell;
        break;
      }
      case 'ping': {
        // Peilton: kurzer, heller Ton mit Oktave, schnell abklingend.
        value = (Math.sin(tau * 1250 * t) * .8 + Math.sin(tau * 2500 * t) * .2) * Math.exp(-t * 32) * Math.min(1, t / .003);
        break;
      }
      case 'breath': {
        // Einatmen des Nests: Rauschen um 500 Hz, darunter ein tiefes Grollen.
        const envelope = u < .6 ? Math.sin(u / .6 * Math.PI / 2) : Math.cos((u - .6) / .4 * Math.PI / 2);
        value = (bandpass(random(), 420 + 260 * u, .6) * 1.4 + Math.sin(tau * 70 * t) * .25) * envelope;
        break;
      }
    }
    out[i] = value;
  }
  let peak = 0;
  for (const value of out) peak = Math.max(peak, Math.abs(value));
  if (peak > 0) for (let i = 0; i < length; i++) out[i] *= .85 / peak;
  // Schleifen beginnen und enden ohne Knacken, Einzelklänge blenden kurz ein und aus.
  if (sound !== 'hum' && sound !== 'uplink') {
    const fade = Math.round(rate * .008);
    for (let i = 0; i < fade; i++) { out[i] *= i / fade; out[length - 1 - i] *= i / fade; }
  }
  return out;
}

/** Fortschritt eines laufenden Uplinks (0–1) aus dem Snapshot: Stand beim Fortsetzen und verbleibende Zeit. */
export function uplinkProgress(progress: number, completeAt: number, resumedAt: number, tick: number): number {
  const remaining = Math.max(0, completeAt - tick), span = Math.max(1, completeAt - resumedAt);
  return Math.min(1, progress + (1 - progress) * (1 - remaining / span));
}

/** Liegt bei diesem Ziel Strom an? Ab der Instandsetzung, sobald keine Brennstoffzelle mehr fehlt. */
export function relayPowered(objective: Staged, entry: MissionSnapshot['objectives'][number]): boolean {
  if (entry.state === 'complete') return true;
  if (entry.state !== 'available' || entry.stage === undefined) return false;
  const repair = objective.stages.findIndex(({ id }) => id === 'repair');
  if (repair < 0 || entry.stage < repair) return false;
  if (entry.stage > repair) return true;
  const power = entry.tasks?.find(({ id }) => id === 'power');
  return !power || power.state === 'complete';
}

interface Loop { voice?: SampleVoice; resumedAt: number; completeAt: number }

export class ObjectiveAudio {
  private readonly engine: AudioEngine;
  private readonly buffers = new Map<Sound, AudioBuffer>();
  private readonly hums = new Map<string, SampleVoice>();
  private readonly uplinks = new Map<string, Loop>();
  /** Bereits geplante Einzelklänge (Abruf und Einschlag), damit jeder nur einmal spielt. */
  private readonly played = new Set<string>();
  private readonly vents = new Map<number, { mask: number; at: number }>();
  /** Zeit des letzten Peiltons (Context-Zeit, s). */
  private lastPing = -Infinity;
  private readonly audition: number[] = [];
  /** Laufende Bremsjetpacks der Verstärkung (blenden nach der Landung aus). */
  private readonly burns = new Map<number, SampleVoice>();

  constructor(engine: AudioEngine) { this.engine = engine; }

  private buffer(sound: Sound): AudioBuffer | undefined {
    const context = this.engine.context;
    if (!context) return undefined;
    let buffer = this.buffers.get(sound);
    if (!buffer || buffer.sampleRate !== context.sampleRate) {
      const samples = synthesize(sound, context.sampleRate);
      buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.copyToChannel(samples, 0);
      this.buffers.set(sound, buffer);
    }
    return buffer;
  }

  private play(sound: Sound, options: Parameters<AudioEngine['playBuffer']>[1]): SampleVoice | undefined {
    const buffer = this.buffer(sound);
    return buffer && this.engine.playBuffer(buffer, options, 'objective:' + sound);
  }

  /** `seeker`: der lebende eigene Operator; nur er hört den Peilton des Signalpeilers. */
  update(tick: number, state: MissionSnapshot, objectives: readonly ObjectiveDefinition[], world: WorldDefinition, listener: AudioPosition,
    seeker?: PositionXZ): void {
    if (!this.engine.running || state.result || state.state === 'DEPLOYMENT') {
      this.stopLoops();
      return;
    }
    const at = (point: PositionXZ, height: number): AudioPosition => ({ x: point.x, y: groundHeight(world, point.x, point.z) + height, z: point.z });
    const near = (point: PositionXZ, range: number) => Math.hypot(point.x - listener.x, point.z - listener.z) < range;
    const hums = new Set<string>(), uplinks = new Set<string>();
    for (const objective of objectives) {
      if (objective.kind !== 'staged' || objective.site?.layout !== 'relay') continue;
      const entry = state.objectives.find(({ id }) => id === objective.id);
      if (!entry) continue;
      // Generator: Brummen, solange Strom anliegt.
      if (relayPowered(objective, entry)) {
        const generator = relayCompound(objective, objective.site.turn).parts.find(({ kind }) => kind === 'generator')!;
        if (near(generator, HUM_RANGE[1] + 6)) {
          hums.add(objective.id);
          let voice = this.hums.get(objective.id);
          if (!voice?.active) {
            voice = this.play('hum', { bus: 'environment', level: .42, loop: true, fade: .8, position: at(generator, .9),
              range: HUM_RANGE, priority: PRIORITY.world, owner: 'relay-hum:' + objective.id });
            if (voice) this.hums.set(objective.id, voice);
          }
        }
      }
      // Uplink: Datentakt, der mit dem Fortschritt steigt; er setzt aus, solange der Uplink steht.
      const uplink = entry.tasks?.find(({ id }) => id === 'uplink');
      if (uplink?.state === 'active' && !uplink.paused && uplink.completeAt && near(objective, UPLINK_RANGE[1] + 6)) {
        uplinks.add(objective.id);
        let loop = this.uplinks.get(objective.id);
        if (!loop || loop.completeAt !== uplink.completeAt) {
          loop = { voice: loop?.voice, resumedAt: Math.min(tick, uplink.completeAt - 1), completeAt: uplink.completeAt };
          this.uplinks.set(objective.id, loop);
        }
        const progress = uplinkProgress(uplink.progress, uplink.completeAt, loop.resumedAt, tick);
        const pitch = UPLINK_PITCH[0] + (UPLINK_PITCH[1] - UPLINK_PITCH[0]) * progress;
        if (!loop.voice?.active) {
          loop.voice = this.play('uplink', { bus: 'environment', level: .3, loop: true, fade: .3, pitch, position: at(objective, 3),
            range: UPLINK_RANGE, priority: PRIORITY.alert, owner: 'relay-uplink:' + objective.id });
        } else loop.voice.rate(pitch);
      }
    }
    for (const [id, voice] of this.hums) if (!hums.has(id)) { voice.fadeOut(.6); this.hums.delete(id); }
    for (const [id, loop] of this.uplinks) if (!uplinks.has(id)) { loop.voice?.fadeOut(.25); this.uplinks.delete(id); }
    this.support(tick, state, world, listener);
    this.breathing(tick, state.nests, world, listener);
    this.seek(state, seeker);
  }

  /** Peilton (Datensperre): piept schneller und etwas höher, je näher die verborgene Codekarte liegt. */
  private seek(state: MissionSnapshot, seeker?: PositionXZ): void {
    const strength = seeker ? signalAt(state, seeker) : -1;
    const now = this.engine.context?.currentTime ?? 0;
    if (strength <= 0 || now - this.lastPing < pingInterval(strength)) return;
    this.lastPing = now;
    this.play('ping', { bus: 'ui', level: .26, pitch: .92 + .3 * strength, priority: PRIORITY.alert, owner: 'signal-ping' });
  }

  /**
   * Hörtest (Audio-Einstellungen): spielt alle Zielklänge nacheinander ohne Raumposition ab, damit sich Pegel und Klang
   * prüfen lassen. `step` meldet den laufenden Klang, am Ende `undefined`. Gibt false zurück, wenn kein Audio läuft.
   */
  playAudition(step: (label?: string) => void): boolean {
    this.stopAudition();
    if (!this.engine.running) return false;
    const at = (seconds: number, run: () => void) => this.audition.push(setTimeout(run, seconds * 1000) as unknown as number);
    const loop = (sound: 'hum' | 'uplink', level: number, start: number, seconds: number, pitch?: [number, number]) => at(start, () => {
      const voice = this.play(sound, { bus: 'environment', level, loop: true, fade: .3, pitch: pitch?.[0], priority: PRIORITY.alert, owner: 'audition' });
      if (pitch) for (let i = 1; i <= 20; i++) at(i * seconds / 20, () => voice?.rate(pitch[0] + (pitch[1] - pitch[0]) * i / 20));
      at(seconds, () => voice?.fadeOut(.3));
    });
    const steps: [number, string][] = [[0, 'Generatorbrummen'], [3, 'Uplink-Ton (steigt mit dem Fortschritt)'], [8, 'Sperrfeuer · Vorwarnung'],
      [10, 'Sperrfeuer · Pfeifen'], [12, 'Nachschubkapsel · Anflug und Aufschlag'], [15.5, 'Nest atmet'], [17.5, 'Signalpeiler · fern bis nah']];
    for (const [start, label] of steps) at(start, () => step(label));
    loop('hum', .42, 0, 2.6);
    loop('uplink', .3, 3, 4.4, [UPLINK_PITCH[0], UPLINK_PITCH[1]]);
    at(8, () => this.play('klaxon', { bus: 'ui', level: .5, priority: PRIORITY.alert, owner: 'audition' }));
    at(10, () => this.play('whistle', { bus: 'weapons', level: .55, priority: PRIORITY.alert, owner: 'audition' }));
    at(12, () => this.play('whoosh', { bus: 'environment', level: .8, priority: PRIORITY.alert, owner: 'audition' }));
    at(12 + SECONDS.whoosh, () => this.engine.play('hull-impact', { bus: 'environment', level: .9, pitch: .7, priority: PRIORITY.alert }));
    at(15.5, () => this.play('breath', { bus: 'environment', level: .6, priority: PRIORITY.alert, owner: 'audition' }));
    let time = 17.5;
    for (let strength = .05; strength <= 1; strength += .07) {
      const pitch = .92 + .3 * strength;
      at(time, () => this.play('ping', { bus: 'ui', level: .26, pitch, priority: PRIORITY.alert, owner: 'audition' }));
      time += pingInterval(strength);
    }
    at(time + .6, () => step('Orbitalschlag · Abschuss und Anflug'));
    at(time + .6, () => this.play('whoosh', { bus: 'environment', level: .5, pitch: ORBITAL_LAUNCH_PITCH, priority: PRIORITY.alert, owner: 'audition' }));
    at(time + 1.4, () => this.play('descent', { bus: 'weapons', level: .95, priority: PRIORITY.alert, owner: 'audition' }));
    const mule = time + 1.4 + SECONDS.descent + 1;
    at(mule, () => step('MULE · Aufschlag und Wände'));
    at(mule, () => this.play('slam', { bus: 'environment', level: 1, priority: PRIORITY.alert, owner: 'audition' }));
    at(mule, () => this.engine.play('hull-impact', { bus: 'environment', level: .9, pitch: .45, priority: PRIORITY.alert }));
    at(mule + 2, () => this.play('clank', { bus: 'environment', level: .8, priority: PRIORITY.alert, owner: 'audition' }));
    const fall = mule + 4;
    at(fall, () => step('Verstärkung · Fahrtwind und Bremsjetpack'));
    at(fall, () => this.play('freefall', { bus: 'environment', level: .7, priority: PRIORITY.alert, owner: 'audition' }));
    at(fall + SECONDS.freefall - REINFORCEMENT.brakeSeconds, () => {
      const voice = this.engine.play('landing-burn', { bus: 'environment', level: .75, pitch: 1.45, priority: PRIORITY.alert });
      at(REINFORCEMENT.brakeSeconds + .3, () => voice?.fadeOut(.25));
    });
    at(fall + SECONDS.freefall + 1, () => step(undefined));
    return true;
  }

  stopAudition(): void {
    for (const id of this.audition) clearTimeout(id);
    this.audition.length = 0;
  }

  /**
   * Abrufe aus dem Snapshot: Vorwarnung beim Sperrfeuer (Funk, für alle), Anflug und Aufschlag der Kapsel, Pfeifen jeder
   * Granate des Sperrfeuers vor ihrem Einschlag. Wer später beitritt, hört nur, was noch bevorsteht.
   */
  private support(tick: number, state: MissionSnapshot, world: WorldDefinition, listener: AudioPosition): void {
    // MULE: Die Scharniere knarren, die Wände schlagen beim Öffnen flach auf den Boden.
    for (const mule of state.support?.mules ?? []) {
      const start = mule.opensAt - Math.round(.78 * NET.tickHz);
      const key = 'mule-open:' + mule.id;
      if (tick < start || this.played.has(key)) continue;
      this.played.add(key);
      if (tick - start < NET.tickHz / 2 && Math.hypot(mule.x - listener.x, mule.z - listener.z) < CLANK_RANGE[1]) {
        this.play('clank', { bus: 'environment', level: .8, position: { x: mule.x, y: mule.y + 1, z: mule.z }, range: CLANK_RANGE,
          priority: PRIORITY.combat, owner: 'mule-walls' });
      }
    }
    for (const call of state.support?.calls ?? []) {
      const distance = Math.hypot(call.x - listener.x, call.z - listener.z);
      const position = { x: call.x, y: groundHeight(world, call.x, call.z) + 6, z: call.z };
      if (call.kind === 'barrage' && tick < call.arrivesAt && !this.played.has('klaxon:' + call.id)) {
        this.played.add('klaxon:' + call.id);
        if (tick - call.calledAt < NET.tickHz) this.play('klaxon', { bus: 'ui', level: .5, priority: PRIORITY.alert, owner: 'barrage-klaxon' });
      }
      if (call.kind === 'orbital-strike') {
        // Abschuss im Orbit: fernes, tiefes Rauschen für alle, kurz nach dem Abruf.
        const launch = 'launch:' + call.id;
        if (!this.played.has(launch) && tick - call.calledAt < NET.tickHz) {
          this.played.add(launch);
          this.play('whoosh', { bus: 'environment', level: .5, pitch: ORBITAL_LAUNCH_PITCH, priority: PRIORITY.combat, owner: 'orbital-launch' });
        }
        // Anflug: das Geschoss braust in den letzten Sekunden herab und endet mit dem Einschlag.
        const seconds = SECONDS.descent;
        const start = call.arrivesAt - Math.round(seconds * NET.tickHz);
        const key = 'orbital:' + call.id;
        if (tick >= start && tick < call.arrivesAt && !this.played.has(key) && distance < ORBITAL_RANGE[1]) {
          this.played.add(key);
          this.play('descent', { bus: 'weapons', level: .95, position: { ...position, y: position.y + 30 }, range: ORBITAL_RANGE,
            priority: PRIORITY.combat + 6, offset: (tick - start) / NET.tickHz, owner: 'orbital-descent' });
        }
        continue;
      }
      if (call.kind === 'supply') {
        // MULE: tiefes Rauschen des stürzenden Containers, dann der Aufschlag (Blech und Boden, keine Explosion).
        const landed = 'impact:' + call.id;
        if (tick >= call.arrivesAt && !this.played.has(landed)) {
          this.played.add(landed);
          if (tick - call.arrivesAt < NET.tickHz && distance < SLAM_RANGE[1]) {
            const ground = { ...position, y: position.y - 5 };
            this.play('slam', { bus: 'environment', level: 1, position: ground, range: SLAM_RANGE, priority: PRIORITY.combat + 4, owner: 'mule-slam' });
            this.engine.play('hull-impact', { bus: 'environment', level: .9, pitch: .45, priority: PRIORITY.combat, position: ground, range: [10, 160] });
          }
        }
        const start = call.arrivesAt - Math.round(SECONDS.whoosh / .7 * NET.tickHz);
        const key = 'whoosh:' + call.id;
        if (tick >= start && tick < call.arrivesAt && !this.played.has(key) && distance < WHOOSH_RANGE[1]) {
          this.played.add(key);
          this.play('whoosh', { bus: 'environment', level: .85, pitch: .7, position, range: WHOOSH_RANGE, priority: PRIORITY.combat,
            offset: (tick - start) / NET.tickHz * .7, owner: 'supply-whoosh' });
        }
        continue;
      }
      if (call.kind === 'reinforcement') {
        // Wer selbst fällt (hoch über dem Boden), hört den Fahrtwind; alle hören die Bremsjetpacks zünden.
        const wind = 'freefall:' + call.id;
        const altitude = listener.y - groundHeight(world, listener.x, listener.z);
        if (tick < call.arrivesAt && altitude > FREEFALL_HEIGHT && !this.played.has(wind)) {
          this.played.add(wind);
          this.play('freefall', { bus: 'environment', level: .7, priority: PRIORITY.alert, offset: Math.max(0, (tick - call.calledAt) / NET.tickHz),
            owner: 'freefall-wind' });
        }
        const ignition = call.arrivesAt - Math.round(REINFORCEMENT.brakeSeconds * NET.tickHz);
        const burn = 'burn:' + call.id;
        if (tick >= ignition && tick < call.arrivesAt && !this.played.has(burn) && distance < BURN_RANGE[1]) {
          this.played.add(burn);
          const voice = this.engine.play('landing-burn', { bus: 'environment', level: .75, pitch: 1.45, priority: PRIORITY.combat,
            position: { ...position, y: position.y - 3 }, range: BURN_RANGE });
          if (voice) this.burns.set(call.id, voice);
        }
        const voice = this.burns.get(call.id);
        if (voice && tick >= call.arrivesAt + 4) {
          voice.fadeOut(.25);
          this.burns.delete(call.id);
        }
        continue;
      }
      const { shells, spanSeconds } = SUPPORT.barrage;
      // Wie am Server: Einschläge über die Dauer verteilt; jede zweite Granate pfeift (Stimmenbudget).
      for (let k = 0; k < shells; k += 2) {
        const impact = call.arrivesAt + Math.round((k / shells) * spanSeconds * NET.tickHz) + 1;
        const start = impact - Math.round(SECONDS.whistle * NET.tickHz);
        const key = 'whistle:' + call.id + ':' + k;
        if (tick < start || tick >= impact || this.played.has(key) || distance > WHISTLE_RANGE[1]) continue;
        this.played.add(key);
        this.play('whistle', { bus: 'weapons', level: .55, position, range: WHISTLE_RANGE, priority: PRIORITY.combat,
          pitch: .94 + (k % 4) * .04, offset: (tick - start) / NET.tickHz, owner: 'barrage-whistle', });
      }
    }
    if (this.played.size > 256) this.played.clear();
  }

  /** Atmen: Öffnet sich ein Brutschlund in Hörweite, holt das Nest hörbar Luft. */
  private breathing(tick: number, nests: readonly NestSnapshot[], world: WorldDefinition, listener: AudioPosition): void {
    for (const nest of nests) {
      const mask = nest.vents ?? 0;
      const last = this.vents.get(nest.id);
      this.vents.set(nest.id, { mask, at: last?.at ?? -Infinity });
      const opened = mask & ~(last?.mask ?? 0);
      if (!opened || !last || tick - last.at < NET.tickHz * 1.2) continue;
      if (Math.hypot(nest.x - listener.x, nest.z - listener.z) > BREATH_RANGE[1]) continue;
      this.vents.set(nest.id, { mask, at: tick });
      this.play('breath', { bus: 'environment', level: .6, position: { x: nest.x, y: groundHeight(world, nest.x, nest.z) + 1.2, z: nest.z },
        range: BREATH_RANGE, priority: PRIORITY.world, pitch: .85 + (nest.id % 5) * .06, owner: 'nest-breath' });
    }
    if (this.vents.size > nests.length + 32) {
      for (const id of this.vents.keys()) if (!nests.some((nest) => nest.id === id)) this.vents.delete(id);
    }
  }

  private stopLoops(): void {
    for (const voice of this.hums.values()) voice.fadeOut(.4);
    for (const loop of this.uplinks.values()) loop.voice?.fadeOut(.2);
    this.hums.clear();
    this.uplinks.clear();
  }

  clear(): void {
    this.stopLoops();
    this.played.clear();
    this.vents.clear();
    this.lastPing = -Infinity;
  }
}
