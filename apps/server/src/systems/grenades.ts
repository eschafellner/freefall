import { ARENA_HALF, BALANCE, BASE_LOADOUT, ENEMY_PROTECTION, ENEMY_TRAITS, MUZZLE_HEIGHT, armorMultiplier, directionalArmorClass, resistanceMultiplier, NET, clearGroundLine, clearWorldLine, groundHeight, impactNormal,
  impactSurface, obstacleIntersection, postureCollider, strikeFalloff, terrainIntersection } from '@freefall/shared';
import type { DamagePolicy, EffectiveGrenade, ExplosionEvent, GrenadeState, ImpactSurface, Obstacle, WorldDefinition } from '@freefall/shared';
import type { HordeManager } from '../ecs/HordeManager.ts';
import type { UniformGrid } from '../ecs/UniformGrid.ts';
import type { SimPlayer } from '../simulation/Player.ts';
import { damageEnemy, damagePlayer } from './combat.ts';
import type { CombatContext } from './combat.ts';
import { protectionOf, resolveDamage } from './damage.ts';

interface Projectile extends GrenadeState {
  /** Sperrfeuer: liegt bis zur Detonation still und ist für den Client kein Kanister. */
  shell?: true;
  owner: string;
  vx: number;
  vy: number;
  vz: number;
  resting: boolean;
  definition: EffectiveGrenade;
  release: NonNullable<GrenadeState['release']>;
  obstacle?: Obstacle;
  /** Hops so far; the fourth floor contact always ends in rolling. */
  bounces: number;
  /** On the ground: no gravity integration, only friction and slope. */
  rolling: boolean;
  /** Rolling friction of the surface it settled on, m/s². */
  decel: number;
}

/**
 * Contact response per surface: [restitution of the normal speed, kept share of the tangential speed, rolling
 * deceleration in m/s²]. Snow and sand swallow the canister, ice and metal let it skid on.
 */
const BOUNCE: Record<ImpactSurface, readonly [number, number, number]> = {
  snow: [.08, .25, 15], ice: [.3, .8, 3], sand: [.1, .28, 13], dirt: [.22, .38, 10], grass: [.2, .35, 11],
  'forest-floor': [.18, .35, 11], wood: [.32, .48, 7.5], rock: [.36, .5, 6.5], 'frozen-rock': [.34, .58, 5],
  concrete: [.36, .5, 6.5], metal: [.42, .55, 6], neutral: [.25, .42, 9],
};

/** Height above the impact point from which a strike's cover line starts (a strike on a rock reaches past its edge). */
const STRIKE_COVER_LIFT = .6;

/**
 * Linear falloff from `baseDamage` at the center to zero at `blastRadius`. Cover blocks the blast: the ground line
 * from the detonation to the target must not cross a solid obstacle (same test as enemy melee line of sight).
 * Orbitalschlag (`grenade.strike`): voller Schaden bis zum inneren Radius, dann linear auf den Randanteil am äußeren
 * Radius, dahinter null. Deckung prüft die Sichtlinie vom Einschlagpunkt (knapp darüber) zum Ziel, auch über Gelände.
 */
export function blastDamage(g: GrenadeState, x: number, y: number, z: number, world?: WorldDefinition,
  grenade: EffectiveGrenade = BASE_LOADOUT.grenade): number {
  const distance = Math.hypot(x - g.x, y - g.y, z - g.z);
  const strike = grenade.strike;
  if (strike) {
    const share = strikeFalloff(distance, strike);
    if (!share) return 0;
    const fromY = g.y + STRIKE_COVER_LIFT;
    if (world && !clearWorldLine(world, g.x, fromY, g.z, x - g.x, y - fromY, z - g.z)) return 0;
    return Math.round(grenade.baseDamage * share);
  }
  if (distance >= grenade.blastRadius || (world && !clearGroundLine(world, g.x, g.z, x, z))) return 0;
  return Math.round(grenade.baseDamage * (1 - distance / grenade.blastRadius));
}

