import type { PositionXZ } from '../config/movement.ts';
import type { CombatTelemetry } from './messages.ts';
import type { TimeOfDay } from '../world/PlanetWeather.ts';
import type { MissionPlan } from './missionPlan.ts';
import type { ResourceAmounts, SampleAmounts } from '../definitions/resources.ts';
import type { PickupSnapshot } from '../world/PointsOfInterest.ts';
import { MISSION_REGISTRY } from '../definitions/missions.ts';
import type {
  CarryItemSnapshot, GrowthSnapshot, ObjectiveGrant, StructureSnapshot, SupportSnapshot, TaskSnapshot,
} from '../definitions/objectiveStages.ts';
import { BALANCE } from '../balance/defaults.ts';
import type { EffectiveMobility } from '../balance/resolver.ts';

export type MissionState = 'CARRIER_HUB' | 'MISSION_SELECTION' | 'BOARDING' | 'DEPLOYMENT' |
  'ACTIVE_MISSION' | 'OBJECTIVES_COMPLETED' | 'EXTRACTION_AVAILABLE' | 'EXTRACTION_IN_PROGRESS' |
  'MISSION_RESULTS' | 'RETURN_TO_CARRIER';

export type DeploymentPhase = 'DOCKED' | 'BOARDING' | 'LOCKED' | 'DROPPING' | 'ATMOSPHERIC_ENTRY' |
  'BRAKING' | 'TOUCHDOWN' | 'DEPLOYED';

export type ExtractionMethod = 'albatross' | 'balloon';
export type ThrusterState = 'INTACT' | 'DAMAGED' | 'DESTROYED';

export interface OperatorStatus {
  id: string;
  connected: boolean;
  participating: boolean;
  boarded: boolean;
  ready: boolean;
  endVote: boolean;
}

export interface AlbatrossSnapshot extends PositionXZ {
  id: string;
  hullHealth: number;
  maxHullHealth: number;
  /** DEPARTED: the Albatross took off without anyone aboard and is gone for the rest of the mission. */
  lifecycleState: 'OPERATIONAL' | 'DAMAGED' | 'DISABLED' | 'DESTROYED' | 'DEPARTED';
  extractionAvailable: boolean;
  thrusters: { health: number; maxHealth: number; state: ThrusterState; lastHitAt: number }[];
  lastHitAt: number;
  /** Resupply containers mounted on the hull. Optional for older servers. */
  supply?: SupplyContainerSnapshot[];
}

export interface SupplyContainerSnapshot extends PositionXZ {
  id: string;
  side: 'left' | 'right';
  serial: string;
  charges: number;
  maxCharges: number;
  health: number;
  maxHealth: number;
  /** READY: usable. EMPTY: no charges left. OFFLINE: vehicle state forbids use. DESTROYED: container destroyed. */
  state: 'READY' | 'EMPTY' | 'OFFLINE' | 'DESTROYED';
  lastUsedAt: number;
  lastHitAt: number;
}

export interface ConvictSnapshot extends PositionXZ {
  id: string;
  slot: number;
  hp: number;
  maxHp: number;
  yaw: number;
  equipmentId: string;
  weaponId: string;
  team: 'carrier';
  state: 'ABOARD' | 'MOVING' | 'DEFENDING' | 'FIRING' | 'DEAD';
  lastHitAt: number;
  reloadUntil: number;
}

export interface ExtractionSnapshot extends PositionXZ {
  method: ExtractionMethod;
  phase: 'COUNTDOWN' | 'APPROACH' | 'LIFT';
  startedAt: number;
  phaseAt: number;
  endsAt: number;
  /** Balloon: operators on the line. Albatross: operators inside the cabin (live during the countdown, fixed at liftoff). */
  securedIds: string[];
  anchorOperatorId?: string;
  radius: number;
  /** Albatross: tick of the last call ("Go, go, go!") that extended the countdown because the squad was not complete. */
  lastCallAt?: number;
}

export interface MissionSelection {
  planetId: string;
  missionId: string;
  difficultyId: string;
}

export interface MissionGenerationSelection extends MissionSelection {
  templateId?: string;
  timeOfDay?: TimeOfDay;
  seed?: number;
  worldSeed?: number;
}

export interface MissionFallback { seed: number; reason: string }

export type MissionAction = 'ready' | 'balloon' | 'secure' | 'albatross' | 'return-vote';

