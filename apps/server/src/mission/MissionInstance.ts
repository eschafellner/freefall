import { randomInt, randomUUID } from 'node:crypto';
import {
  ALBATROSS, BALANCE, BOARDING_TICKS, allowsPostureAction, CARRIER_CONSOLE, CARRIER_SHIP, CARRIER_SPAWN, CARRIER_WORLD, DEPLOYMENT_PHASES,
  WEATHER_VERSION, isTimeOfDay, planetWeather, MISSION_REWARDS, NET, SAMPLE_IDS, missionResourceReward, sampleLimits, spawnPoiLoot, groundHeight, isWorldSeed, PLANET_REGISTRY, PROCEDURAL_CONTRACT_ID, RESULT_TICKS,
  MISSION_PING, MULE, NEST_ANATOMY, NEST_RADIUS, NEST_STAGES, REINFORCEMENT, SUPPORT, TACTICAL, ENEMY_ARCHETYPES, insideMule, muleSupplyId, canSecureExtraction, creepZones, onCreep, distanceSquared, inAlbatross, isCarrierScene, isOperatorGrounded, isOptionalObjective, landingShip, missionGround, newPosture, resolveMissionBalance,
} from '@freefall/shared';
import type {
  BalanceRegistry, DeploymentPhase, Obstacle, EffectiveGrenade, GrenadeState, MissionBalance, MissionDefinition, MissionEvent, MissionResult,
  DartState, HazardSnapshot, MissionFallback, MissionGenerationSelection, MissionPing, PlayerInput, SupportCallSnapshot, MissionSelection, TacticalState, MissionSnapshot, MissionState, PositionXZ, SampleAmounts, SampleId, ShotEvent, WorldDefinition,
} from '@freefall/shared';
import { Battlefield, seededRandom } from '../simulation/Battlefield.ts';
import { cancelEquipment, clearMoves, refillPlayer, reloading, respawnPlayer } from '../simulation/Player.ts';
import type { SimPlayer } from '../simulation/Player.ts';
import { structureBlastDamage } from '../systems/grenades.ts';
import type { AllyTarget, MeleeObject } from '../systems/combat.ts';
import { damageEnemy, damagePlayer, interruptReload } from '../systems/combat.ts';
import type { ResupplyHooks } from '../systems/equipment.ts';
import { Albatross } from './Albatross.ts';
import { ResupplySystem } from './Resupply.ts';
import { PickupSystem } from './Pickups.ts';
import { Convicts } from './Convicts.ts';
import { EncounterDirector } from './EncounterDirector.ts';
import { ExtractionSystem } from './ExtractionSystem.ts';
import { MissionAtmosphere } from './MissionAtmosphere.ts';
import { MissionTelemetry } from './MissionTelemetry.ts';
import { ObjectiveManager } from './ObjectiveManager.ts';
import { MissionStructures } from './MissionStructures.ts';
import { CarrySystem } from './CarryItems.ts';
import { MissionTargets, SwarmGrowths } from './SwarmGrowths.ts';
import { SupportSystem } from './Support.ts';
import { ResupplyRouter } from './Mule.ts';
import { TacticalSystem } from './Tactical.ts';
import { isMissionSeed, missionGenerator } from './MissionGenerator.ts';
import type { GenerationResult } from './MissionGenerator.ts';
import { landingOperatorPosition } from './MissionLocations.ts';

const DEFAULT_DIFFICULTY = 'normal';
/** Enemies within this range of the landed Albatross consider the ship and the convicts as targets. */
const SHIP_RANGE = 36;
/** A thruster raider keeps raiding until its operator target is this much closer than the nearest intact pod. */
const RAID_HYSTERESIS = 1.4;
/**
 * Range in which vehicle castes (Durchbruchskäfer) go for an exposed mission structure (running uplink). Other castes
 * leave structures alone: the uplink noise draws them to the site, where they fight the squad.
 */
const STRUCTURE_RANGE = 30;

const transitions: Readonly<Record<MissionState, readonly MissionState[]>> = {
  CARRIER_HUB: ['MISSION_SELECTION'],
  MISSION_SELECTION: ['BOARDING'],
  BOARDING: ['DEPLOYMENT', 'CARRIER_HUB'],
  DEPLOYMENT: ['ACTIVE_MISSION', 'MISSION_RESULTS'],
  ACTIVE_MISSION: ['OBJECTIVES_COMPLETED', 'MISSION_RESULTS'],
  OBJECTIVES_COMPLETED: ['EXTRACTION_AVAILABLE', 'MISSION_RESULTS'],
  EXTRACTION_AVAILABLE: ['EXTRACTION_IN_PROGRESS', 'MISSION_RESULTS'],
  EXTRACTION_IN_PROGRESS: ['EXTRACTION_AVAILABLE', 'MISSION_RESULTS'],
  MISSION_RESULTS: ['RETURN_TO_CARRIER'],
  RETURN_TO_CARRIER: ['CARRIER_HUB'],
};

export class MissionInstance extends Battlefield {
  flowRevision = 0;
  private stateValue: MissionState = 'CARRIER_HUB';
  private selection?: MissionSelection;
  private generated?: Extract<GenerationResult, { status: 'generated' }>;
  private fallback?: MissionFallback;
  private startedAt = 0;
  captureMissionTelemetry = false;
  private telemetry?: MissionTelemetry;
  objectiveUpdateMs = 0;
  atmosphereUpdateMs = 0;
  private weather?: MissionAtmosphere;
  get atmosphere() { return this.weather?.state; }
  private instanceId?: string;
  private presentationSequence = 0;
  private result?: MissionResult;
  private resultUntil = 0;
  private returnUntil = 0;
  private phase: DeploymentPhase = 'DOCKED';
  private phaseIndex = -1;
  private phaseAt = 0;
  private phaseUntil = 0;
  private boardingUntil = 0;
  private primaryCompleted = false;
  private readonly disconnected = new Set<string>();
  protected override readonly targetPlayers: (SimPlayer | undefined)[] = [];
  private readonly secondaryCheckedAt = new Uint32Array(this.horde.id.length);
  private readonly secondaryTargets: (MeleeObject | undefined)[] = [];
  /** Horde id of each enemy that raids the thrusters during the takeoff countdown instead of its operator target (0: none). */
  private readonly raiders = new Uint32Array(this.horde.id.length);
  private readonly ready = new Set<string>();
  private readonly returnVotes = new Set<string>();
  private readonly roster = new Set<string>();
  /** Squad waypoints, one per operator, and the earliest tick each operator may place the next one. */
  private readonly pings = new Map<string, MissionPing>();
  private readonly nextPing = new Map<string, number>();
  /** Beute der Points of Interest und getragene Proben (ab dem Einsatzstart). */
  private pickups?: PickupSystem;
  private pickupRevision = 0;
  private albatross?: Albatross;
  private convicts?: Convicts;
  private supply?: ResupplySystem;
  /** Interaction feedback per operator, drained by the room (`mission-feedback`). */
  private feedback: { id: string; code: string }[] = [];
  private extraction = new ExtractionSystem();
  private readonly lastInteraction = new WeakMap<SimPlayer, number>();
  private readonly staticSurface: WorldDefinition;
  private generatedSurface?: WorldDefinition;
  /** Once the Albatross has left, its hull and pods no longer collide (the enemy route planner keeps its baked grid). */
  private get surface(): WorldDefinition {
    const base = this.albatross?.departed ? this.definition.world : this.generatedSurface ?? this.staticSurface;
    // Gelandete MULE-Container sind Deckung wie jedes Hindernis (die Routenplanung der Gegner behält ihr Raster).
    const extra = this.support?.depot.obstacles;
    if (!extra?.length) return base;
    const cache = this.surfaceCache;
    if (cache?.base === base && cache.extra === extra) return cache.surface;
    const surface = { ...base, obstacles: [...base.obstacles, ...extra] };
    this.surfaceCache = { base, extra, surface };
    return surface;
  }
  private surfaceCache?: { base: WorldDefinition; extra: readonly Obstacle[]; surface: WorldDefinition };
  /** Zugewiesener Landepunkt jedes fallenden Operators (Verstärkung); gelenkt wird höchstens `steerRadius` davon weg. */
  private readonly dropAnchors = new Map<string, PositionXZ>();
  private readonly resupplyRouter = new ResupplyRouter(() => this.supply, () => this.support.depot, () => this.tick, this.combatEvents,
    () => this.balance.resupply.interactionTicks);
  private readonly waveRandom: () => number;
  private readonly objectiveSeed: number;
  private objectives: ObjectiveManager;
  /** Strukturen und Tragegegenstände gestufter Ziele (8.4A), neu je Auswahl und Einsatz. */
  private structures!: MissionStructures;
  private carry = new CarrySystem();
  private carryRevision = 0;
  /** Wucherungen (Schwarmbefall) und Unterstützung über Funk (8.4B). */
  private growths!: SwarmGrowths;
  private support!: SupportSystem;
  private supportRevision = 0;
  /** Taktikausrüstung: Eingabefeld, OBD-7, Pfeile und eigene Cooldowns (neu je Einsatz). */
  private tactical!: TacticalSystem;
  /** Horde id of each vehicle-target caste that raids an exposed structure instead of its operator (0: none). */
  private readonly structureRaiders = new Uint32Array(this.horde.id.length);
  private pendingEvents: MissionEvent[] = [];
  /** Balance shown in the carrier before a run starts (default difficulty). */
  private readonly lobbyBalance: MissionBalance;
  /** Fixed balance snapshot of the current run. Set once at mission start, cleared on return to the carrier. */
  private missionBalance?: MissionBalance;
  director: EncounterDirector;

  private readonly baseDefinition: MissionDefinition;
  get definition(): MissionDefinition { return this.generated?.definition ?? this.baseDefinition; }
  get plan() { return this.generated?.plan; }