/** Blast damage against a structure, e.g. a swarm nest, including its structure multiplier (central resolver). */
export function structureBlastDamage(g: GrenadeState, structureId: string, x: number, z: number, world: WorldDefinition | undefined,
  grenade: EffectiveGrenade, policy?: DamagePolicy): number | undefined {
  const damage = blastDamage(g, x, groundHeight(world, x, z) + .5, z, world, grenade);
  if (!damage) return;
  const structureMultiplier = grenade.structureDamageMultipliers[structureId] ?? 1;
  const armor = { armorClass: BALANCE.nests.get(structureId)?.armorClass ?? 1, penetration: grenade.penetration,
    nonPenetratingFraction: BALANCE.armor.nonPenetratingDamageFraction };
  if (!policy) return Math.round(damage * structureMultiplier * armorMultiplier(armor.penetration, armor.armorClass, armor.nonPenetratingFraction));
  return resolveDamage(policy, { source: 'explosion', attacker: 'operator', target: 'structure', base: damage, structureMultiplier, armor }).amount;
}

export class Grenades {
  private readonly items: Projectile[] = [];
  private serial = 0;

  launch(player: SimPlayer, tick: number, context: CombatContext = {}, balance = BALANCE.movement): void {
    if (context.stats) context.stats.data.grenadesThrown++;
    const definition = player.loadout.grenade;
    const toss = definition.throw;
    const angle = Math.max(toss.minPitch, player.pitch + toss.pitchOffset);
    const speed = Math.cos(angle) * toss.speed;
    const crouchOffset = player.posture.current === 'CROUCHING' ? balance.colliders.CROUCHING.muzzleHeight - MUZZLE_HEIGHT : 0;
    const release = { tick, x: player.x, y: player.y + Math.max(.15, toss.releaseHeight + crouchOffset), z: player.z };
    const id = ++this.serial;
    this.items.push({ x: release.x, y: release.y, z: release.z, id, owner: player.id, release,
      vx: Math.sin(player.yaw) * speed, vz: -Math.cos(player.yaw) * speed, vy: Math.sin(angle) * toss.speed,
      resting: false, rolling: false, bounces: 0, decel: 0, detonates: tick + definition.fuseTicks, definition });
    context.events?.push({ type: 'grenade-release', id, owner: player.id, ...release });
  }

  /**
   * Granate des Sperrfeuers: detoniert an `detonates` am Boden bei (x, z). Schaden, Deckung und Ereignisse laufen wie bei
   * einer geworfenen Granate, der Besitzer ist der Operator, der das Sperrfeuer gerufen hat.
   */
  drop(x: number, z: number, world: WorldDefinition | undefined, tick: number, detonates: number, owner: string, definition: EffectiveGrenade,
    at?: number): void {
    const y = at ?? groundHeight(world, x, z) + .09;
    this.items.push({ x, y, z, id: ++this.serial, owner, release: { x, y, z, tick }, vx: 0, vy: 0, vz: 0, resting: true,
      rolling: false, bounces: 0, decel: 0, detonates, definition, shell: true });
  }

  private advance(g: Projectile, world?: WorldDefinition): void {
    const dt = 1 / NET.tickHz;
    const half = world?.half ?? ARENA_HALF;
    if (g.rolling) { this.roll(g, world, dt, half); return; }
    g.vy -= g.definition.throw.gravity * dt;
    const dx = g.vx * dt, dy = g.vy * dt, dz = g.vz * dt;
    let fraction = Math.min(1, terrainIntersection(world, g.x, g.y, g.z, dx, dy, dz, 0, 1, .09));
    let hit: Obstacle | undefined;
    for (const obstacle of world?.obstacles ?? []) {
      const t = obstacleIntersection(obstacle, g.x, g.y, g.z, dx, dy, dz, 0, fraction, .075, .075);
      if (t < fraction) { fraction = t; hit = obstacle; }
    }
    const step = Math.max(0, fraction - (fraction < 1 ? .002 : 0));
    g.x += dx * step;
    g.y += dy * step;
    g.z += dz * step;
    this.boundary(g, half);
    const base = groundHeight(world, g.x, g.z);
    if (g.y < base + .09) {
      g.y = base + .09;
      if (fraction >= 1) { fraction = 0; hit = undefined; }
    }
    if (fraction >= 1) return;
    if (hit) g.obstacle = hit;
    // Bounce: the surface keeps part of the normal speed (restitution) and brakes the tangential speed.
    const [nx, ny, nz] = impactNormal(world, g.x, g.y, g.z, hit);
    const [restitution, keep, decel] = BOUNCE[impactSurface(world, g.x, g.z, hit)];
    const vn = g.vx * nx + g.vy * ny + g.vz * nz;
    const rebound = vn < 0 ? -vn * restitution : 0;
    if (vn < 0) {
      g.vx = (g.vx - vn * nx) * keep + nx * rebound;
      g.vy = (g.vy - vn * ny) * keep + ny * rebound;
      g.vz = (g.vz - vn * nz) * keep + nz * rebound;
    }
    g.bounces++;
    // A weak rebound on a floor-like surface ends the hops: the canister rolls out on terrain, stops on a solid.
    if (ny > .6 && (rebound < 1.1 || g.bounces >= 4)) {
      if (hit) {
        g.vx = g.vy = g.vz = 0;
        g.resting = true;
        return;
      }
      g.rolling = true;
      g.vy = 0;
      g.decel = decel;
      g.resting = Math.hypot(g.vx, g.vz) < .25;
    }
  }

