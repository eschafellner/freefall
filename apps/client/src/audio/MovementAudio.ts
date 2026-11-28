import { NET, PLAYER, groundHeight, isGroundPosture, terrainHeight } from '@freefall/shared';
import type { PlayerState, PostureState, WorldDefinition } from '@freefall/shared';
import { PLANET_SURFACES, surfaceSample } from '../rendering/environment/PlanetSurfaces.ts';
import type { SurfaceFinish } from '../rendering/environment/PlanetSurfaces.ts';
import { detailSeed } from '../rendering/environment/EnvironmentDetailPlacement.ts';
import { gaitCadence } from '../rendering/characters/Gait.ts';
import type { AudioEngine, AudioPosition } from './AudioEngine.ts';
import { takeIds, Takes } from './Soundscape.ts';
import { PRIORITY } from './VoiceBudget.ts';

const SURFACES: Record<SurfaceFinish, string> = {
  snow: 'snow', ice: 'ice', frost: 'snow', sand: 'sand', hardpan: 'dirt',
  rock: 'rock', gravel: 'rock', grass: 'grass', earth: 'dirt',
  'forest-floor': 'forest-floor', moss: 'forest-floor', litter: 'forest-floor', bark: 'forest-floor',
};

export function surfaceAudio(world: WorldDefinition, x: number, z: number): string {
  const { terrain, planetId } = world;
  if (!terrain || !planetId || !PLANET_SURFACES[planetId]) return 'rock';
  const d = terrain.step;
  const dx = (terrainHeight(terrain, x + d, z) - terrainHeight(terrain, x - d, z)) / (2 * d);
  const dz = (terrainHeight(terrain, x, z + d) - terrainHeight(terrain, x, z - d)) / (2 * d);
  const { weights } = surfaceSample(planetId, detailSeed(world), terrain, x, z, groundHeight(world, x, z), Math.hypot(dx, dz));
  const top = weights.indexOf(Math.max(...weights));
  return SURFACES[PLANET_SURFACES[planetId][top][0]];
}

export type StepGait = 'walk' | 'sprint' | 'crouch' | 'crawl';

/** Default footstep level relative to the 7.7 mix; lowered to about 70 % on 2026-11-28. */
export const FOOTSTEP_GAIN = .7;

const GAITS: Readonly<Record<StepGait, { level: number; pitch: number; tone: readonly [low: number, high: number] }>> = {
  walk: { level: .55, pitch: 1, tone: [4800, 12500] },
  sprint: { level: .69, pitch: 1.09, tone: [6500, 16000] },
  crouch: { level: .39, pitch: 1, tone: [2600, 6500] },
  crawl: { level: .29, pitch: .78, tone: [2000, 5200] },
};

export interface Footfall {
  level: number;
  pitch: number;
  /** Lowpass cutoff in Hz: firm heel strikes are brighter, soft placements duller. */
  tone: number;
  /** Factor on the nominal interval until the next contact. */
  gap: number;
}

/**
 * One foot contact. Natural steps differ in force, timbre and timing: a triangular spread of about ±1.8 dB,
 * an occasional softer placement, ±4 % pitch, a timbre that follows the force and roughly ±3 % timing
 * (standard deviation) between contacts. `bias` (−1…1, fixed per operator) makes the left and right foot
 * consistently a little different, as with a real gait.
 */
export function footfall(gait: StepGait, foot: number, bias: number, random: () => number = Math.random): Footfall {
  const profile = GAITS[gait];
  const side = foot ? 1 : -1;
  const force = random() + random() - 1;
  const soft = random() < .12;
  const [low, high] = profile.tone;
  const bright = Math.min(1, Math.max(0, .5 + force * .35 + (random() - .5) * .4 - (soft ? .25 : 0)));
  return {
    level: profile.level * FOOTSTEP_GAIN * 10 ** (force * 1.8 / 20) * (soft ? .76 : 1) * (1 + side * .05 * bias),
    pitch: profile.pitch * (1 + (random() + random() - 1) * .04 + side * .012 * bias),
    tone: low * (high / low) ** bright,
    gap: 1 + (random() + random() + random() - 1.5) * .06 + side * .02 * bias,
  };
}

/** Stable per-operator left/right asymmetry in −1…1. */
function footBias(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return (hash >>> 0) / 0xffffffff * 2 - 1;
}

/** Cycle position at the start of a movement: the first contact follows quickly, not after a full stride. */
const START_PHASE = .55;