  constructor(seed: number, definition: MissionDefinition, registry: BalanceRegistry = BALANCE) {
    super(seed, definition.world, registry);
    this.waveRandom = seededRandom(~seed);
    this.objectiveSeed = seed;
    this.baseDefinition = definition;
    this.lobbyBalance = resolveMissionBalance(registry, DEFAULT_DIFFICULTY);
    this.staticSurface = missionGround(definition.world);
    this.objectives = this.createObjectives();
    this.director = this.createDirector();
    this.combatTargets = this.missionTargets();
    this.destination = (slot, output) => {
      const target = this.targetPlayers[this.horde.target[slot]]?.hp ? undefined : this.secondaryTarget?.(slot);
      if (!target) return this.director.patrols.destination(this.targetPlayers, slot, output);
      output.x = target.x;
      output.z = target.z;
      return 1;
    };
    this.fallbackDestination = (slot, output) => this.secondaryTarget?.(slot)
      ? this.director.patrols.destination(this.targetPlayers, slot, output) : 0;
    this.secondaryTarget = (slot) => {
      if (this.secondaryCheckedAt[slot] !== this.tick) {
        this.secondaryCheckedAt[slot] = this.tick;
        this.secondaryTargets[slot] = this.findSecondary(slot);
      }
      return this.secondaryTargets[slot];
    };
  }

  /**
   * Ziele des aktuellen Auftrags mit ihren Strukturen und Tragegegenständen. Der Zufallsstrom der Ziele leitet sich aus
   * dem Raumseed ab und ist von allen anderen Strömen getrennt, damit Missionen ohne gestufte Ziele unverändert laufen.
   */
  private createObjectives(): ObjectiveManager {
    const objectives = this.definition.objectives;
    this.structures = new MissionStructures(objectives.flatMap((objective) => objective.kind === 'staged' ? objective.structures ?? [] : []), this.emit);
    this.carry = new CarrySystem();
    this.carryRevision = 0;
    this.growths = new SwarmGrowths(this.emit, this.surface);
    this.growths.onDestroyed = (id, tick) => this.objectives.growthDestroyed(id, tick);
    this.support = new SupportSystem(this.emit, this.objectiveSeed ^ 0x5a990);
    this.tactical = new TacticalSystem({
      horde: this.horde, context: this.combat,
      world: () => this.surface, targets: () => this.combatTargets, support: () => this.support,
      movement: () => this.movementBalance, feedback: (id, code) => { this.feedback.push({ id, code }); },
      events: () => this.combatEvents, interruptReload: (player) => interruptReload(player, this.tick, this.combat),
      fallen: () => this.fallen(), begin: (call, tick) => { if (call.kind === 'reinforcement') this.reinforce(call, tick); },
    });
    this.dropAnchors.clear();
    this.objectiveNests = new Map();
    this.supportRevision = 0;
    return new ObjectiveManager(objectives, this.emit, {
      feedback: (id, code) => { this.feedback.push({ id, code }); },
      random: seededRandom(this.objectiveSeed ^ 0x51a6e),
      structures: this.structures, carry: this.carry, growths: this.growths, difficultyLevel: this.difficulty.level,
      grant: (grants, objective, tick) => this.support.grant(grants, objective, objective.id, tick),
      emerge: (position, tick) => {
        if (!this.simulatesCombat) return false;
        this.objectiveNests.set(this.director.emerge(position, tick).id, position);
        return true;
      },
    });
  }

  /** Säure: alle halbe Sekunde Schaden für Operator in der Fläche; abgelaufene Flächen verschwinden. */
  private updateHazards(living: readonly SimPlayer[]): void {
    const before = this.hazards.length;
    this.hazards = this.hazards.filter(({ until }) => until > this.tick);
    if (this.hazards.length !== before) this.flowRevision++;
    if (this.tick % (NET.tickHz / 2) !== 0) return;
    for (const hazard of this.hazards) for (const player of living) {
      if (distanceSquared(player, hazard) <= hazard.radius ** 2) damagePlayer(player, NEST_ANATOMY.acidDps / 2, this.tick, false, this.combat);
    }
  }

  /** Trefferziele: Nester, bei Missionen mit Wucherungen zusammen mit diesen. */
  private missionTargets() {
    const growths = this.definition.objectives.some((objective) => objective.kind === 'staged' &&
      objective.stages.some(({ tasks }) => tasks.some((task) => task.kind === 'destroy' && task.growths?.length)));
    return growths ? new MissionTargets(this.director.nests, this.growths) : this.director.nests;
  }

  private readonly emit = (event: MissionEvent): void => {
    this.telemetry?.event(event);
    this.pendingEvents.push({ ...event, instanceId: this.instanceId, sequence: ++this.presentationSequence });
    if (!this.simulatesCombat) return;
    if (event.type === 'SwarmNestPhase') this.nestPhase(event.nestId, event.phase, event.position, event.tick);
    if (event.type !== 'SwarmNestDestroyed') return;
    if (event.position) this.nestCollapsed(event.nestId, event.position, event.tick);
    const initial = this.director.initialNests.get(event.nestId) ?? this.objectiveNests.get(event.nestId);
    if (initial) this.objectives.nestDestroyed(initial, event.tick);
  };

  /** Gefahrenflächen (Säure verwundeter Nester, 8.4C). */
  private hazards: HazardSnapshot[] = [];
  /** Nester, die eine Zielstufe aufbrechen ließ (Unterhöhlt), mit der Position aus der Zieldefinition. */
  private objectiveNests = new Map<number, PositionXZ>();
  /** Letzte Prüfung der Schritte auf Kriechgeflecht je Operator (Position). */
  private readonly creepSteps = new Map<string, PositionXZ>();

  /**
   * Kriechgeflecht (8.4C): Flächen um lebende Baue für die Bewegung im nächsten Tick, und Schritte darauf melden sich
   * einmal je `creepNoiseSeconds` wie Waffenlärm. Geduckt bleibt ein Operator unbemerkt.
   */
  private updateCreep(living: readonly SimPlayer[]): void {
    this.creep = creepZones(this.director.nests.active.values());
    if (!this.creep.length) {
      this.creepSteps.clear();
      return;
    }
    if (this.tick % Math.round(NEST_ANATOMY.creepNoiseSeconds * NET.tickHz) !== 0) return;
    for (const player of living) {
      const last = this.creepSteps.get(player.id);
      this.creepSteps.set(player.id, { x: player.x, z: player.z });
      if (!last || !onCreep(this.creep, player) || player.posture.current === 'CROUCHING' ||
          distanceSquared(last, player) < NEST_ANATOMY.creepNoiseStep ** 2) continue;
      this.director.patrols.reportNoise(player, 'creep', this.tick);
    }
  }

  /** Schrei bei 2/3, Säure ab 1/3 der Lebenspunkte eines Nests. */
  private nestPhase(nestId: number, phase: 1 | 2, position: PositionXZ, tick: number): void {
    if (phase === 1) this.director.nestScream(nestId, tick);
    else {
      this.hazards.push({ kind: 'acid', x: position.x, z: position.z, radius: NEST_ANATOMY.acidRadius, startedAt: tick,
        until: tick + Math.round(NEST_ANATOMY.acidSeconds * NET.tickHz) });
      this.flowRevision++;
    }
  }

  /**
   * Kollaps eines Nests: Gegner im Umkreis greifen für kurze Zeit nicht an (Schock), im Rest liegen Gewebeproben
   * (2–5, aus der Nest-ID, damit jeder Einsatz gleich abläuft).
   */
  private nestCollapsed(nestId: number, position: PositionXZ, tick: number): void {
    const horde = this.horde;
    const until = tick + Math.round(NEST_ANATOMY.shockSeconds * NET.tickHz);
    for (let i = 0; i < horde.count; i++) {
      const slot = horde.active[i];
      if ((horde.x[slot] - position.x) ** 2 + (horde.z[slot] - position.z) ** 2 <= NEST_ANATOMY.shockRadius ** 2) {
        horde.attackAt[slot] = Math.max(horde.attackAt[slot], until);
      }
    }
    if (!this.pickups) return;
    const [min, max] = NEST_ANATOMY.tissue;
    const count = min + nestId % (max - min + 1);
    for (let k = 0; k < count; k++) {
      // Feste Versätze im Kreis um den Rest (keine Winkelfunktionen: gleiche Lage in jeder Laufzeit).
      const offsets = [[3.6, 0], [0, 3.6], [-3.6, 0], [0, -3.6], [2.6, 2.6]];
      const [dx, dz] = offsets[k % offsets.length];
      this.pickups.add('tissue', { x: position.x + dx, z: position.z + dz });
    }
    if (this.pickups.revision !== this.pickupRevision) { this.pickupRevision = this.pickups.revision; this.flowRevision++; }
  }
  get state(): MissionState { return this.stateValue; }
  get difficulty() { return this.registry.difficulty(this.selection?.difficultyId ?? DEFAULT_DIFFICULTY); }
  /** Effective balance of the current run. Immutable for the whole mission, even if the registry is replaced. */
  get balance(): MissionBalance { return this.missionBalance ?? this.lobbyBalance; }
  protected override get groundNavigation() { return this.director.patrols.navigation; }
  /** Auf dem Carrier bis zum Abflug, also auch während des Boardings (Stationen am Deck bleiben erreichbar). */
  protected get loadoutChangeAllowed(): boolean {
    return this.state === 'CARRIER_HUB' || this.state === 'MISSION_SELECTION' || this.state === 'BOARDING';
  }

  get acceptsNewOperators(): boolean {
    return this.state === 'CARRIER_HUB' || this.state === 'MISSION_SELECTION' || this.state === 'BOARDING';
  }

