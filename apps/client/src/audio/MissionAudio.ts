import { ALBATROSS, NET, groundHeight, isCarrierScene, missionObjectives } from '@freefall/shared';
import type { MissionEvent, MissionSnapshot, PositionXZ, WorldDefinition } from '@freefall/shared';
import { FlightAudio } from '../rendering/mission/FlightAudio.ts';
import { CarrierAlarm } from './CarrierAlarm.ts';
import type { AudioEngine, AudioPosition, SampleVoice } from './AudioEngine.ts';
import { AudioLayers, Takes } from './Soundscape.ts';
import { PRIORITY } from './VoiceBudget.ts';
import { MusicPlayer, musicCue } from './Music.ts';
import { ObjectiveAudio } from './ObjectiveAudio.ts';

export interface AudioTransport {
  ship?: AudioPosition;
  recovery?: AudioPosition;
}

export { EventHistory as AudioEventHistory } from '../networking/EventHistory.ts';

const CARRIER_ALARM_SOUND = false;
/** Drop sequence effects (clamps, rumble, re-entry roar, retro burn, lander engine loop, touchdown slam). Off: only the score plays. */
const DEPLOYMENT_SOUND = false;
const AIR_RANGE = [ALBATROSS.halfWidth * 3, 152] as const;
/** Where the shutdown tail of "Large Rocket Engine" begins (the roar decays over the last ~3 s of the sample). */
const SHUTDOWN_OFFSET = 7.6;

export class MissionAudio {
  private readonly engine: AudioEngine;
  private readonly flight: FlightAudio;
  private readonly alarm: CarrierAlarm;
  private readonly layers: AudioLayers;
  private readonly takes = new Takes();
  readonly music: MusicPlayer;
  /** Generator, Uplink, Unterstützung und Atmen der Nester (prozedural). */
  private readonly objective: ObjectiveAudio;
  private previous?: MissionSnapshot;
  private pendingAlert?: { id: string; expires: number; urgent: boolean };
  private nextNest = 0;
  /** Bremsschub der Landung (`landing-burn`), läuft einmal durch BRAKING und wird beim Aufsetzen abgeschaltet. */
  private burn?: SampleVoice;
  /** The takeoff burn ran on the previous frame (engines lit for the start). */
  private takeoffBurn = false;
  private nextAlert = 0;

  constructor(engine: AudioEngine) {
    this.engine = engine;
    this.flight = new FlightAudio(engine);
    this.alarm = new CarrierAlarm(engine);
    this.layers = new AudioLayers(engine);
    this.music = new MusicPlayer(engine);
    this.objective = new ObjectiveAudio(engine);
  }

  /** Hörtest der Zielklänge (Audio-Einstellungen). */
  audition(step: (label?: string) => void): boolean { return this.objective.playAudition(step); }

  warm(): void { this.engine.preload(['radio', 'confirm', 'lander', 'landing-burn', 'takeoff-burn', 'recovery', 'hull-impact', 'voice/callout-go']); }

  /** Radio callout of the pilot ("Go, go, go!"); falls back to the radio chirp when the voice file is missing. */
  private callout(id: string): void {
    if (!this.engine.running) return;
    if (!this.engine.assets.get(id)) {
      if (!this.engine.assets.failed(id)) this.engine.preload([id]);
      this.alert('radio', true);
      return;
    }
    if (this.engine.play(id, { bus: 'ui', level: .95, priority: PRIORITY.alert, owner: 'mission-callout' })) this.engine.duck(1.6);
  }

  alert(id: 'radio' | 'confirm', urgent = false): void {
    const now = performance.now();
    if (!this.engine.running || (!urgent && (now < this.nextAlert || this.pendingAlert?.urgent))) return;
    this.pendingAlert = { id, expires: now + 800, urgent };
    this.flushAlert(now);
  }

  private flushAlert(now: number): void {
    const alert = this.pendingAlert;
    if (!alert) return;
    if (now >= alert.expires) { this.pendingAlert = undefined; return; }
    if (now < this.nextAlert && !alert.urgent) return;
    if (!this.engine.assets.get(alert.id)) { this.engine.preload([alert.id]); return; }
    const played = this.engine.play(alert.id, { bus: 'ui', level: alert.urgent ? .91 : .66,
      priority: PRIORITY.alert, owner: 'mission-alert' });
    if (played) {
      this.engine.duck(alert.urgent ? 1.05 : .50);
      this.nextAlert = now + 360;
    }
    this.pendingAlert = undefined;
  }