/** Squad waypoint ("Markierung") an operator places in the field. One per operator, validated and expired by the server. */
export interface MissionPing extends PositionXZ {
  operatorId: string;
  /** Server tick of the placement; a new placement on the same operator gets a new tick. */
  at: number;
  /** Tick from which the ping is no longer shown. */
  until: number;
}
/** Client request on `mission-ping`: a position, or `null` to remove the own ping. */
export type MissionPingRequest = PositionXZ | null;
export const MISSION_PING = {
  /** Seconds a ping stays visible. */
  lifetime: 20,
  /** Minimum seconds between two placements of the same operator. */
  cooldown: 1.2,
  /** Pinging this close to the own ping removes it instead of placing a new one. */
  toggleRadius: 4,
  /** Furthest distance the client looks for a target point along the view. */
  range: 300,
} as const;

export const isCarrierScene = (state: MissionState, phase: DeploymentPhase): boolean =>
  state === 'CARRIER_HUB' || state === 'MISSION_SELECTION' || state === 'BOARDING' ||
  (state === 'DEPLOYMENT' && phase !== 'TOUCHDOWN');

export type PatrolState = 'PATROLLING' | 'SUSPICIOUS' | 'INVESTIGATING' | 'ALERTED' |
  'CALLING_REINFORCEMENTS' | 'ENGAGING' | 'SEARCHING' | 'RETURNING' | 'ELIMINATED';

export type NestState = 'EMERGING' | 'ACTIVE' | 'DAMAGED' | 'DESTROYING' | 'DESTROYED';
export type ObjectiveState = 'locked' | 'available' | 'defending' | 'complete' | 'failed' | 'cancelled';
export interface ObjectiveSnapshot {
  id: string;
  state: ObjectiveState;
  progress: number;
  completeAt: number;
  /** Gestufte Ziele: Index der laufenden Stufe (frühere sind erfüllt, spätere gesperrt) und ihre Teilaufgaben. */
  stage?: number;
  tasks?: TaskSnapshot[];
}
/** Wachstumsstufe eines Nests (8.4C). Fehlt sie im Snapshot (ältere Server), ist es ein Hügel. */
export type NestStage = 'seed' | 'mound' | 'burrow';

export interface NestSnapshot extends PositionXZ {
  id: number;
  stage?: NestStage;
  /** Zahl der Brutschlünde (Austritte) dieser Stufe. Fehlt: 3. */
  exits?: number;
  /** Offene Brutschlünde als Bitmaske (Schwachstellen, 8.4C). */
  vents?: number;
  /** 1: Schrei bei 2/3 der Lebenspunkte. 2: Säure und aufgerissene Hülle ab 1/3. */
  phase?: number;
  /** Tick der nächsten Wachstumsstufe (0: keine). */
  growsAt?: number;
  rotation: number;
  hp: number;
  maxHp: number;
  state: NestState;
  breachId: number;
  startedAt: number;
  opensAt: number;
  destroyedAt: number;
  lastHitAt: number;
  lastSpawnAt: number;
  exit: number;
}

/**
 * Nest als Organismus (8.4C, docs/NESTANATOMIE.md). Werte vorläufig; sie wandern nach den Spieltests in `structures.json`.
 */
export const NEST_STAGES: Readonly<Record<NestStage, { readonly displayName: string; readonly health: number; readonly exits: number;
  readonly threat: number; readonly scale: number; readonly next?: NestStage }>> = {
  seed: { displayName: 'Keim', health: .4, exits: 1, threat: .6, scale: .55, next: 'mound' },
  mound: { displayName: 'Hügel', health: 1, exits: 3, threat: 1, scale: 1, next: 'burrow' },
  burrow: { displayName: 'Bau', health: 1.8, exits: 4, threat: 1.6, scale: 1.35 },
};