  private createDirector(): EncounterDirector {
    const definition = this.definition;
    const world = this.surface;
    return new EncounterDirector({ ...definition, world }, this.horde, this.players, this.balance, this.random, this.waveRandom, this.emit);
  }

  private transition(next: MissionState): void {
    if (!transitions[this.state].includes(next)) throw new Error(`Illegal mission transition ${this.state} -> ${next}`);
    this.stateValue = next;
    this.flowRevision++;
  }

  private get connected(): SimPlayer[] {
    return this.players.filter((player): player is SimPlayer => !!player && !this.disconnected.has(player.id));
  }

  private player(id: string): SimPlayer | undefined {
    return this.disconnected.has(id) ? undefined : this.players.find((entry) => entry?.id === id);
  }

  private place(player: SimPlayer, x: number, z: number, yaw: number): void {
    player.life++;
    player.x = x; player.y = groundHeight(this.movementWorld, x, z); player.z = z; player.yaw = yaw;
    player.posture = newPosture(yaw);
    clearMoves(player);
  }

  private placeInCarrier(player: SimPlayer): void {
    this.place(player, player.slot * 2.5 - 3.75, CARRIER_SPAWN.z, CARRIER_SPAWN.facing);
  }

  private placeAtLanding(player: SimPlayer): void {
    const ship = this.albatross!.position;
    const { x, z } = landingOperatorPosition(ship, player.slot);
    this.place(player, x, z, Math.PI);
    player.protectedUntil = this.tick + this.registry.operator.landingProtectionSeconds * NET.tickHz;
  }

  addPlayer(id: string): SimPlayer {
    if (!this.acceptsNewOperators) throw new Error('Einsatz läuft');
    const player = super.addPlayer(id);
    this.placeInCarrier(player);
    return player;
  }

  disconnect(id: string): void {
    const player = this.player(id);
    if (!player) return;
    this.disconnected.add(id);
    if (this.telemetry && (this.state === 'DEPLOYMENT' || this.simulatesCombat)) this.telemetry.party.disconnects++;
    this.enemyCombat.interruptOperator(player, this.tick);
    cancelEquipment(player, this.tick);
    this.tactical.reset(player);
    player.reloadRequested = false;
    clearMoves(player);
    this.ready.delete(id);
    this.returnVotes.delete(id);
    if (this.pings.delete(id)) this.flowRevision++;
    if (player.carry) this.carry.drop(player);
    if (this.extraction.current?.phase !== 'LIFT') this.extraction.release(id);
  }

  reconnect(id: string): void {
    if (this.disconnected.delete(id) && this.telemetry && (this.state === 'DEPLOYMENT' || this.simulatesCombat)) {
      this.telemetry.party.reconnects++;
    }
  }

  override removePlayer(id: string): void {
    this.disconnect(id);
    this.disconnected.delete(id);
    super.removePlayer(id);
  }

  override receiveInput(id: string, payload: unknown): boolean {
    const player = this.player(id);
    // Im freien Fall zählt der Input nur für Blick und Lenken (`updateDrops`), Bewegung und Waffe ruhen.
    return !!player && (this.canMove(player) || this.dropping(player)) && super.receiveInput(id, payload);
  }

  select(id: string, payload: unknown, allowSeed = false): boolean {
    const player = this.player(id);
    if (!player || (this.state !== 'CARRIER_HUB' && this.state !== 'MISSION_SELECTION') ||
        distanceSquared(player, CARRIER_CONSOLE) > CARRIER_CONSOLE.radius ** 2 || !payload || typeof payload !== 'object') return false;
    const { planetId, missionId, difficultyId, seed, templateId, worldSeed, timeOfDay } = payload as Partial<MissionGenerationSelection>;
    if (typeof planetId !== 'string' || typeof difficultyId !== 'string' || !this.registry.difficultyById.has(difficultyId)) return false;
    // Nur laut Galaxiekarte wählbare Planeten (PLANET_REGISTRY); ein Planet mit Biom erhält eine prozedurale Welt.
    const planet = PLANET_REGISTRY.get(planetId);
    const generatedWorld = !!planet?.biome;
    if (timeOfDay !== undefined && (!generatedWorld || !isTimeOfDay(timeOfDay))) return false;
    if (!planet || (!generatedWorld && !planet.missions.includes(this.baseDefinition.id)) ||
        (generatedWorld && missionId !== PROCEDURAL_CONTRACT_ID) ||
        (worldSeed !== undefined && (!generatedWorld || !isWorldSeed(worldSeed)))) return false;
    if (missionId !== PROCEDURAL_CONTRACT_ID && missionId !== this.baseDefinition.id) return false;
    let generated: typeof this.generated;
    let fallback: typeof this.fallback;
    if (missionId === PROCEDURAL_CONTRACT_ID) {
      if ((seed !== undefined && (!allowSeed || !isMissionSeed(seed))) ||
          (templateId !== undefined && (typeof templateId !== 'string' || templateId.length > 64))) return false;
      const missionSeed = seed ?? randomInt(0x100000000);
      const selectedWorldSeed = generatedWorld ? worldSeed ?? randomInt(0x100000000) : undefined;
      const result = missionGenerator.generate({ planetId, difficultyId, seed: missionSeed, templateId, timeOfDay,
        ...(selectedWorldSeed !== undefined && { worldSeed: selectedWorldSeed }) }, this.registry);
      if (result.status === 'failed' && !process.env.NODE_TEST_CONTEXT) {
        console.warn('[mission-generation] %s', JSON.stringify({ planetId, missionSeed, worldSeed: selectedWorldSeed,
          templateId, difficultyId, balanceHash: this.registry.version.hash, reason: result.reason, ...result.diagnostics }));
      }
      if (result.status === 'generated') {
        if (!generatedWorld && result.definition.world.id !== this.baseDefinition.world.id) return false;
        generated = result;
      } else if (result.fallback === this.baseDefinition) {
        fallback = { seed: missionSeed, reason: result.reason };
      } else {
        this.feedback.push({ id, code: 'generation-failed' });
        return false;
      }
    }
    this.generated = generated;
    this.generatedSurface = generated && missionGround(generated.definition.world);
    this.fallback = fallback;
    this.selection = { planetId, missionId: generated?.plan.id ?? this.baseDefinition.id, difficultyId };
    this.objectives = this.createObjectives();
    if (this.state === 'CARRIER_HUB') this.transition('MISSION_SELECTION');
    else this.flowRevision++;
    return true;
  }

  start(id: string): boolean {
    const player = this.player(id);
    if (!player || this.state !== 'MISSION_SELECTION' || !this.selection ||
        distanceSquared(player, CARRIER_CONSOLE) > CARRIER_CONSOLE.radius ** 2) return false;
    this.transition('BOARDING');
    this.instanceId = randomUUID();
    // Freeze the balance of this run. Later registry changes cannot reach a running mission.
    this.missionBalance = this.generated?.balance ?? resolveMissionBalance(this.registry, this.selection.difficultyId);
    this.enemyStats = this.missionBalance.enemies;
    this.setCombatBounds(this.surface.half);
    this.director = this.createDirector();
    this.combatTargets = this.missionTargets();
    for (const p of this.players) if (p) refillPlayer(p);
    this.stats.reset();
    this.albatross = new Albatross(landingShip(this.definition.world.deployment), this.instanceId, this.emit);
    this.convicts = new Convicts(this.albatross.position, this.instanceId, this.balance.convicts);
    this.supply = new ResupplySystem(this.albatross, this.balance.resupply, this.combatEvents, this.stats);
    this.phase = 'BOARDING';
    this.phaseAt = this.tick;
    return true;
  }

  /**
   * The host calls the run off before departure: back to the hub with the selection kept (no timeout, see
   * docs/GAME_FLOW.md). Operators stay where they are; the boarding state of this run is discarded.
   */
  cancelBoarding(id: string): boolean {
    const player = this.player(id);
    if (!player || this.state !== 'BOARDING') return false;
    const selection = this.selection;
    this.transition('CARRIER_HUB');
    this.instanceId = this.albatross = this.convicts = this.supply = this.missionBalance = undefined;
    this.enemyStats = this.lobbyBalance.enemies;
    this.director = this.createDirector();
    this.combatTargets = this.missionTargets();
    this.phase = 'DOCKED';
    this.phaseAt = this.tick;
    this.boardingUntil = 0;
    this.ready.clear();
    this.feedback = [];
    // Keep the chosen mission on the console so the squad can restart without selecting again.
    if (selection) {
      this.selection = selection;
      this.transition('MISSION_SELECTION');
    }
    return true;
  }

  private beginDeployment(): void {
    this.transition('DEPLOYMENT');
    this.startedAt = this.tick;
    const plan = this.plan;
    if (plan?.world && planetWeather(plan.world.biome).length) {
      this.weather = new MissionAtmosphere(this.instanceId!, plan.world, plan.seed, this.tick, plan.timeOfDay);
    }
    this.boardingUntil = 0;
    for (const player of this.connected) this.roster.add(player.id);
    // Beute der Points of Interest: Menge und Probenarten nach Schwierigkeit, Lage aus dem Welt-Seed.
    const world = this.surface;
    const loot = spawnPoiLoot(world, (plan?.seed ?? randomInt(0x7fffffff)) ^ 0x2f1d, this.difficulty.level);
    this.pickups = new PickupSystem(world, loot, sampleLimits(this.difficulty.level, loot.filter(({ kind }) => kind === 'artifact').length));
    this.pickupRevision = 0;
    if (this.captureMissionTelemetry) this.telemetry = new MissionTelemetry(this, this.roster);
    this.emit({ type: 'MissionStarted', tick: this.tick, missionId: this.definition.id, difficultyId: this.difficulty.id, balanceHash: this.balance.configHash });
    this.nextDeploymentPhase();
  }