  snapshot(state: MissionSnapshot): void {
    const previous = this.previous;
    this.previous = state;
    if (DEPLOYMENT_SOUND) this.flight.update(state);
    if (!previous) return;
    // Neue Markierung eines Operators: kurzer, heller Hinweiston (nicht über die Alarmwarteschlange).
    if (state.pings?.some((ping) => !previous.pings?.some((old) => old.operatorId === ping.operatorId && old.at === ping.at))) {
      this.engine.play('confirm', { bus: 'ui', level: .38, pitch: 1.55, priority: PRIORITY.alert, owner: 'mission-ping' });
    }
    if (state.result && state.result.id !== previous.result?.id) this.alert(state.result.extractionSucceeded ? 'confirm' : 'radio', true);
    else if (state.extraction?.method === 'albatross' && state.extraction.lastCallAt !== undefined &&
        previous.extraction?.lastCallAt === undefined && state.extraction.phase === 'COUNTDOWN') this.callout('voice/callout-go');
    else if (state.extraction && (state.extraction.method !== previous.extraction?.method ||
        state.extraction.phase !== previous.extraction?.phase)) {
      this.alert(state.extraction.phase === 'LIFT' ? 'confirm' : 'radio', true);
    } else if (state.state === 'EXTRACTION_AVAILABLE' && state.state !== previous.state) {
      // Back from a running extraction means the start was called off.
      this.alert(previous.state === 'EXTRACTION_IN_PROGRESS' ? 'radio' : 'confirm', true);
    } else if (state.extraction?.method === 'albatross' && state.albatross && previous.albatross &&
        state.albatross.thrusters.some(({ state: engine }, i) => engine === 'DESTROYED' && previous.albatross!.thrusters[i]?.state !== 'DESTROYED')) {
      this.alert('radio', true);
    }
    else if (state.objectives.some(({ id, state }) => state === 'defending' &&
        previous.objectives.some((objective) => objective.id === id && objective.state !== 'defending'))) this.alert('radio');
  }

  /** Plays a cue admitted by MissionPresentation. */
  event(event: MissionEvent, state: MissionSnapshot, world: WorldDefinition, listener: AudioPosition): void {
    switch (event.type) {
      case 'ObjectiveUpdated':
        if (event.state === 'complete' || event.state === 'failed') this.alert(event.state === 'complete' ? 'confirm' : 'radio');
        break;
      case 'ReinforcementCallStarted': this.alert('radio'); break;
      case 'ReinforcementCallInterrupted':
        if (event.reason === 'caller-killed') this.alert('confirm');
        break;
      case 'SwarmBreachStarted':
        this.cue('schabe-hiss', 3, event.position, listener, world, .62, 63, .64);
        break;
      case 'SwarmNestDestroyed': {
        const nest = event.position ?? state.nests.find(({ id }) => id === event.nestId);
        if (nest) this.cue('schabe-impact', 2, nest, listener, world, .80, 62, .70);
        break;
      }
      case 'AlbatrossTouchdown':
        if (DEPLOYMENT_SOUND) this.hull(event.position, listener, world, .88, .76);
        break;
      case 'AlbatrossDamaged':
        if (state.albatross) this.hull(state.albatross, listener, world, .56, .92);
        break;
    }
  }

  update(now: number, tick: number, state: MissionSnapshot, transport: AudioTransport, listener: AudioPosition, world: WorldDefinition,
    seeker?: PositionXZ): void {
    this.flushAlert(now);
    // Carrier alarm sounds are switched off until the sound design is reworked (lamps still run).
    if (CARRIER_ALARM_SOUND) this.alarm.update(state.result ? undefined : state);
    this.music.update(musicCue(state, tick, this.music.current), state.instanceId);
    const flying = state.state === 'DEPLOYMENT' && state.phase !== 'DOCKED';
    const lifting = state.extraction?.method === 'albatross' && state.extraction.phase === 'LIFT';
    // The engines ignite ten seconds before liftoff and keep running through a last call.
    const spooling = state.extraction?.method === 'albatross' && state.extraction.phase === 'COUNTDOWN' &&
      (state.extraction.lastCallAt !== undefined || tick >= state.extraction.endsAt - ALBATROSS.spoolTicks);
    // An Bord des Carriers (Hangar, Boarding, Freier Fall) laufen keine Triebwerke; der Albatross fällt antriebslos.
    const docked = isCarrierScene(state.state, state.phase);
    // Gelandet läuft kein Leerlauf; hörbar sind nur Bremsschub (landing-burn) und Abflug bei der Albatross-Extraktion.
    // Takeoff: the rocket roar ("Large Rocket Engine", looped steady part) ignites ten seconds before liftoff, swells to
    // full thrust at liftoff and scales with the thrusters that still fire.
    const takeoff = !state.result && !docked && (lifting || spooling) ? transport.ship : undefined;
    const ship = takeoff ?? (!state.result && !docked && flying && DEPLOYMENT_SOUND ? transport.ship : undefined);
    if (takeoff) {
      const extraction = state.extraction!;
      const ignition = lifting || extraction.lastCallAt !== undefined ? 1
        : Math.min(1, Math.max(0, (tick - (extraction.endsAt - ALBATROSS.spoolTicks)) / ALBATROSS.spoolTicks));
      const intact = state.albatross ? state.albatross.thrusters.filter(({ state: engine }) => engine !== 'DESTROYED').length / 4 : 1;
      const lit = this.layers.asset('ship') === 'takeoff-burn';
      this.layers.set('ship', 'takeoff-burn', 'environment', .95 * (.45 + .55 * ignition) * (.55 + .45 * intact), lit ? .3 : 2.4,
        takeoff, AIR_RANGE);
    } else {
      this.layers.set('ship', ship ? 'lander' : undefined, 'environment', .85, 1.2, ship, AIR_RANGE);
    }
    // A start called off while the engines ran (last thruster destroyed): the engines run down. A ship that left flies away.
    if (this.takeoffBurn && !takeoff && !state.result && transport.ship && state.albatross?.lifecycleState !== 'DEPARTED') this.shutdown(transport.ship);
    this.takeoffBurn = !!takeoff;
    this.updateBurn(tick, state, transport.ship);
    const recovery = state.result ? undefined : transport.recovery;
    this.layers.set('recovery', recovery ? 'recovery' : undefined, 'environment',
      .79, .9, recovery, AIR_RANGE, 6.1);
    if (docked) this.objective.clear();
    else this.objective.update(tick, state, missionObjectives(state), world, listener, seeker);

    if (tick < this.nextNest || state.result || state.state === 'DEPLOYMENT') return;
    this.nextNest = tick + NET.tickHz * (3.2 + Math.random() * 4.7);
    let closest = 46, candidate: MissionSnapshot['nests'][number] | undefined;
    for (const nest of state.nests) {
      if (nest.state !== 'ACTIVE' && nest.state !== 'DAMAGED' && nest.state !== 'EMERGING') continue;
      const distance = Math.hypot(nest.x - listener.x, nest.z - listener.z);
      if (distance >= closest) continue;
      closest = distance; candidate = nest;
    }
    if (candidate) this.cue('schabe-chitter', 3, candidate, listener, world,
      tick - candidate.lastSpawnAt < NET.tickHz * 2 ? .61 : .37, 46, .60);
  }