interface Stride {
  life: number;
  x: number;
  z: number;
  /** Smoothed ground speed in m/s. */
  speed: number;
  /** Progress towards the next foot contact, 0…1. */
  phase: number;
  foot: number;
  gap: number;
  bias: number;
  idle: number;
  since: number;
  landing: number;
  postureAt: number;
}

export class MovementAudio {
  private readonly strides = new Map<string, Stride>();
  private readonly takes = new Takes();
  private readonly engine: AudioEngine;

  constructor(engine: AudioEngine) { this.engine = engine; }

  warm(world: WorldDefinition): void {
    const palette = world.planetId ? PLANET_SURFACES[world.planetId] : undefined;
    const names = new Set(palette?.map(([finish]) => SURFACES[finish]) ?? ['rock']);
    for (const name of names) this.engine.preload(takeIds(name, 4));
  }

  update(player: PlayerState, pose: AudioPosition, posture: PostureState | undefined, dt: number, sprint: boolean,
    world: WorldDefinition, tick: number, own: boolean, listener: AudioPosition): number {
    const old = this.strides.get(player.id);
    const landed = player.posture?.landedDive;
    if (old?.life !== player.life || !player.hp) {
      this.strides.set(player.id, { life: player.life, x: pose.x, z: pose.z, speed: 0, phase: START_PHASE, foot: 0, gap: 1,
        bias: footBias(player.id), idle: 0, since: 0, landing: landed?.until ?? -1, postureAt: posture?.started ?? -1 });
      return 0;
    }
    const distance = Math.hypot(pose.x - old.x, pose.z - old.z);
    old.x = pose.x; old.z = pose.z;
    old.since += dt;
    const current = posture?.current ?? 'STANDING';
    const ground = isGroundPosture(current);
    const gait: StepGait = ground ? 'crawl' : current === 'CROUCHING' ? 'crouch' : sprint ? 'sprint' : 'walk';
    const freshLanding = landed && landed.until > old.landing && tick >= landed.until;
    if (freshLanding) old.landing = landed.until;
    const newPosture = posture && posture.started > old.postureAt;
    if (newPosture) old.postureAt = posture.started;
    const close = own || Math.hypot(pose.x - listener.x, pose.z - listener.z) < 29;
    const validStep = distance > Math.max(.001, dt * .17) && distance <= PLAYER.sprintSpeed * dt * 1.9 + .18 &&
      Math.abs(pose.y - groundHeight(world, pose.x, pose.z)) < .24 && (current === 'STANDING' || current === 'CROUCHING' || ground);
    let level = 0, pitch = 1, tone: number | undefined;
    if (freshLanding && tick - landed.until <= NET.tickHz * .55) {
      level = .93; pitch = .72; old.phase = 0;
    } else if (newPosture && (current === 'GETTING_UP' || current === 'DIVING' || current === 'SLIDING')) {
      level = .38; pitch = .83; old.phase = 0;
    } else if (validStep) {
      old.idle = 0;
      old.speed += (distance / Math.max(dt, .001) - old.speed) * (1 - Math.exp(-12 * dt));
      // Upright contacts follow the rendered leg cycle (two per cycle); crawling alternates slower limb contacts.
      const rate = ground ? Math.min(2.4, .6 + old.speed * .9) : 2 * gaitCadence(Math.min(old.speed, 10.5));
      old.phase += dt * rate / old.gap;
      if (old.phase >= 1 && old.since >= (ground ? .3 : .15)) {
        old.phase = Math.min(old.phase - 1, .5);
        old.foot ^= 1;
        const step = footfall(gait, old.foot, old.bias);
        old.gap = step.gap;
        ({ level, pitch, tone } = step);
      }
    } else {
      old.idle += dt;
      if (old.idle > .13 || distance > .3) { old.phase = START_PHASE; old.speed = 0; }
    }
    if (!level) return 0;
    old.since = 0;
    if (!close) return 0;
    if (tone === undefined) { level *= .88 + Math.random() * .2; pitch *= .94 + Math.random() * .12; }
    const material = surfaceAudio(world, pose.x, pose.z);
    return this.engine.play(this.takes.pick(player.id + material, material, 4), {
      bus: 'environment', level, pitch, tone,
      owner: player.id + ':movement', priority: own ? PRIORITY.world : PRIORITY.detail,
      position: own ? undefined : pose, range: [2.4, 29],
    }) ? 1 : 0;
  }

  prune(players: readonly PlayerState[]): void {
    let removed = false;
    for (const id of this.strides.keys()) if (!players.some((player) => player.id === id)) {
      this.strides.delete(id);
      removed = true;
    }
    if (removed) this.takes.clear();
  }

  clear(): void { this.strides.clear(); this.takes.clear(); }
}
