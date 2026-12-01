import type { Heightfield } from '../world/Terrain.ts';
import { placePointsOfInterest } from '../world/PointsOfInterest.ts';
import { relayCompound, relayObjective, relayTurn } from './relayStation.ts';
import type { PointOfInterest } from '../world/PointsOfInterest.ts';
import type { PositionXZ } from '../config/movement.ts';
import type { ObjectiveGrant, ObjectiveStage, StructureDefinition } from './objectiveStages.ts';

export interface Circle extends PositionXZ { radius: number }
export interface PlayerSpawnRegion extends Circle { facing: number }
export interface PatrolRoute { readonly waypoints: readonly PositionXZ[] }
export interface PatrolRegion extends Circle { id: string; route: PatrolRoute }
export interface SwarmBreachRegion extends Circle { id: string }
export interface Obstacle extends PositionXZ {
  /** Optional presentation override for colliders whose visual finish differs from their kind. */
  surface?: 'metal';
  halfX: number;
  halfZ: number;
  /** Top elevation. Solids start at ground level unless bottom is set. */
  height: number;
  bottom?: number;
  /** `debris`: Kollider eines Point of Interest; der Client stellt ihn als PoI-Modell dar. */
  kind: 'rock' | 'tree' | 'ice' | 'arch-pier' | 'arch-span' | 'bunker' | 'barrier' | 'container' | 'debris' | 'relay';
}
export interface WorldDefinition {
  id: string;
  half: number;
  terrain?: Heightfield;
  /** Galaxieplanet der Welt (bei Biom-Prüfwelten die Biom-ID). */
  planetId?: string;
  /** Biomprofil (`WORLD_PROFILES`) einer prozeduralen Welt. Alle biomabhängigen Tabellen fragen dieses Feld ab, nie `planetId`. */
  biome?: string;
  deployment: PlayerSpawnRegion;
  obstacles: readonly Obstacle[];
  serviceApron?: Circle;
  patrolRegions: readonly PatrolRegion[];
  breachRegions: readonly SwarmBreachRegion[];
  initialNests: readonly PositionXZ[];
  /** Fundorte mit Vorräten und Proben (siehe `placePointsOfInterest`). */
  pointsOfInterest?: readonly PointOfInterest[];
}

interface ObjectiveRules {
  id: string;
  label: string;
  optional?: boolean;
  requires?: string | readonly string[];
}

export type ObjectiveDefinition = ObjectiveRules & (
  | (Circle & { kind: 'activate'; defenseSeconds?: number; defenseRequiresPresence?: true })
  | { kind: 'destroy-nests'; count: number; target?: PositionXZ }
  /** Gestuftes Ziel (8.4A): Ort der Anlage, Stufen mit Teilaufgaben und die Strukturen der Anlage. */
  | (Circle & {
    kind: 'staged';
    stages: readonly ObjectiveStage[];
    structures?: readonly StructureDefinition[];
    /** Funkfenster nach Abschluss (fest als Teil des Auftrags). */
    grants?: readonly ObjectiveGrant[];
    /** Bauplan der Anlage, den Welt und Client teilen (`relayCompound`). */
    site?: { readonly layout: 'relay'; readonly turn: number };
  })
);

/** Legacy nest quotas were optional by default. Generated objectives declare their role explicitly. */
export function isOptionalObjective(objective: ObjectiveDefinition): boolean {
  return objective.optional ?? objective.kind === 'destroy-nests';
}

export function objectiveDependencies(objective: ObjectiveDefinition): readonly string[] {
  return typeof objective.requires === 'string' ? [objective.requires] : objective.requires ?? [];
}

export interface MissionDefinition {
  id: string;
  displayName: string;
  briefing: string;
  world: WorldDefinition;
  objectives: readonly ObjectiveDefinition[];
}

