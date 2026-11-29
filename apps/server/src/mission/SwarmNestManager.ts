import {
  CAMERA_BACK, NEST_ANATOMY, NEST_COLLAPSE_TICKS, NEST_EXIT_RADIUS, NEST_HIT_HEIGHT, NEST_RADIUS, NEST_STAGES, NET, SWARM_FACTION_ID,
  distanceSquared, groundHeight,
} from '@freefall/shared';
import type { AimRay, MissionBalance, MissionEvent, NestSnapshot, NestStage, PositionXZ, WorldDefinition } from '@freefall/shared';
import type { CombatTargets } from '../systems/combat.ts';

export interface SwarmNest extends NestSnapshot {
  factionId: typeof SWARM_FACTION_ID;
  spawnInterval: number;
  spawnCooldown: number;
  spawnBudget: number;
  boostUntil: number;
  stage: NestStage;
  exits: number;
  phase: number;
  growsAt: number;
  /** Schwall nach dem Schrei: so viele Spawns folgen schnell hintereinander (der Director wählt Jäger). */
  rush: number;
}

const seconds = (value: number) => Math.round(value * NET.tickHz);
/** Richtung eines Austritts (gleiche Formel wie die Spawnpunkte: sin für x, cos für z). */
export const exitAngle = (nest: Pick<SwarmNest, 'rotation' | 'exits'>, exit: number) => nest.rotation + exit * Math.PI * 2 / nest.exits;

export class SwarmNestManager implements CombatTargets {
  readonly active = new Map<number, SwarmNest>();
  private readonly remains = new Map<number, SwarmNest>();
  private serial = 0;
  destroyed = 0;
  private readonly emit: (event: MissionEvent) => void;
  private readonly random: () => number;
  /** Static nest definition of this mission run (`structures.json`, resolved for the difficulty). */
  private readonly config: MissionBalance['nest'];

  private readonly world?: WorldDefinition;
  /** Armor class of the nest definition (`structures.json`). */
  readonly armorClass: number;
  /** Winkel des letzten Strahltreffers je Nest (aus `intersect`), für die Schwachstellen in `hit`. */
  private lastHit?: { nestId: number; angle: number };

  constructor(emit: (event: MissionEvent) => void, random: () => number, balance: MissionBalance, world?: WorldDefinition) {
    this.world = world;
    this.emit = emit;
    this.random = random;
    this.config = balance.nest;
    this.armorClass = balance.nest.armorClass;
  }

  /** Static values come from the mission's balance snapshot. Only the live state belongs to the nest. */
  /**
   * Startnester beginnen als Hügel, Durchbrüche als Keim (8.4C). Unbehelligt wachsen sie alle `growthSeconds` eine Stufe
   * bis zum Bau.
   */
  create(position: PositionXZ, tick: number, breachId = 0): SwarmNest {
    const { spawnIntervalTicks: spawnInterval, breachTicks } = this.config;
    const opensAt = tick + (breachId ? breachTicks : 0);
    const stage: NestStage = breachId ? 'seed' : 'mound';
    const { exits, next } = NEST_STAGES[stage];
    const maxHp = Math.round(this.config.maxHealth * NEST_STAGES[stage].health);
    const nest: SwarmNest = {
      id: ++this.serial, factionId: SWARM_FACTION_ID, x: position.x, z: position.z, rotation: this.random() * Math.PI * 2,
      hp: maxHp, maxHp, state: breachId ? 'EMERGING' : 'ACTIVE', breachId, startedAt: tick, opensAt,
      destroyedAt: 0, lastHitAt: -1000, lastSpawnAt: -1000, exit: exits - 1,
      spawnInterval, spawnCooldown: opensAt + spawnInterval, spawnBudget: 1, boostUntil: 0,
      stage, exits, phase: 0, growsAt: next ? opensAt + seconds(NEST_ANATOMY.growthSeconds) : 0, rush: 0,
    };
    this.active.set(nest.id, nest);
    if (breachId) {
      this.emit({ type: 'SwarmBreachStarted', id: breachId, nestId: nest.id, position: { x: nest.x, z: nest.z }, opensAt, tick });
    } else {
      this.emit({ type: 'SwarmNestCreated', nestId: nest.id, breachId, tick });
    }
    return nest;
  }