export const NEST_ANATOMY = {
  /** Wachstum: Sekunden je Stufe, auf allen Schwierigkeitsstufen gleich (Entscheidung 28.11.2026). */
  growthSeconds: 90,
  /** Ein Brutschlund öffnet sich so lange vor einem Spawn und bleibt danach so lange offen. */
  ventLeadSeconds: 1.5,
  ventHoldSeconds: 1,
  /** Treffer in einen offenen Schlund (innerhalb des Winkels um seine Richtung) zählen dreifach. */
  ventMultiplier: 3,
  ventArcDegrees: 40,
  /** Eine Granate, die an einem offenen Schlund detoniert, kostet zusätzlich diesen Anteil der Lebenspunkte. */
  ventGrenadeShare: .4,
  ventGrenadeReach: 1.8,
  /** Ab 1/3 ist die Hülle aufgerissen und das Herz liegt frei: alle Treffer zählen 1,5-fach. */
  heartMultiplier: 1.5,
  screamAt: 2 / 3,
  acidAt: 1 / 3,
  /** Schrei: alarmiert Gruppen in diesem Umkreis und lässt Jäger schlüpfen (auf Leicht Schaben). */
  screamRadius: 60,
  screamHunters: 2,
  /** Säure: Fläche um das Nest mit Schaden je Sekunde für Operator. */
  acidRadius: 6,
  acidSeconds: 12,
  acidDps: 8,
  /** Kollaps: Gegner im Umkreis greifen für diese Zeit nicht an (Schock). Im Rest liegen Gewebeproben. */
  shockRadius: 25,
  shockSeconds: 4,
  tissue: [2, 5] as const,
  /**
   * Kriechgeflecht um einen Bau: Operator darauf gehen langsamer, und ihre Schritte melden sich wie Waffenlärm an die
   * Wahrnehmung des Schwarms (nicht geduckt, alle `creepNoiseSeconds`, Hörweite `creepNoiseRadius`).
   */
  creepRadius: 9,
  creepSpeedFactor: .9,
  creepNoiseSeconds: 1,
  creepNoiseRadius: 36,
  /** Ab dieser Strecke je Prüfung zählt ein Operator als gehend (Meter). */
  creepNoiseStep: .6,
} as const;

/** Fläche mit Kriechgeflecht (Kreis um einen lebenden Bau). */
export interface CreepZone extends PositionXZ { readonly radius: number }

/**
 * Kriechgeflecht aus den Nestern. Server (aus den aktiven Nestern) und Client-Prediction (aus dem Snapshot) rechnen
 * dieselben Flächen: Ein lebender Bau trägt Geflecht, ein Nest im Einsturz nicht mehr.
 */
export function creepZones(nests: Iterable<Pick<NestSnapshot, 'x' | 'z' | 'stage' | 'state'>>): CreepZone[] {
  const zones: CreepZone[] = [];
  for (const nest of nests) {
    if (nest.stage !== 'burrow' || (nest.state !== 'ACTIVE' && nest.state !== 'DAMAGED')) continue;
    zones.push({ x: nest.x, z: nest.z, radius: NEST_ANATOMY.creepRadius });
  }
  return zones;
}

export const onCreep = (zones: readonly CreepZone[], { x, z }: PositionXZ): boolean =>
  zones.some((zone) => (x - zone.x) ** 2 + (z - zone.z) ** 2 <= zone.radius ** 2);

const crept = new WeakMap<EffectiveMobility, EffectiveMobility>();

/** Beweglichkeit auf Kriechgeflecht: Gehen und Sprint um `creepSpeedFactor` langsamer (Server und Prediction). */
export function creepMobility(mobility: EffectiveMobility): EffectiveMobility {
  let result = crept.get(mobility);
  if (!result) {
    const factor = NEST_ANATOMY.creepSpeedFactor;
    result = { ...mobility, walkSpeed: mobility.walkSpeed * factor, sprintSpeed: mobility.sprintSpeed * factor };
    crept.set(mobility, result);
  }
  return result;
}

export interface HazardSnapshot extends PositionXZ {
  readonly kind: 'acid';
  readonly radius: number;
  readonly startedAt: number;
  readonly until: number;
}

// Nest geometry and timing aliases. Values live in `balance/data/structures.json`.
export const NEST_RADIUS = BALANCE.primaryNest.hitRadius;
export const NEST_HIT_HEIGHT = BALANCE.primaryNest.hitHeight;
export const NEST_EXIT_RADIUS = BALANCE.primaryNest.exitRadius;
export const NEST_EXITS = BALANCE.primaryNest.exits;
export const NEST_COLLAPSE_TICKS = BALANCE.primaryNest.collapseTicks;

