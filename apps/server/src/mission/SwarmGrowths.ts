/**
 * Wucherungen des Schwarms an Missionsstrukturen (8.4B, Störung „Schwarmbefall“). Sie sitzen als Kugeln am Antennenmast,
 * werden zerschossen oder gesprengt und setzen in festen Abständen eine Larve (Schabe) frei. Zusammen mit den Nestern
 * bilden sie die Trefferziele der Operator (`MissionTargets`); ihre IDs beginnen bei `GROWTH_ID_BASE`.
 */
import { CAMERA_BACK, NET, groundHeight } from '@freefall/shared';
import type { AimRay, GrowthDefinition, GrowthSnapshot, MissionEvent, PositionXZ, WorldDefinition } from '@freefall/shared';
import type { CombatTargets } from '../systems/combat.ts';
import type { SwarmNestManager } from './SwarmNestManager.ts';

export const GROWTH_ID_BASE = 1_000_000;
/** Abstand zwischen zwei Larven einer Wucherung. */
export const GROWTH_SPAWN_TICKS = 12 * NET.tickHz;
/** Weiches Gewebe: keine Panzerung. */
const GROWTH_ARMOR = 1;

export interface Growth extends GrowthSnapshot {
  readonly definition: GrowthDefinition;
  nextSpawnAt: number;
}

export class SwarmGrowths implements CombatTargets {
  readonly active = new Map<number, Growth>();
  private serial = GROWTH_ID_BASE;
  readonly armorClass = GROWTH_ARMOR;
  revision = 0;
  private readonly world?: WorldDefinition;
  private readonly emit: (event: MissionEvent) => void;
  /** Meldet zerstörte Wucherungen an ihre Aufgabe. */
  onDestroyed?: (id: number, tick: number) => void;

  constructor(emit: (event: MissionEvent) => void, world?: WorldDefinition) {
    this.emit = emit;
    this.world = world;
  }

  get size(): number { return this.active.size; }

  spawn(definition: GrowthDefinition, tick: number): number {
    const id = ++this.serial;
    this.active.set(id, {
      id, definition, x: definition.x, z: definition.z, y: definition.y, radius: definition.radius, hp: definition.hp,
      maxHp: definition.hp, lastHitAt: -1000, lastSpawnAt: -1000, nextSpawnAt: tick + GROWTH_SPAWN_TICKS / 2 + (id % 5) * NET.tickHz,
    });
    this.revision++;
    return id;
  }

  intersect(ray: AimRay, max: number, min = CAMERA_BACK): { nestId: number; distance: number } | undefined {
    let nearest = max;
    let nestId = 0;
    const a = ray.dx ** 2 + ray.dy ** 2 + ray.dz ** 2;
    for (const growth of this.active.values()) {
      const x = ray.x - growth.x;
      const y = ray.y - groundHeight(this.world, growth.x, growth.z) - growth.y;
      const z = ray.z - growth.z;
      const b = x * ray.dx + y * ray.dy + z * ray.dz;
      const c = x * x + y * y + z * z - growth.radius ** 2;
      const disc = b * b - a * c;
      if (disc < 0) continue;
      const root = Math.sqrt(disc);
      if ((-b + root) / a < min) continue;
      const distance = Math.max(min, (-b - root) / a);
      if (distance >= nearest) continue;
      nearest = distance;
      nestId = growth.id;
    }
    return nestId ? { nestId, distance: nearest } : undefined;
  }

  hit(id: number, amount: number, tick: number, shooter?: string): number {
    const growth = this.active.get(id);
    if (!growth || !Number.isFinite(amount) || amount <= 0) return 0;
    const before = growth.hp;
    growth.hp = Math.max(0, growth.hp - amount);
    growth.lastHitAt = tick;
    this.revision++;
    if (!growth.hp) {
      this.active.delete(id);
      this.emit({ type: 'SwarmGrowthDestroyed', tick, growthId: id, position: { x: growth.x, z: growth.z }, ...(shooter && { shooter }) });
      this.onDestroyed?.(id, tick);
    }
    return before - growth.hp;
  }

  /** Larven: jede Wucherung setzt in festen Abständen eine Schabe am Boden unter sich frei. */
  update(tick: number, spawn: (growth: Growth, exit: PositionXZ) => boolean | undefined): void {
    for (const growth of this.active.values()) {
      if (tick < growth.nextSpawnAt) continue;
      // Austritt 1,6 m vor der Wucherung, weg vom Mast.
      const dx = growth.x - growth.definition.anchor.x, dz = growth.z - growth.definition.anchor.z;
      const length = Math.hypot(dx, dz) || 1;
      const exit = { x: growth.x + (dx / length) * 1.6, z: growth.z + (dz / length) * 1.6 };
      const spawned = spawn(growth, exit);
      if (spawned === undefined) continue;
      growth.nextSpawnAt = tick + (spawned ? GROWTH_SPAWN_TICKS : NET.tickHz);
      if (spawned) { growth.lastSpawnAt = tick; this.revision++; }
    }
  }

  clear(): void { this.active.clear(); this.revision++; }

  snapshot(): GrowthSnapshot[] {
    return [...this.active.values()].map(({ id, x, z, y, radius, hp, maxHp, lastHitAt, lastSpawnAt }) =>
      ({ id, x, z, y, radius, hp, maxHp, lastHitAt, lastSpawnAt }));
  }
}

/** Trefferziele der Operator im Einsatz: Nester und, falls vorhanden, Wucherungen. */
export class MissionTargets implements CombatTargets {
  private readonly nests: SwarmNestManager;
  private readonly growths: SwarmGrowths;
  constructor(nests: SwarmNestManager, growths: SwarmGrowths) {
    this.nests = nests;
    this.growths = growths;
  }
  get armorClass(): number { return this.nests.armorClass; }
  armorClassOf(id: number): number { return id > GROWTH_ID_BASE ? this.growths.armorClass : this.nests.armorClass; }
  intersect(ray: AimRay, max: number, min?: number) {
    const nest = this.nests.intersect(ray, max, min);
    if (!this.growths.size) return nest;
    return this.growths.intersect(ray, nest?.distance ?? max, min) ?? nest;
  }
  hit(id: number, amount: number, tick: number, shooter: string): number {
    return id > GROWTH_ID_BASE ? this.growths.hit(id, amount, tick, shooter) : this.nests.hit(id, amount, tick, shooter);
  }
}