  intersect(ray: AimRay, max: number, min = CAMERA_BACK): { nestId: number; distance: number } | undefined {
    let nearest = max;
    let nestId = 0;
    // The mound is a low ellipsoid, so shots above it can still hit a Schabe. Its size follows the growth stage.
    const vertical = NEST_RADIUS / (NEST_HIT_HEIGHT + .28);
    const dy = ray.dy * vertical;
    const a = ray.dx ** 2 + dy ** 2 + ray.dz ** 2;
    for (const nest of this.active.values()) {
      if (nest.state === 'EMERGING') continue;
      const scale = NEST_STAGES[nest.stage].scale;
      const x = ray.x - nest.x;
      const y = (ray.y - groundHeight(this.world, nest.x, nest.z) - NEST_HIT_HEIGHT * scale) * vertical;
      const z = ray.z - nest.z;
      const b = x * ray.dx + y * dy + z * ray.dz;
      const c = x * x + y * y + z * z - (NEST_RADIUS * scale) ** 2;
      const disc = b * b - a * c;
      if (disc < 0) continue;
      const root = Math.sqrt(disc);
      if ((-b + root) / a < min) continue;
      const distance = Math.max(min, (-b - root) / a);
      if (distance >= nearest) continue;
      nearest = distance;
      nestId = nest.id;
    }
    if (!nestId) return undefined;
    const hit = this.active.get(nestId)!;
    this.lastHit = { nestId, angle: Math.atan2(ray.x + ray.dx * nearest - hit.x, ray.z + ray.dz * nearest - hit.z) };
    return { nestId, distance: nearest };
  }

  /** Offene Brutschlünde als Bitmaske: der nächste Austritt kurz vor seinem Spawn, der letzte kurz danach. */
  vents(nest: SwarmNest, tick: number): number {
    if (nest.state === 'EMERGING' || nest.state === 'DESTROYING' || nest.state === 'DESTROYED') return 0;
    let mask = 0;
    if (nest.spawnBudget && tick >= nest.spawnCooldown - seconds(NEST_ANATOMY.ventLeadSeconds)) mask |= 1 << ((nest.exit + 1) % nest.exits);
    if (tick - nest.lastSpawnAt <= seconds(NEST_ANATOMY.ventHoldSeconds)) mask |= 1 << nest.exit;
    return mask;
  }

  /** Lage des Mundes eines Austritts. */
  exitPoint(nest: SwarmNest, exit: number): PositionXZ {
    const angle = exitAngle(nest, exit);
    // Kleine Keime spawnen am gewohnten Abstand, ein Bau weiter außen.
    const reach = NEST_EXIT_RADIUS * Math.max(1, NEST_STAGES[nest.stage].scale);
    return { x: nest.x + Math.sin(angle) * reach, z: nest.z + Math.cos(angle) * reach };
  }

  /** Schadensfaktor eines Strahltreffers: offener Schlund in Trefferrichtung oder freiliegendes Herz. */
  private multiplier(nest: SwarmNest, tick: number): number {
    const hit = this.lastHit?.nestId === nest.id ? this.lastHit : undefined;
    const open = this.vents(nest, tick);
    if (hit && open) {
      const arc = NEST_ANATOMY.ventArcDegrees * Math.PI / 180;
      for (let exit = 0; exit < nest.exits; exit++) {
        if (!(open & (1 << exit))) continue;
        const delta = Math.atan2(Math.sin(hit.angle - exitAngle(nest, exit)), Math.cos(hit.angle - exitAngle(nest, exit)));
        if (Math.abs(delta) <= arc) return NEST_ANATOMY.ventMultiplier;
      }
    }
    return nest.phase >= 2 ? NEST_ANATOMY.heartMultiplier : 1;
  }

  /** Zusatzschaden einer Granate, die an einem offenen Schlund detoniert (Anteil der Lebenspunkte). */
  ventBlast(nest: SwarmNest, point: PositionXZ, tick: number): number {
    const open = this.vents(nest, tick);
    for (let exit = 0; exit < nest.exits; exit++) {
      if (open & (1 << exit) && distanceSquared(this.exitPoint(nest, exit), point) <= NEST_ANATOMY.ventGrenadeReach ** 2) {
        return Math.round(nest.maxHp * NEST_ANATOMY.ventGrenadeShare);
      }
    }
    return 0;
  }

  hit(nestId: number, amount: number, tick: number, shooter: string, multiplier = true): number {
    const nest = this.active.get(nestId);
    if (!nest || nest.state === 'EMERGING') return 0;
    const before = nest.hp;
    if (multiplier) amount *= this.multiplier(nest, tick);
    this.lastHit = undefined;
    nest.hp = Math.max(0, nest.hp - amount);
    // Phasen: Schrei bei 2/3, Säure und aufgerissene Hülle bei 1/3 (je einmal).
    for (const [phase, share] of [[1, NEST_ANATOMY.screamAt], [2, NEST_ANATOMY.acidAt]] as const) {
      if (nest.phase < phase && nest.hp > 0 && nest.hp <= nest.maxHp * share) {
        nest.phase = phase;
        this.emit({ type: 'SwarmNestPhase', tick, nestId, phase, position: { x: nest.x, z: nest.z } });
      }
    }
    nest.lastHitAt = tick;
    this.emit({ type: 'SwarmNestDamaged', nestId, hp: nest.hp, shooter, tick });
    if (nest.hp === 0) this.destroy(nest, tick, shooter);
    else nest.state = 'DAMAGED';
    return before - nest.hp;
  }

