/**
 * MULE – Modular Utility Logistics Equipment (Taktikausrüstung, docs/TAKTIKAUSRUESTUNG.md). Gelandete Container bleiben
 * bis zum Einsatzende als Deckung liegen. Sind die Längswände aufgeklappt (`MULE.openSeconds`), füllt jeder Operator dort
 * zweimal voll auf: Magazine, Granaten und Stims bis zur Tragegrenze. Der Trupp kommt so auf höchstens acht Auffüllungen,
 * und niemand streitet um die Vorräte. Die Aufnahme läuft wie am Albatross über die Ausrüstung (`pendingResupply`, gleiche
 * Dauer); dieses System prüft und bucht.
 */
import { MULE, NET, muleIdOf, muleInReach, muleObstacle, muleSupplyId } from '@freefall/shared';
import type { CombatEvent, MuleAxis, MuleSnapshot, Obstacle, PositionXZ, ResupplyGrant } from '@freefall/shared';
import type { SimPlayer } from '../simulation/Player.ts';
import type { ResupplyHooks } from '../systems/equipment.ts';
import type { ResupplySystem } from './Resupply.ts';

export type MuleBlocker = 'mule-closed' | 'mule-used' | 'mule-empty' | 'resupply-range' | 'resupply-full' | 'resupply-offline';

interface Mule extends MuleSnapshot {
  uses: Record<string, number>;
  used: number;
}

export class MuleDepot {
  private readonly mules: Mule[] = [];
  private obstacleCache: Obstacle[] = [];
  revision = 0;

  get size(): number { return this.mules.length; }

  /** Kollider aller gelandeten Container (gleiche Liste, bis ein neuer landet). */
  get obstacles(): readonly Obstacle[] { return this.obstacleCache; }

  land(id: number, at: PositionXZ & { y: number }, axis: MuleAxis, tick: number): MuleSnapshot {
    const mule: Mule = { id, x: at.x, z: at.z, y: at.y, axis, landedAt: tick, opensAt: tick + Math.ceil(MULE.openSeconds * NET.tickHz),
      uses: {}, used: 0 };
    this.mules.push(mule);
    this.obstacleCache = this.mules.map(muleObstacle);
    this.revision++;
    return mule;
  }

  /** Container, an dessen Längsseite der Operator steht. */
  reachable(player: PositionXZ): Mule | undefined {
    return this.mules.find((mule) => muleInReach(player, mule));
  }

  /** Volle Auffüllung bis zur Tragegrenze. */
  grant(player: SimPlayer): ResupplyGrant {
    const gear = player.equipment;
    const { primary, secondary } = player.loadout.weapons;
    return {
      primaryMagazines: Math.max(0, primary.maxReserve - gear.magazines.primary),
      secondaryMagazines: Math.max(0, secondary.maxReserve - gear.magazines.secondary),
      grenades: Math.max(0, player.loadout.grenade.capacity - gear.grenades),
      stims: Math.max(0, player.loadout.medical.maxCharges - gear.stims),
    };
  }

  blocker(player: SimPlayer, supplyId: string, tick: number): MuleBlocker | undefined {
    const id = muleIdOf(supplyId);
    const mule = this.mules.find((entry) => entry.id === id);
    if (!mule || player.hp <= 0) return 'resupply-offline';
    if (tick < mule.opensAt) return 'mule-closed';
    if (mule.used >= MULE.maxUses) return 'mule-empty';
    if ((mule.uses[player.id] ?? 0) >= MULE.usesPerOperator) return 'mule-used';
    if (!muleInReach(player, mule)) return 'resupply-range';
    const grant = this.grant(player);
    if (!grant.primaryMagazines && !grant.secondaryMagazines && !grant.grenades && !grant.stims) return 'resupply-full';
  }

  complete(player: SimPlayer, supplyId: string, tick: number, events: CombatEvent[]): boolean {
    if (this.blocker(player, supplyId, tick)) return false;
    const mule = this.mules.find((entry) => entry.id === muleIdOf(supplyId))!;
    const granted = this.grant(player);
    const gear = player.equipment;
    gear.magazines.primary += granted.primaryMagazines;
    gear.magazines.secondary += granted.secondaryMagazines;
    gear.grenades += granted.grenades;
    gear.stims += granted.stims;
    mule.uses[player.id] = (mule.uses[player.id] ?? 0) + 1;
    mule.used++;
    this.revision++;
    const left = Math.min(MULE.maxUses - mule.used, MULE.usesPerOperator - mule.uses[player.id]);
    events.push({ type: 'resupply', tick, operator: player.id, container: muleSupplyId(mule.id), charges: left, granted });
    return true;
  }

  snapshot(): MuleSnapshot[] | undefined {
    return this.mules.length ? this.mules.map((mule) => ({ ...mule, uses: { ...mule.uses } })) : undefined;
  }
}

/**
 * Nachschub für die Ausrüstung (`pendingResupply`): MULE-Container (`mule-<id>`) und die Container am Albatross. Beide
 * laufen über dieselbe Aufnahme mit derselben Dauer.
 */
export class ResupplyRouter implements ResupplyHooks {
  private readonly ship: () => ResupplySystem | undefined;
  private readonly depot: () => MuleDepot;
  private readonly now: () => number;
  private readonly events: CombatEvent[];
  private readonly ticks: () => number;

  constructor(ship: () => ResupplySystem | undefined, depot: () => MuleDepot, now: () => number, events: CombatEvent[], ticks: () => number) {
    this.ship = ship;
    this.depot = depot;
    this.now = now;
    this.events = events;
    this.ticks = ticks;
  }

  get interactionTicks(): number { return this.ticks(); }

  blocker(player: SimPlayer, supplyId: string): string | undefined {
    if (muleIdOf(supplyId) !== undefined) return this.depot().blocker(player, supplyId, this.now());
    const ship = this.ship();
    return ship ? ship.blocker(player, supplyId) : 'resupply-offline';
  }

  complete(player: SimPlayer, supplyId: string, tick: number): boolean {
    if (muleIdOf(supplyId) !== undefined) return this.depot().complete(player, supplyId, tick, this.events);
    return this.ship()?.complete(player, supplyId, tick) ?? false;
  }
}