  private nextDeploymentPhase(): void {
    this.flowRevision++;
    const step = DEPLOYMENT_PHASES[++this.phaseIndex];
    this.phaseAt = this.tick;
    this.phase = step?.[0] ?? 'DEPLOYED';
    this.phaseUntil = step ? this.tick + step[1] : 0;
    if (this.phase === 'TOUCHDOWN') {
      this.ready.clear();
      for (const player of this.players) if (player) {
        this.placeAtLanding(player);
        if (!this.roster.has(player.id)) player.hp = 0;
      }
      const ship = this.albatross!;
      this.director.deploy(this.tick);
      this.director.touchdown(ship.position, this.tick);
      this.emit({ type: 'AlbatrossTouchdown', tick: this.tick, entityId: ship.id, position: ship.position });
    }
    if (!step) {
      const missingTarget = this.definition.objectives.some((objective) =>
        objective.kind === 'destroy-nests' && !isOptionalObjective(objective) && objective.target &&
        ![...this.director.initialNests.values()].some((position) => distanceSquared(position, objective.target!) === 0));
      if (missingTarget) {
        this.finish([], 'objective-unavailable');
        return;
      }
      this.objectives.start(this.tick);
      this.convicts!.deploy();
      this.transition('ACTIVE_MISSION');
    }
  }

  action(id: string, action: unknown): boolean {
    const player = this.player(id);
    if (!player) return false;
    if (action === 'return-vote' && this.state === 'MISSION_RESULTS') return this.vote(id);
    if (action === 'ready' && this.state === 'BOARDING' && inAlbatross(player, CARRIER_SHIP)) {
      if (!this.ready.delete(id)) this.ready.add(id);
      return true;
    }
    if (action !== 'secure' && action !== 'balloon' && action !== 'albatross') return false;
    // The Albatross detects by itself who is in the cabin; there is nothing to secure.
    if (action === 'secure' && this.extraction.current?.method === 'albatross') return false;
    if (this.state !== (action === 'secure' ? 'EXTRACTION_IN_PROGRESS' : 'EXTRACTION_AVAILABLE') || player.hp <= 0) {
      if (action === 'balloon') this.feedback.push({ id, code: 'balloon-unavailable' });
      return false;
    }
    if (!canSecureExtraction(player.posture.current, player, this.surface)) {
      this.feedback.push({ id, code: 'extraction-posture' });
      return false;
    }
    if (action === 'secure') return this.extraction.secure(player);
    const ship = this.albatross!;
    if (!this.extraction.start(action, player, ship.position, ship.airworthy, this.tick, this.surface, this.plan?.extraction.balloon)) {
      if (action === 'balloon') this.feedback.push({ id, code: this.plan ? 'balloon-pickup-zone' : 'balloon-unavailable' });
      return false;
    }
    this.transition('EXTRACTION_IN_PROGRESS');
    const extraction = this.extraction.current!;
    // Both requests alarm the swarm: the beacon of the balloon and the engine start of the Albatross.
    this.director.startExtraction(this.tick, extraction, true);
    if (action === 'balloon') this.emit({ type: 'ExtractionBeaconActivated', tick: this.tick, position: { x: extraction.x, z: extraction.z } });
    this.emit({ type: 'ExtractionStarted', tick: this.tick, method: action, arrivalAt: extraction.endsAt });
    return true;
  }

  /**
   * Places, moves or removes the operator's squad waypoint. Accepted only from a living participant in the field, inside
   * the world and not faster than `MISSION_PING.cooldown`. Pinging next to the own ping or sending `null` removes it.
   */
  ping(id: string, payload: unknown): boolean {
    const player = this.player(id);
    if (!player || !this.simulatesCombat || this.phase !== 'DEPLOYED' || !this.roster.has(id) || this.disconnected.has(id)) return false;
    const own = this.pings.get(id);
    if (payload === null) {
      if (!own) return false;
      this.pings.delete(id);
      this.flowRevision++;
      return true;
    }
    if (player.hp <= 0 || !payload || typeof payload !== 'object') return false;
    const { x, z } = payload as Record<string, unknown>;
    const half = this.definition.world.half;
    if (typeof x !== 'number' || typeof z !== 'number' || !Number.isFinite(x) || !Number.isFinite(z) ||
      Math.abs(x) > half || Math.abs(z) > half) return false;
    if (this.tick < (this.nextPing.get(id) ?? 0)) return false;
    this.nextPing.set(id, this.tick + Math.ceil(MISSION_PING.cooldown * NET.tickHz));
    if (own && own.until > this.tick && distanceSquared(own, { x, z }) <= MISSION_PING.toggleRadius ** 2) this.pings.delete(id);
    else this.pings.set(id, { operatorId: id, x, z, at: this.tick, until: this.tick + Math.ceil(MISSION_PING.lifetime * NET.tickHz) });
    this.flowRevision++;
    return true;
  }

  private activePings(): MissionPing[] {
    for (const [id, ping] of this.pings) if (ping.until <= this.tick) this.pings.delete(id);
    return [...this.pings.values()];
  }

  private vote(id: string): boolean {
    if (!this.returnVotes.delete(id)) this.returnVotes.add(id);
    return true;
  }

  interact(id: string): boolean {
    const player = this.player(id);
    if (!player || player.hp <= 0 || (this.lastInteraction.get(player) ?? 0) > this.tick) return false;
    this.lastInteraction.set(player, this.tick + 6);
    if (this.state === 'BOARDING') return this.action(id, 'ready');
    const mule = this.simulatesCombat && this.canMove(player) ? this.support.depot.reachable(player) : undefined;
    const container = !mule && this.simulatesCombat && this.canMove(player) ? this.supply?.reachable(player) : undefined;
    const pickup = !mule && !container && this.simulatesCombat && this.pickups && this.canMove(player) ? this.pickups.take(player) : undefined;
    if (pickup) {
      this.feedback.push({ id, code: pickup });
      if (this.pickups!.revision !== this.pickupRevision) { this.pickupRevision = this.pickups!.revision; this.flowRevision++; }
      return pickup !== 'pickup-full' && pickup !== 'pickup-limit';
    }
    if (mule || container) {
      const supplyId = mule ? muleSupplyId(mule.id) : container!.id;
      // Validated again on the tick the action starts and on the tick it completes. Every reason the action
      // would not start is reported here, so the operator never presses E without an answer.
      const blocked = this.resupplyRouter.blocker(player, supplyId) ??
        (player.equipment.action || player.input.fire ? 'resupply-busy' :
          reloading(player) || player.reloadRequested ? 'resupply-reloading' :
            !allowsPostureAction(player.posture, 'resupply', this.movementBalance) ? 'resupply-posture' : undefined);
      if (blocked) {
        if (this.telemetry) this.telemetry.interactions.resupplyRejected++;
        this.feedback.push({ id, code: blocked });
        return false;
      }
      if (this.telemetry) this.telemetry.interactions.resupplyAccepted++;
      player.pendingResupply = supplyId;
      return true;
    }
    const carried = this.simulatesCombat && this.canMove(player) ? this.carryInteraction(player) : undefined;
    if (carried !== undefined) return carried;
    if (this.state === 'ACTIVE_MISSION') {
      const accepted = (!this.plan || isOperatorGrounded(player, this.surface)) && this.objectives.interact(player, this.tick);
      if (this.telemetry) this.telemetry.interactions[accepted ? 'objectivesAccepted' : 'objectivesRejected']++;
      return accepted;
    }
    if (this.simulatesCombat && this.objectives.hasStaged && isOperatorGrounded(player, this.surface) &&
      this.objectives.interactStaged(player, this.tick)) return true;
    if (this.state === 'EXTRACTION_AVAILABLE') return this.action(id, 'albatross');
    return this.action(id, 'secure');
  }

  /**
   * E mit Tragegegenstand: an der passenden Abgabe abgeben, sonst ablegen. Ohne Gegenstand: einen am Boden aufnehmen.
   * Liefert undefined, wenn kein Tragegegenstand beteiligt ist; dann gelten die übrigen Interaktionen.
   */
  private carryInteraction(player: SimPlayer): boolean | undefined {
    if (player.carry) {
      if (isOperatorGrounded(player, this.surface) && this.objectives.interactStaged(player, this.tick)) return true;
      // In der Kabine oder am Rettungsseil gilt E der Extraktion; der Gegenstand reist mit.
      const extraction = this.extraction.current;
      if ((this.state === 'EXTRACTION_AVAILABLE' && this.albatross && inAlbatross(player, this.albatross.position)) ||
        (this.state === 'EXTRACTION_IN_PROGRESS' && extraction?.method === 'balloon' &&
          distanceSquared(player, extraction) <= extraction.radius ** 2)) return undefined;
      this.carry.drop(player);
      this.feedback.push({ id: player.id, code: 'carry-dropped' });
      return true;
    }
    if (!this.carry.size) return undefined;
    const item = this.carry.pickUp(player);
    if (!item) return undefined;
    this.feedback.push({ id: player.id, code: 'carry-picked' });
    return true;
  }

  private readonly supportHooks = {
    container: (call: SupportCallSnapshot, tick: number) => this.landMule(call, tick),
    // Die Verstärkung fällt seit dem Abruf; gelandet wird je Operator in `updateDrops`.
    reinforcement: () => {},
    shell: (call: SupportCallSnapshot, x: number, z: number, detonates: number, tick: number) => {
      const owner = this.players.find((player) => player?.id === call.operatorId);
      const grenade = (owner?.loadout ?? this.loadout).grenade;
      const { baseDamage, blastRadius } = SUPPORT.barrage;
      this.grenades.drop(x, z, this.surface, tick, detonates, call.operatorId, { ...grenade, baseDamage, blastRadius });
    },
    strike: (call: SupportCallSnapshot, tick: number) => {
      const effect = TACTICAL[call.kind].effect;
      if (effect.kind !== 'strike') return;
      const owner = this.players.find((player) => player?.id === call.operatorId);
      const grenade = (owner?.loadout ?? this.loadout).grenade;
      // Einschlag im nächsten Tick am Pfeil; Schaden, Deckung und Ereignisse laufen über die Explosionen der Granaten.
      this.grenades.drop(call.x, call.z, this.surface, tick, tick + 1, call.operatorId, {
        ...grenade, id: call.kind, baseDamage: effect.damage, blastRadius: effect.outerRadius, penetration: effect.penetration,
        structureDamageMultipliers: {}, strike: effect,
      }, call.y);
    },
  };