  /** Rolling on terrain: friction of the last surface, gravity along the slope, wall contacts reflect. */
  private roll(g: Projectile, world: WorldDefinition | undefined, dt: number, half: number): void {
    const [nx, ny, nz] = impactNormal(world, g.x, g.y, g.z);
    const slope = g.definition.throw.gravity * ny * .7;
    g.vx += slope * nx * dt;
    g.vz += slope * nz * dt;
    const speed = Math.hypot(g.vx, g.vz);
    const next = Math.max(0, speed - g.decel * dt);
    if (next < .25 && slope * Math.hypot(nx, nz) < g.decel) {
      g.vx = g.vz = 0;
      g.resting = true;
      return;
    }
    g.vx *= next / Math.max(1e-6, speed);
    g.vz *= next / Math.max(1e-6, speed);
    const dx = g.vx * dt, dz = g.vz * dt;
    let fraction = 1;
    let hit: Obstacle | undefined;
    for (const obstacle of world?.obstacles ?? []) {
      const t = obstacleIntersection(obstacle, g.x, g.y, g.z, dx, 0, dz, 0, fraction, .075);
      if (t < fraction) { fraction = t; hit = obstacle; }
    }
    const step = Math.max(0, fraction - (fraction < 1 ? .002 : 0));
    const x = g.x + dx * step, z = g.z + dz * step;
    const base = groundHeight(world, x, z) + .09;
    // A step too high to roll over acts like a wall.
    if (base - g.y > .3) {
      g.vx = g.vz = 0;
      g.resting = true;
      return;
    }
    g.x = x;
    g.z = z;
    if (g.y - base > .25) {
      // Rolled over an edge: falls again.
      g.rolling = false;
      g.vy = 0;
    } else g.y = base;
    if (hit) {
      g.obstacle = hit;
      const [wx, , wz] = impactNormal(world, g.x, g.y, g.z, hit);
      const vn = g.vx * wx + g.vz * wz;
      if (vn < 0) {
        g.vx -= 1.3 * vn * wx;
        g.vz -= 1.3 * vn * wz;
      }
    }
    this.boundary(g, half);
  }

  private boundary(g: Projectile, half: number): void {
    if (Math.abs(g.x) > half) { g.x = Math.sign(g.x) * half; g.vx *= -.3; }
    if (Math.abs(g.z) > half) { g.z = Math.sign(g.z) * half; g.vz *= -.3; }
  }

  private contact(g: Projectile, world?: WorldDefinition): ExplosionEvent['contact'] {
    // A canister that slid along a solid uses that surface only while it is still adjacent to it.
    const { x, y, z, obstacle } = g;
    if (obstacle && obstacleIntersection(obstacle, x, y, z, 0, 0, 0, 0, 1, .13, .1) === 0) {
      return { surface: impactSurface(world, x, z, obstacle), normal: impactNormal(world, x, y, z, obstacle) };
    }
    if (y - groundHeight(world, x, z) <= .18) {
      return { surface: impactSurface(world, x, z), normal: impactNormal(world, x, y, z) };
    }
  }