export interface AlarmSnapshot { groupId: number; enemyId: number; startedAt: number; endsAt: number }
export interface MissionResult {
  id: string;
  missionInstanceId: string;
  missionId: string;
  difficultyId: string;
  /** Balance configuration hash the run was simulated with. */
  balanceHash?: string;
  primaryObjectivesCompleted: boolean;
  extractionAttempted: boolean;
  extractionSucceeded: boolean;
  extractionMethod: ExtractionMethod | 'none';
  extractedOperatorIds: string[];
  convictsDeployed: number;
  convictsSurvived: number;
  albatrossSurvived: boolean;
  baseExperience: number;
  extractionBonusExperience: number;
  rewards: { operatorId: string; baseExperience: number; extractionBonusExperience: number; totalExperience: number; kills?: number;
    /** Ressourcen für diesen Teilnehmer vor Anwendung der Obergrenzen (SKR, Marken, extrahierte Proben). */
    resources?: ResourceAmounts }[];
  /** Vom Trupp extrahierte Proben und Artefakte. Sie gelten für jeden Teilnehmer der verriegelten Liste. */
  samples?: SampleAmounts;
  /** Am Boden gefundene Einsatzmarken; sie gelten sofort für den ganzen Trupp. */
  marksFound?: number;
  /** Anzeigename des Auftrags (generierter Plan oder feste Mission). */
  missionName?: string;
  planetId?: string;
  /** Generated contract that this result settles. */
  procedural?: { planId: string; planetId: string; seed: number; templateId: string; generatorVersion: number; world?: MissionPlan['world'] };
  fallback?: MissionFallback;
  outcome?: 'extracted' | 'team-lost' | 'objective-unavailable';
  durationTicks?: number;
  objectives?: (ObjectiveSnapshot & { optional: boolean })[];
  /** Aggregated combat telemetry of the run (playtest evaluation). */
  combat?: CombatTelemetry;
}

export type HordeDirectorState = 'CALM' | 'BUILDUP' | 'ASSAULT' | 'PEAK' | 'RECOVERY';
export type HordeWaveEndReason = 'completed' | 'partial' | 'blocked' | 'pressure' | 'defense' | 'resupply' |
  'reinforcement' | 'nest-destroyed' | 'team-unavailable' | 'mission-phase' | 'mission-ended';

export interface HordeDirectorSnapshot {
  state: HordeDirectorState;
  stateAt: number;
  waveId?: number;
}

export interface HordeDirectorMetrics extends HordeDirectorSnapshot {
  pressure: number;
  nearby: number;
  attacking: number;
  living: number;
  scale: number;
  budget: number;
  remaining: number;
  reserved: number;
  queuedGroups: number;
  cap: number;
  hold?: HordeWaveEndReason;
  lastSpawnRegion?: string;
  lastRegion?: string;
  lastCandidate?: PositionXZ;
  lastResult?: string;
  checksPerSecond: number;
  waveChecksPerSecond: number;
  failures: number;
  throttled: boolean;
  updateMs: number;
  validationMs: number;
  initializationMs: number;
}

export interface MissionSnapshot {
  tick: number;
  missionId: string;
  difficultyId: string;
  /** Balance configuration of the current run (carrier: default difficulty). Optional for older servers. */
  balance?: { release: string; hash: string };
  state: MissionState;
  instanceId?: string;
  atmosphereVersion?: number;
  selection?: MissionSelection;
  /** Plan content is sent separately and joined to this reference by the client. */
  planId?: string;
  plan?: MissionPlan;
  fallback?: MissionFallback;
  operators: OperatorStatus[];
  phase: DeploymentPhase;
  phaseAt: number;
  phaseUntil: number;
  boardingUntil: number;
  primaryObjectivesCompleted: boolean;
  albatross?: AlbatrossSnapshot;
  convicts: ConvictSnapshot[];
  extraction?: ExtractionSnapshot;
  resultUntil: number;
  objectives: ObjectiveSnapshot[];
  result?: MissionResult;
  threat: number;
  encounter?: HordeDirectorSnapshot;
  nests: NestSnapshot[];
  alarms: AlarmSnapshot[];
  groups: number;
  activeNests: number;
  activeBreaches: number;
  breachCount: number;
  nestsDestroyed: number;
  debug: boolean;
  /** Aufnehmbare Gegenstände an den Points of Interest (nur im Einsatz). */
  pickups?: PickupSnapshot[];
  /** Getragene Proben: Truppenlimit, Summe des Trupps und je Operator. */
  samples?: { limits: Required<SampleAmounts>; team: Required<SampleAmounts>; carried: Record<string, SampleAmounts> };
  /** Squad waypoints (only in the field). Absent from older servers. */
  pings?: MissionPing[];
  /** Missionsstrukturen gestufter Ziele (nur im Einsatz, nur wenn die Mission welche hat). */
  structures?: StructureSnapshot[];
  /** Tragegegenstände am Boden und in den Händen der Operator (nur im Einsatz, nur wenn es welche gibt). */
  carryItems?: CarryItemSnapshot[];
  /** Wucherungen des Schwarms an Strukturen (nur wenn es welche gibt). */
  growths?: GrowthSnapshot[];
  /** Funkfenster: Abrufe, laufende Unterstützung und aufgeklärte Gebiete (nur wenn es etwas gibt). */
  support?: SupportSnapshot;
  /** Gefahrenflächen wie die Säure eines verwundeten Nests (8.4C, nur wenn es welche gibt). */
  hazards?: HazardSnapshot[];
}