  /**
   * MULE schlägt auf: Alles in der Grundfläche plus `MULE.crushMargin` stirbt (Gegner jeder Größe, Operator, Nester und
   * Wucherungen), ohne Explosion. Ein geschützter Operator wird an die nächste Längsseite geschoben. Danach liegt der
   * Container als Hindernis im Depot und klappt nach `MULE.openSeconds` auf.
   */
  private landMule(call: SupportCallSnapshot, tick: number): void {
    const axis = call.axis ?? 'z';
    const footprint = { x: call.x, z: call.z, axis };
    const horde = this.horde;
    for (let i = horde.count - 1; i >= 0; i--) {
      const slot = horde.active[i];
      if (insideMule({ x: horde.x[slot], z: horde.z[slot] }, footprint, MULE.crushMargin)) damageEnemy(horde, slot, horde.hp[slot]);
    }
    for (const nest of [...this.director.nests.active.values()]) {
      if (insideMule(nest, footprint, MULE.crushMargin + NEST_RADIUS * NEST_STAGES[nest.stage].scale * .5)) this.director.nests.destroy(nest, tick, call.operatorId);
    }
    for (const growth of [...this.growths.active.values()]) {
      if (insideMule(growth, footprint, MULE.crushMargin + growth.radius * .5)) this.growths.hit(growth.id, growth.hp, tick, call.operatorId);
    }
    for (const player of this.players) {
      if (!player || player.hp <= 0 || !insideMule(player, footprint, MULE.crushMargin)) continue;
      damagePlayer(player, player.hp, tick, false, this.combat);
      if (player.hp > 0) {
        // Geschützt (gerade gelandet): neben den Container statt in ihn hinein.
        const side = axis === 'x' ? Math.sign(player.z - call.z) || 1 : Math.sign(player.x - call.x) || 1;
        const offset = MULE.width / 2 + MULE.crushMargin + .4;
        if (axis === 'x') player.z = call.z + side * offset; else player.x = call.x + side * offset;
        player.y = groundHeight(this.surface, player.x, player.z);
        clearMoves(player);
      }
    }
    this.support.depot.land(call.id, { x: call.x, z: call.z, y: call.y ?? groundHeight(this.surface, call.x, call.z) }, axis, tick);
  }

  /** Gefallene Operator des Einsatzes, die eine Verstärkung zurückbrächte (verbunden, im Einsatz). */
  private fallen(): SimPlayer[] {
    return this.players.filter((player): player is SimPlayer => !!player && player.hp <= 0 && this.roster.has(player.id) &&
      !this.disconnected.has(player.id));
  }

  private dropping(player: SimPlayer): boolean { return !!player.drop && this.tick < player.drop.land; }

  /**
   * Verstärkung: Die Gefallenen springen sofort hoch über der Marke ab, voll aufgefüllt wie zu Missionsbeginn. Bis zur
   * Landung sind sie unverwundbar und kein Ziel; danach gilt der übliche Respawn-Schutz.
   */
  private reinforce(call: SupportCallSnapshot, tick: number): void {
    const jumpers = (call.operators ?? []).map((id) => this.player(id))
      .filter((player): player is SimPlayer => !!player && player.hp <= 0 && this.roster.has(player.id) && !this.disconnected.has(player.id));
    const spots = this.dropSpots(call, jumpers.length);
    jumpers.forEach((player, k) => {
      respawnPlayer(player, tick);
      const spot = spots[k];
      player.x = spot.x;
      player.z = spot.z;
      player.y = groundHeight(this.surface, spot.x, spot.z);
      player.posture = newPosture(player.yaw);
      player.carry = undefined;
      player.drop = { start: tick, land: call.arrivesAt };
      player.protectedUntil = call.arrivesAt + player.loadout.respawnProtectionTicks;
      this.tactical.reset(player);
      this.dropAnchors.set(player.id, spot);
    });
  }

  /** Landepunkte um die Marke: im Gelände, nicht in Hindernissen; bei Bedarf weiter außen. */
  private dropSpots(center: PositionXZ, count: number): PositionXZ[] {
    const world = this.surface;
    const free = (x: number, z: number) => Math.abs(x) < world.half - 2 && Math.abs(z) < world.half - 2 &&
      !world.obstacles.some((o) => Math.abs(o.x - x) < o.halfX + .8 && Math.abs(o.z - z) < o.halfZ + .8);
    const spots: PositionXZ[] = [];
    for (let k = 0; k < count; k++) {
      const angle = k / Math.max(1, count) * Math.PI * 2 + .4;
      let spot: PositionXZ | undefined;
      for (let ring = 0; ring < 10 && !spot; ring++) {
        const radius = (count > 1 ? REINFORCEMENT.spread : 0) + ring * 1.5;
        for (let step = 0; step < (ring ? 12 : 1) && !spot; step++) {
          const a = angle + step / 12 * Math.PI * 2;
          const x = center.x + Math.sin(a) * radius, z = center.z + Math.cos(a) * radius;
          if (free(x, z) && !spots.some((other) => distanceSquared(other, { x, z }) < 1.2 ** 2)) spot = { x, z };
        }
      }
      spots.push(spot ?? { x: center.x, z: center.z });
    }
    return spots;
  }

  /**
   * Je Tick: fallende Operator lenken leicht (WASD relativ zum Blick, `steerSpeed`, höchstens `steerRadius` vom
   * Landepunkt), landen zum Abruf-Tick und töten dabei kleinere Gegner im Umkreis. Das abgeworfene Jetpack bleibt
   * `jetpackSeconds` im Snapshot.
   */
  private updateDrops(): void {
    const tick = this.tick;
    for (const player of this.players) {
      const drop = player?.drop;
      if (!player || !drop) continue;
      if (tick < drop.land) {
        const anchor = this.dropAnchors.get(player.id) ?? player;
        const input = player.input;
        const fresh = tick - player.inputTick <= NET.inputTimeoutTicks;
        const length = Math.hypot(input.forward, input.strafe);
        if (fresh && length > .01) {
          const step = REINFORCEMENT.steerSpeed / NET.tickHz / Math.max(1, length);
          const sin = Math.sin(input.yaw), cos = Math.cos(input.yaw);
          let x = player.x + (input.strafe * cos + input.forward * sin) * step;
          let z = player.z + (input.strafe * sin - input.forward * cos) * step;
          const dx = x - anchor.x, dz = z - anchor.z, distance = Math.hypot(dx, dz);
          if (distance > REINFORCEMENT.steerRadius) {
            x = anchor.x + dx / distance * REINFORCEMENT.steerRadius;
            z = anchor.z + dz / distance * REINFORCEMENT.steerRadius;
          }
          const half = this.surface.half - 2;
          player.x = Math.max(-half, Math.min(half, x));
          player.z = Math.max(-half, Math.min(half, z));
          player.y = groundHeight(this.surface, player.x, player.z);
        }
        continue;
      }
      if (!drop.at) this.land(player, drop);
      else if (tick >= drop.land + Math.ceil(REINFORCEMENT.jetpackSeconds * NET.tickHz)) {
        player.drop = undefined;
        this.dropAnchors.delete(player.id);
      }
    }
  }

  private land(player: SimPlayer, drop: NonNullable<SimPlayer['drop']>): void {
    // Gelenkt in ein Hindernis: am nächsten freien Punkt um die Landestelle aufsetzen.
    const world = this.surface;
    const blocked = (x: number, z: number) => world.obstacles.some((o) => Math.abs(o.x - x) < o.halfX + .5 && Math.abs(o.z - z) < o.halfZ + .5 &&
      o.height > groundHeight(world, x, z) + .3 && (o.bottom ?? -Infinity) < groundHeight(world, x, z) + 1.8);
    if (blocked(player.x, player.z)) {
      const [spot] = this.dropSpots(player, 1);
      player.x = spot.x;
      player.z = spot.z;
    }
    player.y = groundHeight(world, player.x, player.z);
    player.posture = newPosture(player.yaw);
    clearMoves(player);
    drop.at = { x: Math.round(player.x * 100) / 100, z: Math.round(player.z * 100) / 100 };
    const horde = this.horde;
    const small = new Set(REINFORCEMENT.landingKillArchetypes.map((id) => ENEMY_ARCHETYPES[id]?.wireType));
    for (let i = horde.count - 1; i >= 0; i--) {
      const slot = horde.active[i];
      if (small.has(horde.type[slot]) && (horde.x[slot] - player.x) ** 2 + (horde.z[slot] - player.z) ** 2 <= REINFORCEMENT.landingKillRadius ** 2 &&
          damageEnemy(horde, slot, horde.hp[slot])) player.kills++;
    }
  }

  /** Muster aus dem Eingabefeld der Taktikausrüstung (`tactical-pattern`). Liefert true, wenn die OBD-7 gezogen wird. */
  tacticalPattern(id: string, payload: unknown): boolean {
    const player = this.player(id);
    if (!player || player.hp <= 0 || !this.simulatesCombat || !this.roster.has(id) || !this.canMove(player)) return false;
    return this.tactical.pattern(player, payload, this.tick);
  }