  update(tick: number, horde: HordeManager, grid: UniformGrid, world: WorldDefinition | undefined,
    players: readonly (SimPlayer | undefined)[], onBlast: (g: GrenadeState, owner: string, grenade: EffectiveGrenade) => void,
    context: CombatContext = {}, balance = BALANCE.movement): void {
    let indexed = false;
    for (let n = this.items.length - 1; n >= 0; n--) {
      const g = this.items[n];
      if (tick > g.detonates + NET.tickHz / 2) {
        this.items.splice(n, 1);
      } else if (tick < g.detonates) {
        if (!g.resting) this.advance(g, world);
      } else if (tick === g.detonates) {
        const started = performance.now();
        if (!indexed) { grid.rebuild(horde); indexed = true; }
        const owner = players.find((p) => p?.id === g.owner);
        const radius = g.definition.blastRadius;
        const stats = context.stats?.data;
        // Bounded query: only grid cells overlapping the blast radius, never the whole horde.
        const endX = grid.cell(g.x + radius), endZ = grid.cell(g.z + radius);
        for (let z = grid.cell(g.z - radius); z <= endZ; z++) {
          for (let x = grid.cell(g.x - radius); x <= endX; x++) {
            for (let i = grid.head[z * grid.width + x]; i !== -1; i = grid.next[i]) {
              if (!horde.hp[i]) continue;
              const base = blastDamage(g, horde.x[i], groundHeight(world, horde.x[i], horde.z[i]) + .5, horde.z[i], world, g.definition);
              if (!base) continue;
              const protection = (context.protection ?? ENEMY_PROTECTION)[horde.type[i]];
              const { amount: damage } = resolveDamage(owner?.loadout.damagePolicy ?? context.policy ?? BASE_LOADOUT.damagePolicy, {
                source: 'explosion', attacker: 'operator', target: 'enemy', base,
                armor: { armorClass: directionalArmorClass((context.traits ?? ENEMY_TRAITS)[horde.type[i]], protection.armorClass,
                  horde.yaw[i], horde.x[i], horde.z[i], g.x, g.z), penetration: g.definition.penetration,
                  nonPenetratingFraction: (owner?.loadout ?? BASE_LOADOUT).armorRules.nonPenetratingDamageFraction },
                resistanceMultiplier: resistanceMultiplier(protection, 'explosive'),
              });
              if (!damage) continue;
              const before = horde.hp[i];
              const killed = damageEnemy(horde, i, damage);
              if (stats) {
                stats.grenadeDamageEnemies += Math.min(before, damage);
                if (killed) stats.grenadeKills++;
              }
              if (killed && owner) owner.kills++;
            }
          }
        }
        const policy = owner?.loadout.damagePolicy ?? context.policy;
        if (policy) {
          for (const player of players) {
            if (!player || player.hp <= 0) continue;
            const height = player.posture.current === 'STANDING' ? .5 : postureCollider(player.posture, tick, balance).height * .5;
            const base = blastDamage(g, player.x, player.y + height, player.z, world, g.definition);
            if (!base) continue;
            const self = player.id === g.owner;
            const { amount } = resolveDamage(policy, { source: 'explosion', attacker: 'operator', target: 'operator', self, base, protection: protectionOf(player) });
            const dealt = damagePlayer(player, amount, tick, context.respawns ?? true, context);
            if (!dealt) continue;
            if (stats) {
              if (self) stats.selfDamage += dealt;
              else stats.friendlyFireDamage.explosion += dealt;
            }
            context.events?.push({ type: 'friendly-fire', tick, attacker: g.owner, target: player.id, amount: dealt,
              source: 'explosion', self, life: player.life, direction: { x: g.x - player.x, z: g.z - player.z } });
          }
          for (const convict of context.allies?.() ?? []) {
            if (convict.hp <= 0) continue;
            const base = blastDamage(g, convict.x, groundHeight(world, convict.x, convict.z) + .5, convict.z, world, g.definition);
            if (!base) continue;
            const before = convict.hp;
            convict.damage(resolveDamage(policy, { source: 'explosion', attacker: 'operator', target: 'convict', base }).amount, tick);
            if (stats) stats.convictFriendlyDamage += before - convict.hp;
          }
        }
        onBlast(g, g.owner, g.definition);
        context.events?.push({ type: 'blast', tick, id: g.id, x: g.x, y: g.y, z: g.z, radius, owner: g.owner,
          grenade: g.definition.id, contact: this.contact(g, world) });
        if (stats) {
          const elapsed = performance.now() - started;
          stats.blasts++;
          stats.blastQueryMsTotal += elapsed;
          stats.blastQueryMsMax = Math.max(stats.blastQueryMsMax, elapsed);
        }
      }
    }
  }

  clear(): void { this.items.length = 0; }

  snapshot(tick?: number): GrenadeState[] | undefined {
    if (this.items.length) return this.items.map(({ id, x, y, z, detonates, release, shell }) => ({
      id, x, y, z, detonates,
      ...(tick !== undefined && tick - release.tick <= 6 && { release }),
      ...(shell && { shell }),
    }));
  }
}