export function missionObjectives(snapshot: MissionSnapshot) {
  return snapshot.plan?.objectives.map(({ definition }) => definition) ??
    MISSION_REGISTRY.get(snapshot.missionId)?.objectives ?? [];
}

interface MissionEventData {
  MissionStarted: { missionId: string; difficultyId: string; balanceHash?: string };
  ObjectiveUpdated: ObjectiveSnapshot;
  /** Ein gestuftes Ziel beginnt eine Stufe (Index in `stages`). */
  ObjectiveStageStarted: { objectiveId: string; stage: number };
  StructureDisabled: { structureId: string };
  StructureRepaired: { structureId: string; operatorId: string; hp: number };
  CarryItemDelivered: { itemId: string; objectiveId: string; taskId: string; operatorId: string };
  SwarmGrowthDestroyed: { growthId: number; position: PositionXZ; shooter?: string };
  /** Funkfenster eines erfüllten Ziels. */
  SupportGranted: { objectiveId: string; grants: readonly ObjectiveGrant[] };
  SupportCalled: { callId: number; kind: import('../definitions/tactical.ts').TacticalId; operatorId: string; position: PositionXZ; arrivesAt: number };
  SupportArrived: { callId: number; kind: import('../definitions/tactical.ts').TacticalId; position: PositionXZ };
  PatrolAlerted: { groupId: number };
  ReinforcementCallStarted: AlarmSnapshot;
  ReinforcementCallInterrupted: { groupId: number; reason: 'caller-killed' | 'channel-unavailable' | 'mission-ended' };
  ReinforcementCallCompleted: { groupId: number; breachId?: number; boostedNestId?: number };
  SwarmBreachStarted: { id: number; nestId: number; position: PositionXZ; opensAt: number };
  SwarmNestCreated: { nestId: number; breachId: number };
  SwarmNestDamaged: { nestId: number; hp: number; shooter: string };
  SwarmNestDestroyed: { nestId: number; shooter?: string; position?: PositionXZ; stage?: NestStage };
  /** Ein Nest wächst in die nächste Stufe. */
  SwarmNestGrew: { nestId: number; stage: NestStage };
  /** Ein Nest schreit (phase 1) oder sondert Säure ab und reißt auf (phase 2). */
  SwarmNestPhase: { nestId: number; phase: 1 | 2; position: PositionXZ };
  AlbatrossTouchdown: { entityId: string; position: PositionXZ };
  AlbatrossDamaged: { entityId: string; thruster?: number; amount: number };
  ExtractionBeaconActivated: { position: PositionXZ };
  ExtractionAvailable: Record<never, never>;
  ExtractionStarted: { method: ExtractionMethod; arrivalAt: number };
  /**
   * An Albatross start ended without anyone extracted: `grounded` = every thruster (or the hull) destroyed before liftoff,
   * `departed` = nobody aboard after the last call, the ship left empty and is gone.
   */
  ExtractionCancelled: { method: ExtractionMethod; reason: 'grounded' | 'departed' };
  /** The Albatross countdown ran out with living operators outside the cabin: one extension of `ALBATROSS.lastCallTicks`. */
  ExtractionLastCall: { method: ExtractionMethod; missing: number; departsAt: number };
  HordeWaveStarted: { waveId: number; budget: number };
  HordeWaveEnded: { waveId: number; spawned: number; reason: HordeWaveEndReason };
  MissionCompleted: { result: MissionResult };
}

export type MissionEvent = {
  [K in keyof MissionEventData]: { type: K; tick: number } & MissionEventData[K]
}[keyof MissionEventData] & { sequence?: number; instanceId?: string };

export type MissionDebugAction = 'patrol' | 'alert' | 'breach' | 'nest' | 'destroy-nest' | 'objectives' | 'objective-stage' |
  'carrier' | 'board' | 'deploy' | 'land' | 'damage-thruster' | 'destroy-albatross' |
  'balloon' | 'fighter' | 'takeoff' | 'destroy-supply' | 'horde-wave' | `weather:${string}` | `time:${string}`;