  /** Taktikausrüstung nur im Einsatz am Boden: nicht auf dem Carrier, nicht im Abflug, nicht ausgeflogen. */
  private tacticalAllowed(player: SimPlayer): boolean {
    return this.simulatesCombat && this.roster.has(player.id) && !this.disconnected.has(player.id) && this.canMove(player) &&
      isOperatorGrounded(player, this.surface);
  }

  protected override tacticalInput(player: SimPlayer, input: PlayerInput): void {
    if (input.tactical || this.tactical.busy(player)) this.tactical.input(player, input, this.tick, this.tacticalAllowed(player));
  }

  protected override updateTactical(player: SimPlayer): void {
    this.tactical.update(player, this.tick, this.simulatesCombat && this.canMove(player) && !this.disconnected.has(player.id));
  }

  override tacticalState(player: SimPlayer): TacticalState | undefined {
    return this.simulatesCombat ? this.tactical.snapshot(player, this.tick) : undefined;
  }

  override dartStates(): DartState[] | undefined { return this.simulatesCombat ? this.tactical.dartSnapshot() : undefined; }

  protected get respawns(): boolean { return false; }
  protected get simulatesMovement(): boolean { return this.acceptsNewOperators || this.simulatesCombat; }
  override get movementBalance() { return this.balance.movement; }
  protected get movementWorld(): WorldDefinition { return this.acceptsNewOperators ? CARRIER_WORLD : this.surface; }
  protected get simulatesCombat(): boolean {
    return this.state === 'ACTIVE_MISSION' || this.state === 'OBJECTIVES_COMPLETED' ||
      this.state === 'EXTRACTION_AVAILABLE' || this.state === 'EXTRACTION_IN_PROGRESS';
  }

  protected canMove(player: SimPlayer): boolean {
    if (this.dropping(player)) return false;
    const extraction = this.extraction.current;
    return extraction?.phase !== 'LIFT' || !extraction.securedIds.includes(player.id);
  }

  protected movementBoundary(player: SimPlayer) { return this.extraction.tether(player); }
  protected override allies(): readonly AllyTarget[] { return this.convicts?.deployed ? this.convicts.members : []; }
  protected override get resupply(): ResupplyHooks | undefined { return this.simulatesCombat ? this.resupplyRouter : this.supply; }

  drainFeedback(): { id: string; code: string }[] {
    const feedback = this.feedback;
    this.feedback = [];
    return feedback;
  }
  protected override enemyState(slot: number): string | undefined {
    return this.director.patrols.groupFor(slot)?.state;
  }

  protected updateTargets(): void {
    for (let slot = 0; slot < this.players.length; slot++) {
      const player = this.players[slot];
      this.targetPlayers[slot] = player && this.roster.has(player.id) &&
        !this.disconnected.has(player.id) && this.canMove(player) ? player : undefined;
    }
    const horde = this.horde;
    const takeoff = this.extraction.current;
    const ship = takeoff?.method === 'albatross' && takeoff.phase === 'COUNTDOWN' ? this.albatross : undefined;
    for (let i = 0; i < horde.count; i++) {
      const slot = horde.active[i];
      const operator = this.director.patrols.targetFor(this.targetPlayers, slot);
      horde.target[slot] = operator && !(ship && this.raids(ship, slot, operator)) &&
        !(this.structures.targets.length && this.raidsStructure(slot, operator)) ? operator.slot : -1;
    }
  }

  /**
   * During the takeoff countdown an alerted enemy near the ship leaves its operator target for the thrusters when an intact
   * pod is closer than that operator (with hysteresis, so it does not flip at equal range). Enemies without an operator
   * target reach the ship through the secondary targets anyway. An operator who meets a raider on its way draws it back; a
   * raider that already strikes a pod stays on it until it is killed.
   */
  private raids(ship: Albatross, slot: number, operator: PositionXZ): boolean {
    const horde = this.horde;
    const raiding = this.raiders[slot] === horde.id[slot];
    this.raiders[slot] = 0;
    if (!this.director.patrols.canPursueSecondary(slot)) return false;
    const x = horde.x[slot], z = horde.z[slot];
    if ((ship.position.x - x) ** 2 + (ship.position.z - z) ** 2 > SHIP_RANGE ** 2) return false;
    let pod = Infinity;
    for (const part of ship.targets) {
      if (part.thruster !== undefined && part.hp > 0) pod = Math.min(pod, (part.x - x) ** 2 + (part.z - z) ** 2);
    }
    const reach = (operator.x - x) ** 2 + (operator.z - z) ** 2;
    if (!(pod < reach * (raiding ? RAID_HYSTERESIS ** 2 : 1))) return false;
    this.raiders[slot] = horde.id[slot];
    return true;
  }

  /**
   * Heavy castes that attack the thrusters (Durchbruchskäfer, Assaultbreaker) go for an exposed mission structure when one of its strike points is
   * closer than their operator target, with the same hysteresis as the thruster raid.
   */
  private raidsStructure(slot: number, operator: PositionXZ): boolean {
    const horde = this.horde;
    const raiding = this.structureRaiders[slot] === horde.id[slot];
    this.structureRaiders[slot] = 0;
    if (this.traits[horde.type[slot]]?.vehicleTargets !== 'thrusters' || !this.director.patrols.canPursueSecondary(slot)) return false;
    const x = horde.x[slot], z = horde.z[slot];
    let point = Infinity;
    for (const part of this.structures.targets) if (part.hp > 0) point = Math.min(point, (part.x - x) ** 2 + (part.z - z) ** 2);
    if (point > STRUCTURE_RANGE ** 2) return false;
    const reach = (operator.x - x) ** 2 + (operator.z - z) ** 2;
    if (!(point < reach * (raiding ? RAID_HYSTERESIS ** 2 : 1))) return false;
    this.structureRaiders[slot] = horde.id[slot];
    return true;
  }

  /** Nearest strike point of an exposed mission structure within `STRUCTURE_RANGE` (vehicle castes only). */
  private structureTarget(slot: number): { target: MeleeObject; distance: number } | undefined {
    if (!this.structures.targets.length || this.traits[this.horde.type[slot]]?.vehicleTargets !== 'thrusters' ||
      !this.director.patrols.canPursueSecondary(slot)) return undefined;
    const x = this.horde.x[slot], z = this.horde.z[slot];
    let target: MeleeObject | undefined;
    let distance = STRUCTURE_RANGE ** 2;
    for (const candidate of this.structures.targets) {
      const range = (candidate.x - x) ** 2 + (candidate.z - z) ** 2;
      if (!candidate.hp || range >= distance) continue;
      distance = range;
      target = candidate;
    }
    return target && { target, distance };
  }

  protected onBlast(g: GrenadeState, owner: string, grenade: EffectiveGrenade): void {
    const structure = this.balance.nest.id;
    for (const nest of this.director.nests.active.values()) {
      if (nest.state === 'EMERGING') continue;
      const damage = structureBlastDamage(g, structure, nest.x, nest.z, this.surface, grenade, this.loadout.damagePolicy);
      // Am offenen Brutschlund detoniert, kostet die Granate das Nest zusätzlich einen Anteil seiner Lebenspunkte.
      const vent = this.director.nests.ventBlast(nest, g, this.tick);
      if (damage === undefined && !vent) continue;
      this.stats.data.grenadeDamageNests += this.director.nests.hit(nest.id, (damage ?? 0) + vent, this.tick, owner, false);
    }
    for (const growth of [...this.growths.active.values()]) {
      const damage = structureBlastDamage(g, structure, growth.x, growth.z, this.surface, grenade, this.loadout.damagePolicy);
      if (damage !== undefined) this.growths.hit(growth.id, damage, this.tick, owner);
    }
    // Eigene Strukturen halten etwas aus, nehmen aber Schaden (Granaten am Mast gegen Wucherungen kosten Integrität).
    for (const entry of this.structures.entries.values()) {
      // Measured at the surface facing the blast: the structure's own collider must not shield it.
      const dx = g.x - entry.x, dz = g.z - entry.z, length = Math.hypot(dx, dz) || 1;
      const reach = Math.min(length, entry.definition.radius + .1);
      const damage = structureBlastDamage(g, 'mission-structure', entry.x + dx / length * reach, entry.z + dz / length * reach, this.surface, grenade);
      if (damage) this.structures.damage(entry.id, Math.round(damage * (grenade.strike?.structureFactor ?? .5)), this.tick);
    }
    this.reportNoise(g, 'explosion');
  }

  protected onShot(shot: ShotEvent): void { this.reportNoise({ x: shot.fromX, z: shot.fromZ }, 'shot'); }
  reportNoise(position: PositionXZ, kind: 'shot' | 'explosion'): void {
    if (this.simulatesCombat) this.director.patrols.reportNoise(position, kind, this.tick);
  }

  private readonly findSecondary = (slot: number): MeleeObject | undefined => {
    const structure = this.structureTarget(slot);
    const vehicle = this.findVehicleSecondary(slot);
    if (!structure) return vehicle;
    if (!vehicle) return structure.target;
    const x = this.horde.x[slot], z = this.horde.z[slot];
    return (vehicle.x - x) ** 2 + (vehicle.z - z) ** 2 <= structure.distance ? vehicle : structure.target;
  };

