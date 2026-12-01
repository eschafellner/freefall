import { NET } from '../config/arena.ts';
import { BALANCE } from '../balance/defaults.ts';
import { ALBATROSS_VEHICLE_ID } from '../balance/registry.ts';
import type { PositionXZ } from '../config/movement.ts';
import { GALAXY, isSelectablePlanet } from '../galaxy/galaxy.ts';
import { BODENBRUCH } from './missions.ts';
import type { Obstacle, WorldDefinition } from './missions.ts';

export interface PlanetDefinition {
  id: string;
  displayName: string;
  missions: readonly string[];
  /** Biomprofil der prozeduralen Welt; fehlt bei Planeten mit fester Mission. */
  biome?: string;
}

/**
 * Am Missionstisch wählbare Planeten, abgeleitet aus der Galaxiekarte: Dev' Ault mit Operation Bodenbruch zuerst, dann die
 * umkämpften Planeten mit Biom. Der Server lässt nur diese Planeten zu.
 */
export const PLANET_REGISTRY: ReadonlyMap<string, PlanetDefinition> = new Map(GALAXY.planets.filter(isSelectablePlanet)
  .sort((a, b) => a.ring - b.ring)
  .map(({ id, displayName, mission, biome }): [string, PlanetDefinition] => [id, {
    id, displayName, missions: mission === BODENBRUCH.id ? [BODENBRUCH.id] : [], ...(biome && { biome }),
  }]));

const albatross = BALANCE.vehicle(ALBATROSS_VEHICLE_ID);

/**
 * Geometry is defined here. Hull, thruster health and the grounding rule come from `balance/data/structures.json`.
 * `launchTicks`: takeoff countdown after the start request (60 s, deliberately shorter than the balloon's 90 s). During the
 * last `spoolTicks` (10 s) the warning lamps flash and the engines ignite. Whoever is inside the cabin at liftoff flies along;
 * if a living operator is still outside when the countdown runs out, a single last call (`lastCallTicks`, 5 s) extends it. `pod`: solid footprint of each thruster pod (the housing is a
 * 1.15 m cylinder with a 1.24 m collar; the square collider sits between the inscribed and the circumscribed square).
 * `strikeOffset`: enemy strike points sit this far outside the pod collider, beyond the ground radius the enemy route planner
 * inflates obstacles by (0.37 m), so the planner can reach them and the melee sight line is clear.
 */
export const ALBATROSS = {
  hullHealth: albatross.hullHealth, thrusterHealth: albatross.thrusterHealth, disabledThrusters: albatross.disabledThrusters,
  halfWidth: 2.55, halfLength: 5.2, boardingWidth: 2.08, boardingLength: 4.65,
  launchTicks: NET.tickHz * 60, spoolTicks: NET.tickHz * 10, lastCallTicks: NET.tickHz * 5, liftTicks: NET.tickHz * 2, thrusters: [
    { x: -4.35, z: -2.9 }, { x: -4.35, z: 2.9 }, { x: 4.35, z: -2.9 }, { x: 4.35, z: 2.9 },
  ],
  pod: { half: 1.05, height: 3.3 }, strikeOffset: .5,
} as const;

/**
 * Melee strike points of one thruster pod relative to the ship: outboard, the far end (bow or stern) and the side facing
 * the gap between the two pods of a flank. The inboard face is too close to the hull wall for an enemy to stand at.
 */
export function thrusterStrikePoints(index: number): PositionXZ[] {
  const { x, z } = ALBATROSS.thrusters[index];
  const reach = ALBATROSS.pod.half + ALBATROSS.strikeOffset;
  return [
    { x: x + Math.sign(x) * reach, z },
    { x, z: z + Math.sign(z) * reach },
    { x, z: z - Math.sign(z) * reach },
  ];
}

/**
 * Flight phases in server ticks (30 Hz), about 20 s in total: clamps and siren, release and free fall, re-entry,
 * retro burn down to the touchdown slam, settling and ramp. The client choreography scales with these durations.
 */
export const DEPLOYMENT_PHASES = [
  ['LOCKED', 75], ['DROPPING', 105], ['ATMOSPHERIC_ENTRY', 180], ['BRAKING', 150], ['TOUCHDOWN', 96],
] as const;
export const BOARDING_TICKS = 3 * NET.tickHz;
export const RECONNECT_SECONDS = 12;
export const RESULT_TICKS = 12 * NET.tickHz;
export const LANDING_STAGE_TICKS = DEPLOYMENT_PHASES.reduce((ticks, [, duration]) => ticks + duration, 0);
export const BALLOON = { itemId: 'extraction.balloon', displayName: 'Extraktionsballon', radius: 25,
  countdownTicks: 90 * NET.tickHz, approachTicks: 3 * NET.tickHz, liftTicks: 5 * NET.tickHz, height: 20 } as const;
/** Outbound cinematic after the pickup: the Albatross climbs away, the fighter tows the balloon line. */
export const extractionLiftTicks = (method: 'albatross' | 'balloon'): number =>
  method === 'albatross' ? ALBATROSS.liftTicks : BALLOON.liftTicks;
export const MISSION_REWARDS = { baseExperience: 400, extractionBonusRate: .25 } as const;

export function landingShip(deployment: PositionXZ): PositionXZ {
  return { x: deployment.x, z: deployment.z + 4 };
}

export function inAlbatross(position: PositionXZ, ship: PositionXZ): boolean {
  return Math.abs(position.x - ship.x) <= ALBATROSS.boardingWidth &&
    Math.abs(position.z - ship.z) <= ALBATROSS.boardingLength;
}

const block = (x: number, z: number, halfX: number, halfZ: number, height = 4.8): Obstacle =>
  ({ x, z, halfX, halfZ, height, kind: 'barrier' });

/** Cabin walls (open stern with the ramp) and the four solid thruster pods. */
export function albatrossCollision(ship: PositionXZ): Obstacle[] {
  const { half, height } = ALBATROSS.pod;
  return [
    block(ship.x - ALBATROSS.halfWidth, ship.z, .22, ALBATROSS.halfLength, 3.4),
    block(ship.x + ALBATROSS.halfWidth, ship.z, .22, ALBATROSS.halfLength, 3.4),
    block(ship.x, ship.z - ALBATROSS.halfLength, ALBATROSS.halfWidth, .22, 3.4),
    ...ALBATROSS.thrusters.map(({ x, z }) => block(ship.x + x, ship.z + z, half, half, height)),
  ].map((obstacle) => ({ ...obstacle, surface: 'metal' }));
}

/**
 * The mission surface with the landed Albatross; once it has left (`ship` false) the landing site is open ground again.
 * `extra`: colliders that arrived during the mission (MULE containers of the tactical equipment).
 */
export function missionGround(world: WorldDefinition, ship = true, extra: readonly Obstacle[] = []): WorldDefinition {
  if (!ship && !extra.length) return world;
  return { ...world, obstacles: [...world.obstacles, ...(ship ? albatrossCollision(landingShip(world.deployment)) : []), ...extra] };
}