const patrol = (id: string, x: number, z: number, radius: number, corrections: Readonly<Record<number, PositionXZ>> = {}): PatrolRegion => ({
  id, x, z, radius,
  route: { waypoints: [
    { x: x - radius, z: z - radius * .4 }, { x: x + radius * .52, z: z - radius * .7 },
    { x: x + radius, z: z + radius * .4 }, { x: x - radius * .53, z: z + radius * .71 },
  ].map((point, index) => corrections[index] ?? point) },
});

const obstacle = (x: number, z: number, halfX: number, halfZ: number, height: number, kind: Obstacle['kind']): Obstacle =>
  ({ x, z, halfX, halfZ, height, kind });
const breach = (id: string, x: number, z: number, radius = 15): SwarmBreachRegion => ({ id, x, z, radius });

const BODENBRUCH_BASE: WorldDefinition = {
  id: 'world.bodenbruch', half: 210, deployment: { x: -144, z: 153, radius: 24, facing: .4 },
  obstacles: [
    obstacle(-166, 139, 9, 5, 4.6, 'bunker'), obstacle(-162, 153, 4, 1.65, 2.7, 'container'),
    obstacle(-137, 169, 7, 1.5, 1.3, 'barrier'), obstacle(-133, 139, 4, 1.5, 1.2, 'barrier'),
    obstacle(-114, 46, 8, 5, 4.2, 'bunker'), obstacle(-94, 46, 4, 1.6, 2.6, 'container'),
    obstacle(97, -38, 8, 4.5, 4, 'bunker'), obstacle(81, -35, 4, 1.7, 2.7, 'container'),
    obstacle(104, -54, 1.4, 4.5, 1.2, 'barrier'),
    obstacle(170, -141, 5, 2, 2.7, 'container'), obstacle(128, -152, 1.4, 6, 1.1, 'barrier'),
    obstacle(-157, 87, 10, 7, 10, 'rock'), obstacle(-64, 98, 14, 7, 8, 'rock'),
    obstacle(-44, 45, 9, 16, 12, 'rock'), obstacle(-26, 25, 6, 7, 6, 'rock'),
    obstacle(-107, -27, 15, 9, 12, 'rock'), obstacle(-42, -44, 13, 10, 11, 'rock'),
    obstacle(38, 14, 9, 13, 8, 'rock'), obstacle(42, 30, 8, 6, 6, 'rock'),
    obstacle(24, -74, 13, 8, 7, 'rock'), obstacle(134, -79, 13, 7, 11, 'rock'),
    obstacle(87, -121, 12, 8, 8, 'rock'), obstacle(167, -102, 7, 10, 7, 'rock'),
    obstacle(115, -180, 11, 7, 9, 'rock'), obstacle(65, 89, 21, 12, 13, 'rock'),
    obstacle(124, 53, 11, 8, 12, 'rock'), obstacle(-139, -105, 11, 16, 10, 'rock'),
    obstacle(24, 151, 16, 9, 10, 'rock'), obstacle(154, 123, 11, 5, 11, 'rock'),
  ],
  serviceApron: { x: 150, z: -153, radius: 13 },
  patrolRegions: [
    patrol('service-road', -111, 83, 24), patrol('west-crater', -52, 82, 30, { 1: { x: -30, z: 70 }, 3: { x: -73, z: 111 } }),
    patrol('ridge-pass', -50, -5, 32), patrol('central-basin', 3, -23, 31),
    patrol('eastern-road', 70, -16, 29, { 1: { x: 74, z: -35 } }), patrol('landing-approach', 121, -105, 30, { 0: { x: 101, z: -108 } }),
    patrol('north-trench', 93, -86, 29, { 2: { x: 111, z: -68 } }), patrol('west-flats', -140, 15, 29, { 2: { x: -121, z: 24 } }),
    patrol('scrapyard', 11, 60, 35), patrol('south-corridor', -50, 134, 32),
  ],
  breachRegions: [
    breach('service-road', -104, 102), breach('west-crater', -72, 74), breach('alpha-flank', -127, 11),
    breach('ridge-pass', -57, 9), breach('central-basin', 1, -34, 18), breach('central-shelf', 20, 4),
    breach('east-road', 66, -2), breach('bravo-flank', 110, -13), breach('bravo-draw', 57, -73),
    breach('evac-west', 108, -139), breach('evac-north', 146, -116), breach('evac-east', 185, -148),
    breach('evac-south', 157, -185), breach('south-flats', -52, 129), breach('east-flats', 55, 49),
  ],
  initialNests: [{ x: -86, z: 78 }],
};