  /** Raketentriebwerke erst beim Bremsschub: Zündung mit BRAKING, beim Aufsetzen laufen sie aus. Spätere Beitritte steigen versetzt ein. */
  private updateBurn(tick: number, state: MissionSnapshot, ship?: AudioPosition): void {
    const burning = !state.result && state.state === 'DEPLOYMENT' && state.phase === 'BRAKING' && !!ship;
    if (!burning) {
      if (this.burn?.active) {
        this.burn.fadeOut(state.phase === 'TOUCHDOWN' ? .35 : .25);
        if (state.phase === 'TOUCHDOWN' && ship) this.shutdown(ship);
      }
      this.burn = undefined;
      return;
    }
    if (this.burn?.active) {
      this.burn.position(ship);
      return;
    }
    const offset = Math.max(0, (tick - state.phaseAt) / NET.tickHz);
    this.burn = this.engine.play('landing-burn', { bus: 'environment', level: .95, fade: offset > .2 ? .3 : .02, offset,
      position: ship, range: AIR_RANGE, owner: 'landing-burn', priority: PRIORITY.combat, hrtf: true });
  }

  /** The decaying tail of the rocket sample: engines running down after touchdown or an aborted start. */
  private shutdown(ship: AudioPosition): void {
    this.engine.play('landing-burn', { bus: 'environment', level: .95, fade: .3, offset: SHUTDOWN_OFFSET,
      position: ship, range: AIR_RANGE, owner: 'engine-shutdown', priority: PRIORITY.combat, hrtf: true });
  }

  private hull(source: PositionXZ, listener: AudioPosition, world: WorldDefinition, level: number, pitch: number): void {
    if (Math.hypot(source.x - listener.x, source.z - listener.z) > 75) return;
    this.engine.play('hull-impact', { bus: 'environment', level, pitch, priority: PRIORITY.combat,
      position: { x: source.x, y: groundHeight(world, source.x, source.z) + 1, z: source.z }, range: [8, 75] });
  }

  private cue(prefix: string, count: number, source: PositionXZ, listener: AudioPosition, world: WorldDefinition,
    level: number, radius: number, pitch: number): void {
    if (Math.hypot(source.x - listener.x, source.z - listener.z) >= radius) return;
    this.engine.play(this.takes.pick(prefix, prefix, count), { bus: 'environment', level, pitch,
      priority: PRIORITY.world, position: { x: source.x, y: groundHeight(world, source.x, source.z) + .6, z: source.z },
      range: [5, radius] });
  }

  clear(): void {
    this.flight.clear();
    this.alarm.clear();
    this.music.stop();
    this.layers.clear();
    this.objective.clear();
    this.objective.stopAudition();
    this.burn?.stop();
    this.burn = undefined;
    this.takeoffBurn = false;
    this.takes.clear();
    this.previous = this.pendingAlert = undefined;
    this.nextNest = this.nextAlert = 0;
  }
}
