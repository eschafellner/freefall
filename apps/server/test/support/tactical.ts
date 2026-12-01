import assert from 'node:assert/strict';
import { BOARDING_TICKS, BODENBRUCH, CAMERA_BACK, CARRIER_SHIP, LANDING_STAGE_TICKS, NET, TACTICAL, aimRay,
  groundHeight } from '@freefall/shared';
import type { MissionDefinition, PlayerInput, PositionXZ, SupportCallSnapshot, TacticalId, WorldDefinition } from '@freefall/shared';
import { MissionInstance } from '../../src/mission/MissionInstance.ts';
import type { SimPlayer } from '../../src/simulation/Player.ts';


/** Ein Trupp im laufenden Einsatz, geschützt vor Gegnerangriffen. */
export function deployedSquad(count = 1, definition: MissionDefinition = BODENBRUCH, difficulty = 'normal') {
  const mission = new MissionInstance(51296, definition);
  const players = Array.from({ length: count }, (_, index) => mission.addPlayer(index ? String(index) : 'host'));
  Object.assign(players[0], { x: 0, z: 3 });
  assert.ok(mission.select(players[0].id, { planetId: 'dev-ault', missionId: definition.id, difficultyId: difficulty }));
  assert.ok(mission.start(players[0].id));
  for (const member of players) {
    Object.assign(member, { ...CARRIER_SHIP, x: member.slot % 2 ? 1 : -1 });
    assert.ok(mission.action(member.id, 'ready'));
  }
  for (let i = 0; i < BOARDING_TICKS + LANDING_STAGE_TICKS + 1; i++) mission.step();
  assert.equal(mission.state, 'ACTIVE_MISSION');
  for (const member of players) member.protectedUntil = Infinity;
  return { mission, players, host: players[0] };
}

export const surfaceOf = (mission: MissionInstance): WorldDefinition => Reflect.get(mission, 'surface');

/** Ein Punkt ohne Hindernis im Umkreis `clear` (Meter), nahe am Start. */
export function openSpot(world: WorldDefinition, clear = 34): PositionXZ {
  for (let ring = 0; ring < 400; ring += 6) {
    for (let k = 0; k < 24; k++) {
      const angle = k / 24 * Math.PI * 2;
      const x = Math.sin(angle) * ring, z = Math.cos(angle) * ring;
      if (Math.abs(x) > world.half - clear || Math.abs(z) > world.half - clear) continue;
      if (world.obstacles.every((o) => Math.abs(o.x - x) > o.halfX + clear || Math.abs(o.z - z) > o.halfZ + clear)) return { x, z };
    }
  }
  throw new Error('Kein freier Platz');
}

/** Spielereingaben für Tests: fortlaufende Sequenz, aktuelle Lebensnummer, Blickrichtung des Operators. */
export class Pilot {
  yaw = 0;
  pitch = -.12;
  readonly feedback: string[] = [];
  readonly mission: MissionInstance;
  readonly player: SimPlayer;

  constructor(mission: MissionInstance, player: SimPlayer) {
    this.mission = mission;
    this.player = player;
  }

  send(extra: Partial<PlayerInput> = {}): boolean {
    const p = this.player;
    return this.mission.receiveInput(p.id, { seq: p.lastInputSeq + 1, forward: 0, strafe: 0, yaw: this.yaw, pitch: this.pitch,
      sprint: false, fire: false, life: p.life, ...extra });
  }

  /** `ticks` Ticks mit je einem Input; `quiet` entfernt vorher alle Gegner (Patrouillen stören die Flugbahn). */
  step(ticks = 1, extra: Partial<PlayerInput> = {}, quiet = true): void {
    for (let i = 0; i < ticks; i++) {
      if (quiet) while (this.mission.horde.count) this.mission.horde.despawn(this.mission.horde.active[this.mission.horde.count - 1]);
      this.send(extra);
      this.mission.step();
      for (const { id, code } of this.mission.drainFeedback()) if (id === this.player.id) this.feedback.push(code);
    }
  }