/**
 * Relaisstationen von Operation Bodenbruch (v2, 8.4B). Die Anlagen ersetzen die früheren Terminals und Barrieren; ihre
 * Zentren liegen etwas versetzt, damit der Sandsackring die Bunker nicht schneidet.
 */
const ALPHA = { x: -99, z: 30 };
const BRAVO = { x: 92, z: -53 };
const relaySolids = [['alpha', ALPHA], ['bravo', BRAVO]].flatMap(([id, center]) =>
  relayCompound(center as PositionXZ, relayTurn(id as string, center as PositionXZ)).obstacles);
const BODENBRUCH_SITES: WorldDefinition = { ...BODENBRUCH_BASE, obstacles: [...BODENBRUCH_BASE.obstacles, ...relaySolids] };

/** Feste Welt mit PoI aus einem festen Seed, abseits von Landezone, Relais, Nest, Durchbrüchen und Extraktionsfläche. */
const bodenbruchPoints = placePointsOfInterest(BODENBRUCH_SITES, 0x5b0d3, [
  BODENBRUCH_BASE.deployment, BODENBRUCH_BASE.serviceApron!, { ...ALPHA, radius: 14 }, { ...BRAVO, radius: 14 },
  // Sammelpunkt des Ballons in der südlichen Ebene (Dev' Ault-Profil) bleibt frei.
  { x: -145, z: 178, radius: 6 },
  ...BODENBRUCH_BASE.initialNests.map((nest) => ({ ...nest, radius: 14 })), ...BODENBRUCH_BASE.breachRegions,
]);
export const BODENBRUCH_WORLD: WorldDefinition = { ...BODENBRUCH_SITES, obstacles: bodenbruchPoints.obstacles, pointsOfInterest: bodenbruchPoints.points };

export const BODENBRUCH: MissionDefinition = {
  id: 'mission.operation_bodenbruch',
  displayName: 'Operation Bodenbruch',
  briefing: 'Der Außenposten hat den Kontakt zur Flotte verloren. Setzt die Relaisstationen Alpha und Bravo instand und haltet den Uplink. Alpha öffnet Aufklärung und Nachschub, Bravo Sperrfeuer. Nach Zielerfüllung entscheidet der Trupp über die Extraktion.',
  world: BODENBRUCH_WORLD,
  objectives: [
    relayObjective({ id: 'alpha', label: 'Relaisstation Alpha', center: ALPHA, world: BODENBRUCH_WORLD, mode: 'defend', grants: ['recon', 'supply'] }),
    relayObjective({ id: 'bravo', label: 'Relaisstation Bravo', center: BRAVO, world: BODENBRUCH_WORLD, mode: 'activate', grants: ['barrage'],
      requires: 'alpha' }),
    { id: 'nests', kind: 'destroy-nests', label: 'Schwarmnester zerstören', count: 1 },
  ],
};

export const WORLD_REGISTRY: ReadonlyMap<string, WorldDefinition> = new Map([[BODENBRUCH_WORLD.id, BODENBRUCH_WORLD]]);
export const MISSION_REGISTRY: ReadonlyMap<string, MissionDefinition> = new Map([[BODENBRUCH.id, BODENBRUCH]]);
export const BODENBRUCH_ROOM = 'bodenbruch';