  private readonly findVehicleSecondary = (slot: number): MeleeObject | undefined => {
    const ship = this.albatross;
    if (!ship || !this.convicts || !this.director.patrols.canPursueSecondary(slot)) return;
    const x = this.horde.x[slot], z = this.horde.z[slot];
    if ((ship.position.x - x) ** 2 + (ship.position.z - z) ** 2 > SHIP_RANGE ** 2 || !this.convicts.deployed) return;
    let target: MeleeObject | undefined;
    let range = 28 ** 2;
    for (const candidate of this.convicts.members) {
      const distance = (candidate.x - x) ** 2 + (candidate.z - z) ** 2;
      if (!candidate.hp || distance >= range) continue;
      range = distance;
      target = candidate;
    }
    const takeoff = this.extraction.current;
    // Infantry has priority at comparable range. Nearby surfaces remain valid targets. During the takeoff countdown the
    // nearest target wins: the swarm wants the ship on the ground.
    if (target && !(takeoff?.method === 'albatross' && takeoff.phase === 'COUNTDOWN')) range *= .65;
    if (takeoff?.method === 'albatross' && takeoff.phase === 'LIFT') return target;
    // During the takeoff countdown the swarm tries to ground the ship and goes only for the thrusters. Breachers always
    // attack only the thrusters (enemies.json › vehicleTargets).
    const thrustersOnly = takeoff?.method === 'albatross' || this.traits[this.horde.type[slot]]?.vehicleTargets === 'thrusters';
    for (const candidate of ship.targets) {
      const distance = (candidate.x - x) ** 2 + (candidate.z - z) ** 2;
      if (!candidate.hp || distance >= range || (thrustersOnly && candidate.thruster === undefined)) continue;
      range = distance;
      target = candidate;
    }
    return target;
  };

  private finish(extracted: string[] = [], failure: 'team-lost' | 'objective-unavailable' = 'team-lost'): void {
    if (this.result || !this.instanceId) return;
    this.transition('MISSION_RESULTS');
    this.weather = undefined;
    const succeeded = extracted.length > 0;
    this.objectives.finish(this.tick, succeeded);
    const optional = new Set(this.definition.objectives.filter(isOptionalObjective).map(({ id }) => id));
    const plan = this.plan;
    const baseExperience = this.primaryCompleted ? MISSION_REWARDS.baseExperience : 0;
    const extractionBonusExperience = extracted.length ? Math.round(baseExperience * MISSION_REWARDS.extractionBonusRate) : 0;
    const samples = this.pickups?.extracted(extracted) ?? {};
    const marksFound = this.pickups?.marksFound ?? 0;
    const resources = missionResourceReward({ difficultyLevel: this.difficulty.level, primaryObjectivesCompleted: this.primaryCompleted,
      optionalObjectivesCompleted: this.objectives.snapshot().filter(({ id, state }) => optional.has(id) && state === 'complete').length, samples,
      marksFound });
    this.result = {
      id: this.instanceId + '/result', missionInstanceId: this.instanceId,
      missionId: this.definition.id, difficultyId: this.difficulty.id, balanceHash: this.balance.configHash,
      primaryObjectivesCompleted: this.primaryCompleted,
      extractionAttempted: !!this.extraction.attempted, extractionMethod: this.extraction.attempted ?? 'none',
      extractionSucceeded: extracted.length > 0, extractedOperatorIds: extracted,
      convictsDeployed: this.convicts?.deployed ? this.convicts.members.length : 0,
      convictsSurvived: this.convicts?.deployed ? this.convicts.members.filter(({ hp }) => hp > 0).length : 0,
      albatrossSurvived: Boolean(this.albatross?.hullHealth),
      baseExperience, extractionBonusExperience,
      rewards: [...this.roster].map((operatorId) => {
        const bonus = extracted.includes(operatorId) ? extractionBonusExperience : 0;
        const kills = this.players.find((player) => player?.id === operatorId)?.kills ?? 0;
        return { operatorId, baseExperience, extractionBonusExperience: bonus, totalExperience: baseExperience + bonus, kills, resources: { ...resources } };
      }),
      samples, marksFound,
      missionName: plan?.displayName ?? this.definition.displayName,
      planetId: plan?.planetId ?? this.selection?.planetId,
      combat: this.stats.snapshot(),
      procedural: plan && { planId: plan.id, planetId: plan.planetId, seed: plan.seed, templateId: plan.templateId, generatorVersion: plan.generatorVersion, ...(plan.world && { world: plan.world }) },
      fallback: this.fallback,
      outcome: succeeded ? 'extracted' : failure, durationTicks: this.tick - this.startedAt,
      objectives: this.objectives.snapshot().map((objective) => ({ ...objective, optional: optional.has(objective.id) })),
    };
    if (!process.env.NODE_TEST_CONTEXT) console.info('[combat-telemetry] %s', JSON.stringify({ missionId: this.definition.id, difficultyId: this.difficulty.id,
      balanceHash: this.balance.configHash, combat: this.result.combat }));
    this.grenades.clear();
    for (const p of this.players) if (p) cancelEquipment(p, this.tick);
    this.resultUntil = this.tick + RESULT_TICKS;
    this.returnVotes.clear();
    this.director.halt(this.tick);
    this.emit({ type: 'MissionCompleted', tick: this.tick, result: this.result });
    for (const player of this.players) if (player) player.activeInput = false;
  }

  private reset(): void {
    this.telemetry = undefined;
    this.weather = undefined;
    this.grenades.clear();
    while (this.horde.count) this.horde.despawn(this.horde.active[this.horde.count - 1]);
    this.selection = this.instanceId = this.result = this.albatross = this.convicts = this.supply = this.missionBalance = undefined;
    this.generated = this.fallback = this.generatedSurface = undefined;
    this.feedback = [];
    this.enemyStats = this.lobbyBalance.enemies;
    this.phase = 'DOCKED'; this.phaseIndex = -1;
    this.phaseAt = this.phaseUntil = this.boardingUntil = this.resultUntil = this.returnUntil = 0;
    this.primaryCompleted = false;
    this.ready.clear(); this.roster.clear(); this.returnVotes.clear(); this.pickups = undefined;
    this.pings.clear(); this.nextPing.clear();
    this.hazards = [];
    this.creep = [];
    this.creepSteps.clear();
    for (const player of this.players) if (player) player.carry = undefined;
    this.objectives = this.createObjectives();
    this.director = this.createDirector();
    this.combatTargets = this.missionTargets();
    this.extraction = new ExtractionSystem();
    for (const player of this.players) if (player) {
      respawnPlayer(player, this.tick);
      player.kills = 0;
      this.placeInCarrier(player);
    }
    this.stateValue = 'CARRIER_HUB';
    this.flowRevision++;
  }

  override step(): void {
    const { telemetry, state } = this;
    if (!telemetry || (state !== 'DEPLOYMENT' && !this.simulatesCombat)) {
      super.step();
      return;
    }
    const extraction = this.extraction.current;
    const extractionPhase = extraction?.phase;
    super.step();
    telemetry.step(this, state, extraction?.method, extractionPhase === 'LIFT');
  }

  missionTelemetry() { return this.telemetry?.snapshot(); }

  protected finishTick(): void {
    const connected = this.connected;
    if (this.state === 'BOARDING') {
      for (const player of connected) if (!inAlbatross(player, CARRIER_SHIP)) this.ready.delete(player.id);
      if (!connected.length || !connected.every((player) => this.ready.has(player.id))) this.boardingUntil = 0;
      else if (!this.boardingUntil) this.boardingUntil = this.tick + BOARDING_TICKS;
      else if (this.tick >= this.boardingUntil) this.beginDeployment();
      return;
    }
    if (this.state === 'DEPLOYMENT') {
      if (this.tick >= this.phaseUntil) this.nextDeploymentPhase();
      return;
    }
    if (this.state === 'MISSION_RESULTS') {
      if (this.tick >= this.resultUntil || (connected.length && connected.every(({ id }) => this.returnVotes.has(id)))) {
        this.transition('RETURN_TO_CARRIER');
        this.returnUntil = this.tick + NET.tickHz;
      }
      return;
    }
    if (this.state === 'RETURN_TO_CARRIER') {
      if (this.tick >= this.returnUntil) this.reset();
      return;
    }
    if (!this.simulatesCombat) return;

    if (this.weather) {
      const started = this.profileEnemyAI ? performance.now() : 0;
      this.weather.update(this.tick);
      if (this.profileEnemyAI) this.atmosphereUpdateMs = performance.now() - started;
    }
    this.convicts!.update(this.tick, this.horde, this.surface, this.shots);
    const living = connected.filter(({ hp }) => hp > 0);
    if (this.pickups) {
      // Gefallene Operator lassen ihre Proben einzeln fallen.
      for (const player of this.players) if (player && player.hp <= 0) this.pickups.drop(player.id, player);
      if (this.pickups.revision !== this.pickupRevision) { this.pickupRevision = this.pickups.revision; this.flowRevision++; }
    }
    if (this.hazards.length) this.updateHazards(living);
    this.updateCreep(living);
    // Gefallene Operator lassen ihren Tragegegenstand fallen.
    for (const player of this.players) if (player?.carry && player.hp <= 0) this.carry.drop(player);
    const beforeObjectives = this.profileEnemyAI ? performance.now() : 0;
    this.objectives.update(this.tick, this.director.nests.destroyed, living, this.surface);
    if (this.profileEnemyAI) this.objectiveUpdateMs = performance.now() - beforeObjectives;
    if (this.carry.revision !== this.carryRevision) { this.carryRevision = this.carry.revision; this.flowRevision++; }
    if (this.growths.size) {
      this.growths.update(this.tick, (growth, exit) =>
        this.director.spawnLarva(exit, growth.definition.anchor, 'growth-' + growth.definition.anchor.x + ',' + growth.definition.anchor.z));
    }
    this.tactical.updateDarts(this.tick);
    this.support.update(this.tick, this.supportHooks);
    this.updateDrops();
    const supportRevision = this.support.revision + this.support.depot.revision;
    if (supportRevision !== this.supportRevision) { this.supportRevision = supportRevision; this.flowRevision++; }
    if (this.state === 'ACTIVE_MISSION' && this.objectives.allPrimaryComplete) {
      this.primaryCompleted = true;
      this.transition('OBJECTIVES_COMPLETED');
    } else if (this.state === 'OBJECTIVES_COMPLETED') {
      this.transition('EXTRACTION_AVAILABLE');
      this.emit({ type: 'ExtractionAvailable', tick: this.tick });
    }

    if (!this.players.some((player) => player && player.hp > 0)) {
      this.finish();
      return;
    }
    if (this.state === 'EXTRACTION_IN_PROGRESS') {
      const extraction = this.extraction.current!;
      const previousPhase = extraction.phase;
      const result = this.extraction.update(living, this.tick, this.albatross!.airworthy, this.surface);
      if (result === 'cancel') {
        if (this.telemetry) this.telemetry.extraction[extraction.method].cancellations++;
        this.transition('EXTRACTION_AVAILABLE');
        this.emit({ type: 'ExtractionCancelled', tick: this.tick, method: extraction.method, reason: 'grounded' });
      } else if (result === 'departed') {
        // Nobody aboard after the last call: the ship is gone, only the balloon is left.
        if (this.telemetry) this.telemetry.extraction.albatross.cancellations++;
        this.albatross!.departed = true;
        this.transition('EXTRACTION_AVAILABLE');
        this.emit({ type: 'ExtractionCancelled', tick: this.tick, method: extraction.method, reason: 'departed' });
      } else if (result === 'last-call') {
        this.emit({ type: 'ExtractionLastCall', tick: this.tick, method: extraction.method,
          missing: living.length - extraction.securedIds.length, departsAt: extraction.endsAt });
      } else if (result === 'complete') {
        // Captured operators retain their result if they drop during the outbound cinematic.
        this.finish(extraction.securedIds);
        return;
      } else if (previousPhase === 'APPROACH' && extraction.phase === 'COUNTDOWN' && this.telemetry) {
        this.telemetry.extraction.balloon.missedPickups++;
      } else if (previousPhase !== 'LIFT' && extraction.phase === 'LIFT') {
        for (const player of living) if (extraction.securedIds.includes(player.id)) {
          cancelEquipment(player, this.tick);
          player.protectedUntil = extraction.endsAt + 1;
          clearMoves(player);
        }
      }
    }
    const beforeEncounter = this.profileEnemyAI ? performance.now() : 0;
    this.director.update(this.tick, this.state, this.objectives.defending, connected, living, this.targetPlayers,
      this.enemyCombat.windingUp + this.enemyCombat.active, this.profileEnemyAI, this.objectives.pressureFocus);
    if (this.profileEnemyAI) {
      this.enemyAITime.encounterMs = performance.now() - beforeEncounter;
      this.enemyAITime.perceptionMs = this.director.patrols.perceptionMs;
    }
  }