  /** Blick so, dass das Fadenkreuz (Schulterkamera) durch `target` geht; ohne Höhe auf den Boden. */
  aimAt(target: PositionXZ & { y?: number }): void {
    const p = this.player;
    const world = surfaceOf(this.mission);
    const y = target.y ?? groundHeight(world, target.x, target.z);
    const ray = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
    for (let i = 0; i < 12; i++) {
      aimRay(ray, p, this.yaw, this.pitch, undefined, p.y, !!world.terrain);
      // Kameraursprung ohne Rückversatz, dann Richtung von dort auf das Ziel.
      const ox = ray.x + ray.dx * CAMERA_BACK, oy = ray.y + ray.dy * CAMERA_BACK, oz = ray.z + ray.dz * CAMERA_BACK;
      const dx = target.x - ox, dy = y - oy, dz = target.z - oz;
      this.yaw = Math.atan2(dx, -dz);
      this.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    }
  }

  pattern(pattern: readonly number[]): boolean {
    const accepted = this.mission.tacticalPattern(this.player.id, { pattern, life: this.player.life });
    for (const { id, code } of this.mission.drainFeedback()) if (id === this.player.id) this.feedback.push(code);
    return accepted;
  }

  /** Feld öffnen, Muster des Geräts zeichnen, OBD-7 ziehen. */
  arm(id: TacticalId): boolean {
    this.step(1, { tactical: 'open' });
    const armed = this.pattern(TACTICAL[id].pattern);
    this.step(Math.ceil(.4 * NET.tickHz));
    return armed;
  }

  /** Pfeil abfeuern (Abzug ein Tick gedrückt) und warten, bis er steckt oder verfällt. Liefert den Abruf. */
  fire(quiet = true): SupportCallSnapshot | undefined {
    const before = new Set(this.mission.snapshot().support?.calls.map(({ id }) => id) ?? []);
    const heard = this.feedback.length;
    this.step(1, { fire: true }, quiet);
    for (let i = 0; i < 2 * NET.tickHz; i++) {
      const call = this.mission.snapshot().support?.calls.find(({ id }) => !before.has(id));
      if (call) return call;
      if (this.feedback.slice(heard).some((code) => code === 'tactical-miss' || code === 'tactical-no-sky' || code === 'tactical-no-ground' ||
        code === 'tactical-no-fallen')) return undefined;
      this.step(1, {}, quiet);
    }
  }
}

/** Operator an einen Ort stellen (am Boden). */
export function place(mission: MissionInstance, player: SimPlayer, at: PositionXZ): void {
  Object.assign(player, { x: at.x, z: at.z, y: groundHeight(surfaceOf(mission), at.x, at.z) });
}

/**
 * Ziel für einen MULE in Wurfweite: rundum frei für einen 40-Fuß-Container in beiden Achsen, eben genug, mit freier
 * Flugbahn vom Operator dorthin.
 */
export function muleTarget(mission: MissionInstance, player: PositionXZ, from = 14): PositionXZ {
  const world = surfaceOf(mission);
  const clear = (x: number, z: number, margin: number) =>
    world.obstacles.every((o) => Math.abs(o.x - x) > o.halfX + margin || Math.abs(o.z - z) > o.halfZ + margin);
  for (let r = from; r < 70; r += 2) {
    for (let k = 0; k < 24; k++) {
      const a = k / 24 * Math.PI * 2;
      const x = player.x + Math.sin(a) * r, z = player.z + Math.cos(a) * r;
      if (Math.abs(x) > world.half - 10 || Math.abs(z) > world.half - 10 || !clear(x, z, 7.5)) continue;
      const heights = [[-6.5, -6.5], [6.5, -6.5], [-6.5, 6.5], [6.5, 6.5], [0, 0]].map(([dx, dz]) => groundHeight(world, x + dx, z + dz));
      if (Math.max(...heights) - Math.min(...heights) > 1.2) continue;
      let path = true;
      for (let s = .1; s < 1 && path; s += .05) path = clear(player.x + (x - player.x) * s, player.z + (z - player.z) * s, .6);
      if (path) return { x, z };
    }
  }
  throw new Error('Kein Platz für den MULE');
}