  destroy(nest: SwarmNest, tick: number, shooter?: string): void {
    if (!this.active.delete(nest.id)) return;
    nest.hp = 0;
    nest.spawnBudget = 0;
    nest.state = 'DESTROYING';
    nest.destroyedAt = tick;
    this.remains.set(nest.id, nest);
    this.destroyed++;
    this.emit({ type: 'SwarmNestDestroyed', nestId: nest.id, shooter, tick, position: { x: nest.x, z: nest.z }, stage: nest.stage });
  }

  emergingCount(): number {
    let count = 0;
    for (const nest of this.active.values()) if (nest.state === 'EMERGING') count++;
    return count;
  }

  blocksSpawn(position: PositionXZ, radius: number): boolean {
    const clearance = (NEST_RADIUS + radius) ** 2;
    for (const nest of this.active.values()) {
      if (distanceSquared(nest, position) < (NEST_RADIUS * NEST_STAGES[nest.stage].scale + radius) ** 2) return true;
    }
    for (const nest of this.remains.values()) {
      if (nest.state === 'DESTROYING' && distanceSquared(nest, position) < clearance) return true;
    }
    return false;
  }

  hasBoost(tick: number): boolean {
    for (const nest of this.active.values()) if (tick < nest.boostUntil) return true;
    return false;
  }

  halt(): void {
    for (const nest of this.active.values()) nest.spawnBudget = 0;
  }

  update(tick: number, spawn: (nest: SwarmNest, exit: PositionXZ) => boolean | undefined, pressure: number): void {
    for (const nest of this.remains.values()) {
      if (tick >= nest.destroyedAt + NEST_COLLAPSE_TICKS) nest.state = 'DESTROYED';
    }
    for (const nest of this.active.values()) {
      if (nest.state === 'EMERGING') {
        if (tick < nest.opensAt) continue;
        nest.state = 'ACTIVE';
        this.emit({ type: 'SwarmNestCreated', nestId: nest.id, breachId: nest.breachId, tick });
      }
      if (nest.growsAt && tick >= nest.growsAt) this.grow(nest, tick);
      if (tick < nest.spawnCooldown || !nest.spawnBudget) continue;
      const config = this.config;
      let usedExit = -1;
      for (let offset = 1; offset <= nest.exits; offset++) {
        const exit = (nest.exit + offset) % nest.exits;
        const spawned = spawn(nest, this.exitPoint(nest, exit));
        if (spawned === undefined) break;
        if (spawned) {
          usedExit = exit;
          break;
        }
      }
      if (usedExit < 0) {
        // Hold a single due spawn and retry. No backlog of overdue spawn times.
        nest.spawnCooldown = tick + config.blockedSpawnRetryTicks;
        continue;
      }
      nest.spawnBudget--;
      nest.exit = usedExit;
      nest.lastSpawnAt = tick;
      const rate = (tick < nest.boostUntil ? config.reinforcementBoostRate : 1) * pressure;
      nest.spawnCooldown = tick + Math.max(config.minSpawnIntervalTicks, Math.round(nest.spawnInterval / rate));
      if (nest.rush > 0) {
        nest.rush--;
        nest.spawnCooldown = tick + seconds(.4);
      }
      nest.spawnBudget = 1;
    }
  }

  /** Nächste Wachstumsstufe: mehr Lebenspunkte (Anteil bleibt), mehr Austritte. */
  private grow(nest: SwarmNest, tick: number): void {
    const next = NEST_STAGES[nest.stage].next;
    if (!next) { nest.growsAt = 0; return; }
    const share = nest.hp / nest.maxHp;
    nest.stage = next;
    nest.exits = NEST_STAGES[next].exits;
    nest.exit %= nest.exits;
    nest.maxHp = Math.round(this.config.maxHealth * NEST_STAGES[next].health);
    nest.hp = Math.max(1, Math.round(nest.maxHp * share));
    nest.growsAt = NEST_STAGES[next].next ? tick + seconds(NEST_ANATOMY.growthSeconds) : 0;
    this.emit({ type: 'SwarmNestGrew', tick, nestId: nest.id, stage: next });
    this.onGrow?.(nest);
  }

  /** Meldet ein gewachsenes Nest an den Director (Wachen des Baus). */
  onGrow?: (nest: SwarmNest) => void;

  /** Bedrohungsgewicht aller aktiven Nester (ein Hügel zählt 1, ein Keim weniger, ein Bau mehr). */
  get weight(): number {
    let total = 0;
    for (const nest of this.active.values()) total += NEST_STAGES[nest.stage].threat;
    return total;
  }

  snapshot(tick = 0): NestSnapshot[] {
    return [...this.active.values(), ...this.remains.values()].map((nest) => {
      const { id, x, z, rotation, hp, maxHp, state, breachId, startedAt, opensAt, destroyedAt, lastHitAt, lastSpawnAt, exit, stage, exits, phase, growsAt } = nest;
      const vents = this.vents(nest, tick);
      return { id, x, z, rotation, hp, maxHp, state, breachId, startedAt, opensAt, destroyedAt, lastHitAt, lastSpawnAt, exit, stage, exits,
        ...(vents && { vents }), ...(phase && { phase }), ...(growsAt && { growsAt }) };
    });
  }
}