  /** Legt einem Operator Proben direkt in den Rucksack (Debug, Tests), begrenzt auf das Truppenlimit. */
  collectSamples(operatorId: string, amounts: SampleAmounts): boolean {
    const player = this.player(operatorId);
    if (!player || player.hp <= 0 || !this.roster.has(operatorId) || !this.simulatesCombat || this.result || !this.pickups) return false;
    return this.pickups.carry(operatorId, amounts);
  }

  /** Proben, die ein Operator gerade trägt. */
  samplesCarriedBy(operatorId: string): SampleAmounts {
    return this.pickups?.carriedBy(operatorId) ?? {};
  }

  /** Beute der Points of Interest (Tests, Debug). */
  get pickupSystem(): PickupSystem | undefined { return this.pickups; }

  debug(id: string, action: unknown): boolean {
    const player = this.player(id);
    if (!player || typeof action !== 'string') return false;
    if ((action === 'board' || action === 'deploy' || action === 'land') &&
        (this.state === 'CARRIER_HUB' || this.state === 'MISSION_SELECTION')) {
      this.place(player, 0, 3, 0);
      if (!this.selection && !this.select(id, { planetId: 'dev-ault', missionId: this.baseDefinition.id, difficultyId: 'normal' })) return false;
      if (!this.start(id)) return false;
    }
    if (action === 'board' && this.state === 'BOARDING') {
      for (const operator of this.connected) {
        this.place(operator, CARRIER_SHIP.x + (operator.slot % 2 ? 1 : -1), CARRIER_SHIP.z + 1 + (operator.slot >> 1), Math.PI);
        this.ready.add(operator.id);
      }
      return true;
    }
    if ((action === 'deploy' || action === 'land') && (this.state === 'BOARDING' || this.state === 'DEPLOYMENT')) {
      if (this.state === 'BOARDING') {
        this.debug(id, 'board');
        this.beginDeployment();
      }
      if (action === 'land') while (this.phase !== 'DEPLOYED') this.nextDeploymentPhase();
      return true;
    }
    if (action === 'carrier' && (this.state === 'MISSION_RESULTS' || this.state === 'RETURN_TO_CARRIER')) {
      this.pendingEvents = [];
      this.reset();
      return true;
    }
    if (!this.simulatesCombat) return false;
    if (action.startsWith('weather:')) return this.weather?.debug(this.tick, action) ?? false;
    if (action.startsWith('time:')) return this.weather?.debugTime(this.tick, action) ?? false;
    if (action === 'objectives' && this.state === 'ACTIVE_MISSION') {
      this.objectives.debugComplete(this.tick);
      return true;
    }
    if (action === 'objective-stage') return this.objectives.debugStage(this.tick);
    // Proben zum Testen der Anzeige: sample:tissue, sample:rock, sample:artifact (Debug-Räume schreiben nichts gut).
    if (action.startsWith('sample:')) {
      const kind = action.slice(7) as SampleId;
      return SAMPLE_IDS.includes(kind) && this.collectSamples(id, { [kind]: 1 });
    }
    if (action === 'damage-thruster') {
      const index = this.albatross!.thrusters.findIndex(({ health }) => health > 0);
      return this.albatross!.damage(ALBATROSS.thrusterHealth / 2, this.tick, index);
    }
    if (action === 'destroy-albatross') return this.albatross!.damage(ALBATROSS.hullHealth, this.tick);
    if (action === 'destroy-supply') return this.supply!.containers.some(({ id }) => this.supply!.destroy(id, this.tick));
    if (action === 'balloon') return this.action(id, 'balloon');
    if (action === 'fighter' && this.extraction.current?.method === 'balloon' && this.extraction.current.phase === 'COUNTDOWN') {
      this.extraction.current.endsAt = this.tick + 1;
      return true;
    }
    // Skips the Albatross countdown to its last ten seconds (warning lamps, ignition).
    if (action === 'takeoff' && this.extraction.current?.method === 'albatross' && this.extraction.current.phase === 'COUNTDOWN') {
      this.extraction.current.endsAt = Math.min(this.extraction.current.endsAt, this.tick + ALBATROSS.spoolTicks);
      return true;
    }
    return this.director.debug(action, player, this.tick);
  }

  drainEvents(): MissionEvent[] {
    const events = this.pendingEvents;
    this.pendingEvents = [];
    return events;
  }

  snapshot(debug = false): MissionSnapshot {
    const aboardCarrier = isCarrierScene(this.state, this.phase);
    const ship = this.albatross?.snapshot();
    if (ship && this.supply) ship.supply = this.supply.snapshot();
    const convicts = this.convicts?.snapshot() ?? [];
    if (ship && aboardCarrier) {
      for (const convict of convicts) {
        convict.x += CARRIER_SHIP.x - ship.x;
        convict.z += CARRIER_SHIP.z - ship.z;
      }
      for (const container of ship.supply ?? []) {
        container.x += CARRIER_SHIP.x - ship.x;
        container.z += CARRIER_SHIP.z - ship.z;
      }
      Object.assign(ship, CARRIER_SHIP);
    }
    return {
      tick: this.tick, missionId: this.definition.id, difficultyId: this.difficulty.id, state: this.state,
      balance: this.plan?.balance ?? { release: this.balance.release, hash: this.balance.configHash },
      atmosphereVersion: WEATHER_VERSION, selection: this.selection, planId: this.plan?.id, fallback: this.fallback, instanceId: this.instanceId, phase: this.phase, phaseAt: this.phaseAt,
      phaseUntil: this.phaseUntil, boardingUntil: this.boardingUntil, primaryObjectivesCompleted: this.primaryCompleted,
      resultUntil: this.resultUntil, objectives: this.objectives.snapshot(), result: this.result,
      extraction: this.extraction.snapshot(), albatross: ship, convicts,
      ...(this.pickups && !aboardCarrier && { pickups: this.pickups.snapshot(),
        samples: { limits: this.pickups.limits, team: this.pickups.teamCarried(), carried: this.pickups.carriedSnapshot() } }),
      ...(this.simulatesCombat && { pings: this.activePings() }),
      ...(this.structures.size && !aboardCarrier && { structures: this.structures.snapshot() }),
      ...(this.carry.size && !aboardCarrier && { carryItems: this.carry.snapshot() }),
      ...(this.growths.size && !aboardCarrier && { growths: this.growths.snapshot() }),
      ...(!this.support.empty && !aboardCarrier && { support: this.support.snapshot(this.tick) }),
      operators: this.players.flatMap((player) => player ? [{
        id: player.id, connected: !this.disconnected.has(player.id),
        participating: this.roster.has(player.id) || (this.acceptsNewOperators && !this.disconnected.has(player.id)),
        boarded: aboardCarrier && inAlbatross(player, CARRIER_SHIP), ready: this.ready.has(player.id),
        endVote: this.returnVotes.has(player.id),
      }] : []),
      threat: this.director.threat, encounter: this.director.pacing.snapshot(),
      nests: this.director.nests.snapshot(this.tick), alarms: this.director.patrols.alarms(),
      ...(this.hazards.length && !aboardCarrier && { hazards: this.hazards.map((hazard) => ({ ...hazard })) }),
      groups: this.director.patrols.groups.size, activeNests: this.director.nests.active.size,
      activeBreaches: this.director.nests.emergingCount(), breachCount: this.director.breachCount,
      nestsDestroyed: this.director.nests.destroyed, debug,
    };
  }
}
