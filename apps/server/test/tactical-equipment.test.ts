import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BASE_LOADOUT, BODENBRUCH, DESIGNATOR, NET, SCHABE_TYPE, TACTICAL, TACTICAL_IDS, drawablePattern, isPatternShape, matchPattern,
  pointBetween, strikeFalloff, tacticalCatalogIssues,
} from '@freefall/shared';
import type { EffectiveGrenade, MissionDefinition, PlayersSnapshot, StrikeEffect } from '@freefall/shared';
import { validateInput } from '../src/networking/input.ts';
import { playerSnapshot } from '../src/networking/snapshots.ts';
import { blastDamage } from '../src/systems/grenades.ts';
import { Pilot, deployedSquad, openSpot, place, surfaceOf } from './support/tactical.ts';

const ORBITAL = TACTICAL['orbital-strike'];
const STRIKE = ORBITAL.effect as StrikeEffect;
const strikeGrenade: EffectiveGrenade = { ...BASE_LOADOUT.grenade, id: 'orbital-strike', baseDamage: STRIKE.damage,
  blastRadius: STRIKE.outerRadius, penetration: STRIKE.penetration, structureDamageMultipliers: {}, strike: STRIKE };

/** Bereit im Einsatz, auf freier Fläche, ohne Gegner in der Nähe. */
function ready(count = 1, definition?: MissionDefinition) {
  const squad = deployedSquad(count, definition);
  const spot = openSpot(surfaceOf(squad.mission));
  squad.players.forEach((player, i) => place(squad.mission, player, { x: spot.x, z: spot.z - i * 30 }));
  const pilot = new Pilot(squad.mission, squad.host);
  pilot.step(2);
  return { ...squad, pilot, spot };
}

test('the catalog has drawable, unique patterns of at least five points; the Orbitalschlag is 7-4-1-2-3', () => {
  assert.deepEqual(tacticalCatalogIssues(), []);
  assert.deepEqual(ORBITAL.pattern, [7, 4, 1, 2, 3]);
  assert.deepEqual(TACTICAL.supply.pattern, [1, 4, 7, 8, 9]);
  assert.deepEqual(TACTICAL.barrage.pattern, [1, 5, 9, 6, 3]);
  assert.deepEqual(TACTICAL.reinforcement.pattern, [1, 2, 3, 5, 8]);
  assert.equal(STRIKE.damage, 3500);
  assert.equal(STRIKE.penetration, 5);
  assert.equal(ORBITAL.cooldownSeconds, 90);
  assert.equal(ORBITAL.delaySeconds, 3);
  // A straight stroke passes the point between: 7 → 1 touches 4, 1 → 9 touches 5, 2 → 6 touches none.
  assert.equal(pointBetween(7, 1), 4);
  assert.equal(pointBetween(1, 9), 5);
  assert.equal(pointBetween(3, 7), 5);
  assert.equal(pointBetween(2, 6), undefined);
  assert.equal(pointBetween(1, 8), undefined);
  assert.ok(drawablePattern([4, 7, 1, 2, 3]), '7 → 1 is fine once 4 is selected');
  assert.ok(!drawablePattern([7, 1, 2, 3, 6]), '7 → 1 would select 4 on the way');
  assert.ok(!isPatternShape([7, 4, 7, 2, 3]), 'every point at most once');
  assert.ok(!isPatternShape([0, 1, 2, 3, 4]) && !isPatternShape([1.5]) && !isPatternShape('7-4-1-2-3') && !isPatternShape([]));
  // Order matters: the same points in reverse are a different pattern.
  assert.equal(matchPattern([7, 4, 1, 2, 3]), 'orbital-strike');
  assert.equal(matchPattern([3, 2, 1, 4, 7]), undefined);
  assert.equal(matchPattern([7, 4, 1, 2, 3], ['supply']), undefined, 'only offered equipment matches');
  const broken = { ...TACTICAL, supply: { ...TACTICAL.supply, pattern: [7, 4, 1, 2, 3] }, barrage: { ...TACTICAL.barrage, pattern: [7, 1, 2] } };
  const issues = tacticalCatalogIssues(broken);
  assert.ok(issues.some((issue) => issue.includes('schon an orbital-strike vergeben')));
  assert.ok(issues.some((issue) => issue.includes('mindestens 5')));
  assert.ok(issues.some((issue) => issue.includes('nicht zeichenbar')));
});

test('strike damage: full 3500 up to 3 m, linear to 20 % at 12 m, nothing beyond', () => {
  assert.equal(strikeFalloff(0, STRIKE), 1);
  assert.equal(strikeFalloff(3, STRIKE), 1);
  assert.ok(Math.abs(strikeFalloff(7.5, STRIKE) - .6) < 1e-9);
  assert.ok(Math.abs(strikeFalloff(12, STRIKE) - .2) < 1e-9);
  assert.equal(strikeFalloff(12.01, STRIKE), 0);
  const g = { id: 1, x: 0, y: .09, z: 0, detonates: 0 };
  const at = (distance: number) => blastDamage(g, distance, .09, 0, undefined, strikeGrenade);
  assert.equal(at(1), 3500);
  assert.equal(at(3), 3500);
  assert.equal(at(7.5), 2100);
  assert.equal(at(12), 700);
  assert.equal(at(12.2), 0);
  // Cover: a solid between the strike and the target blocks it, open flanks do not.
  const world = { ...BODENBRUCH.world, terrain: undefined, obstacles: [{ x: 5, z: 0, halfX: .5, halfZ: 2, height: 3, kind: 'rock' as const }] };
  assert.equal(blastDamage(g, 8, .5, 0, world, strikeGrenade), 0);
  assert.ok(blastDamage(g, 0, .5, 8, world, strikeGrenade) > 0);
  // A strike on a rock reaches past its edge.
  const rock = { ...world, obstacles: [{ x: 0, z: 0, halfX: 1.5, halfZ: 1.5, height: 2, kind: 'rock' as const }] };
  assert.ok(blastDamage({ ...g, y: 2 }, 6, .5, 0, rock, strikeGrenade) > 0);
});

test('the strike hits own mission structures with the full factor, grenades with half', () => {
  const drop = (grenade: EffectiveGrenade) => {
    const { mission, host } = deployedSquad();
    const mast = Reflect.get(mission, 'structures').get('alpha-mast');
    const before = mast.hp;
    Reflect.apply(Reflect.get(mission, 'onBlast'), mission, [{ id: 1, x: mast.x + 12, y: .1, z: mast.z, detonates: mission.tick }, host.id, grenade]);
    return before - mast.hp;
  };
  const full = drop(strikeGrenade);
  const half = drop({ ...strikeGrenade, strike: { ...STRIKE, structureFactor: .5 } });
  assert.ok(full > 0);
  assert.ok(Math.abs(full - 2 * half) <= 1, `full ${full}, half ${half}`);
});

test('the pad walks without sprint or fire; wrong patterns report and keep it open; the right one draws the OBD-7', () => {
  const { mission, host, pilot } = ready();
  const ammo = host.ammo;
  pilot.step(1, { tactical: 'open', sprint: true, fire: true, forward: 1 });
  assert.equal(mission.tacticalState(host)?.mode, 'pad');
  assert.equal(host.input.sprint, false, 'the pad walks');
  pilot.step(6, { sprint: true, fire: true, forward: 1 });
  assert.equal(host.ammo, ammo, 'no shot while drawing');
  assert.equal(host.input.sprint, false);
  pilot.step(1, { equipment: 'grenade', fire: true });
  assert.equal(host.equipment.action, undefined, 'no equipment while the pad is open');

  assert.equal(pilot.pattern([3, 2, 1, 4, 7]), false);
  assert.equal(pilot.feedback.at(-1), 'tactical-wrong');
  assert.equal(pilot.pattern([7, 4, 1]), false, 'too short is wrong as well');
  assert.equal(pilot.feedback.at(-1), 'tactical-wrong');
  assert.equal(mission.tacticalState(host)?.mode, 'pad', 'the pad stays open after a wrong pattern');
  assert.equal(mission.tacticalPattern(host.id, { pattern: ORBITAL.pattern, life: host.life + 1 }), false, 'stale life');
  assert.equal(mission.tacticalPattern(host.id, 'junk'), false);

  assert.ok(pilot.pattern(ORBITAL.pattern));
  assert.equal(pilot.feedback.at(-1), 'tactical-armed');
  const state = mission.tacticalState(host)!;
  assert.equal(state.mode, 'armed');
  assert.equal(state.equipment, 'orbital-strike');
  assert.equal(state.readyAt! - mission.tick, Math.ceil(DESIGNATOR.drawSeconds * NET.tickHz));
  assert.equal(pilot.pattern(ORBITAL.pattern), false, 'a pattern needs an open pad');
  // The trigger still held from the stroke does not fire; the OBD-7 needs its draw time and a fresh press.
  pilot.step(1, { fire: true });
  assert.equal(mission.dartStates(), undefined);
  pilot.step(1);
  pilot.step(1, { fire: true });
  assert.equal(mission.dartStates(), undefined, 'still drawing');
  assert.equal(host.ammo, ammo);
});

test('Orbitalschlag: the dart sticks where it lands, the shell hits 3 s later and the cooldown runs 90 s from the shot', () => {
  const { mission, host, pilot, players } = ready(2);
  const ally = players[1];
  assert.ok(pilot.arm('orbital-strike'));
  const target = { x: host.x + 22, z: host.z + 4 };
  pilot.aimAt(target);
  const shotAt = mission.tick + 1;
  const call = pilot.fire();
  assert.ok(call, pilot.feedback.join(', '));
  assert.equal(call.kind, 'orbital-strike');
  assert.ok(Math.hypot(call.x - target.x, call.z - target.z) < 4.5, 'lands near the crosshair (slight drop)');
  assert.equal(call.arrivesAt - call.calledAt, ORBITAL.delaySeconds * NET.tickHz);
  const cooldown = mission.tacticalState(host)!.cooldowns!['orbital-strike']!;
  assert.equal(cooldown, shotAt + ORBITAL.cooldownSeconds * NET.tickHz, 'cooldown from the shot');
  const dart = mission.dartStates()![0];
  assert.equal(dart.stuckAt, call.calledAt);
  assert.ok(Math.hypot(dart.x - call.x, dart.z - call.z) < 1e-6);

  // Victims placed just before impact: Schaben at 1.5, 10.5 and 13.5 m, the ally at 10 m.
  while (mission.tick < call.arrivesAt) pilot.step(1);
  const near = mission.horde.spawn(call.x + 1.5, call.z, SCHABE_TYPE);
  const edge = mission.horde.spawn(call.x, call.z + 10.5, SCHABE_TYPE);
  const far = mission.horde.spawn(call.x - 13.5, call.z, SCHABE_TYPE);
  const ids = [near, edge, far].map((slot) => mission.horde.id[slot]);
  place(mission, ally, { x: call.x, z: call.z - 10 });
  ally.protectedUntil = 0;
  const blasts = [];
  for (let i = 0; i < 3; i++) {
    pilot.step(1, {}, false);
    blasts.push(...mission.combatEvents.filter((event) => event.type === 'blast'));
  }
  assert.equal(blasts.length, 1);
  assert.equal(blasts[0].type === 'blast' && blasts[0].radius, STRIKE.outerRadius);
  assert.equal(blasts[0].type === 'blast' && blasts[0].grenade, 'orbital-strike');
  const alive = (id: number) => [...mission.horde.active.slice(0, mission.horde.count)].some((slot) => mission.horde.id[slot] === id);
  assert.ok(!alive(ids[0]) && !alive(ids[1]), 'the inner area and the edge kill');
  assert.ok(alive(ids[2]), 'beyond 12 m nothing');
  assert.equal(ally.hp, 0, 'friendly fire within 12 m is lethal (30 % of 700+)');
  assert.ok(host.hp > 0, 'the caller far away is untouched');

  // Cooldown: the pattern is right but the strike is not ready.
  pilot.step(1, { tactical: 'open' });
  assert.equal(pilot.pattern(ORBITAL.pattern), false);
  assert.equal(pilot.feedback.at(-1), 'tactical-cooldown');
  pilot.step(1, { tactical: 'close' });
  assert.equal(mission.tacticalState(host)?.mode, undefined);
  while (mission.tick < cooldown) pilot.step(1);
  assert.ok(pilot.arm('orbital-strike'), 'ready again after 90 s');
});

test('a dart in an enemy marks where the enemy stood; the mark rides along, the strike does not follow', () => {
  const { mission, host, pilot } = ready();
  assert.ok(pilot.arm('orbital-strike'));
  const slot = mission.horde.spawn(host.x + 18, host.z, SCHABE_TYPE);
  const id = mission.horde.id[slot];
  pilot.aimAt({ x: host.x + 18, y: .35, z: host.z });
  const at = { x: mission.horde.x[slot], z: mission.horde.z[slot] };
  const call = pilot.fire(false);
  assert.ok(call, pilot.feedback.join(', '));
  const dart = mission.dartStates()!.find(({ id: dartId }) => dartId)!;
  assert.equal(dart.enemy, id, 'stuck in the Schabe');
  assert.ok(Math.hypot(call.x - at.x, call.z - at.z) < 1.5, 'target where the enemy stood');
  const marked = { x: call.x, z: call.z };
  for (let i = 0; i < NET.tickHz; i++) pilot.step(1, {}, false);
  const live = mission.horde.active.slice(0, mission.horde.count).find((s) => mission.horde.id[s] === id);
  const later = mission.dartStates()!.find(({ enemy }) => enemy === id);
  if (live !== undefined && later) {
    assert.ok(Math.hypot(later.x - mission.horde.x[live], later.z - mission.horde.z[live]) < 1e-6, 'the dart rides along');
  }
  const current = mission.snapshot().support!.calls.find(({ id: callId }) => callId === call.id)!;
  assert.deepEqual({ x: current.x, z: current.z }, marked, 'the strike stays where it was marked');
});

test('a miss or a blocked sky calls nothing and gives the cooldown back', () => {
  const spot = openSpot(BODENBRUCH.world);
  const span = { x: spot.x + 20, z: spot.z, halfX: 6, halfZ: 6, height: 7, bottom: 5.5, kind: 'arch-span' as const };
  const world = { ...BODENBRUCH.world, obstacles: [...BODENBRUCH.world.obstacles, span] };
  const { mission, host, pilot } = ready(1, { ...BODENBRUCH, world });
  place(mission, host, spot);
  pilot.step(1);
  assert.ok(pilot.arm('orbital-strike'));
  pilot.pitch = .35; // Into the sky.
  assert.equal(pilot.fire(), undefined);
  assert.equal(pilot.feedback.at(-1), 'tactical-miss');
  assert.equal(mission.tacticalState(host)?.cooldowns, undefined, 'cooldown refunded');
  assert.ok(mission.dartStates()?.every((dart) => dart.void));

  assert.ok(pilot.arm('orbital-strike'), 'ready right away');
  pilot.aimAt({ x: span.x, z: span.z });
  assert.equal(pilot.fire(), undefined);
  assert.equal(pilot.feedback.at(-1), 'tactical-no-sky');
  assert.equal(mission.tacticalState(host)?.cooldowns, undefined);
  assert.equal(mission.snapshot().support, undefined, 'no call');
});

test('cancelling with STRG, the 15 s limit and death cost nothing', () => {
  const { mission, host, pilot } = ready();
  assert.ok(pilot.arm('orbital-strike'));
  pilot.step(1, { tactical: 'close' });
  assert.equal(mission.tacticalState(host), undefined, 'cancelled, no cooldown');
  assert.ok(pilot.arm('orbital-strike'));
  pilot.step(DESIGNATOR.armedSeconds * NET.tickHz);
  assert.ok(pilot.feedback.includes('tactical-expired'));
  assert.equal(mission.tacticalState(host), undefined);
  pilot.step(1, { tactical: 'open' });
  assert.equal(mission.tacticalState(host)?.mode, 'pad');
  host.protectedUntil = 0;
  host.hp = 0;
  pilot.step(1);
  assert.equal(mission.tacticalState(host), undefined, 'death closes the pad');
});

test('the tactical state and the darts travel in the player snapshot; inputs validate the command', () => {
  const { mission, host, pilot } = ready();
  assert.ok(pilot.arm('orbital-strike'));
  pilot.aimAt({ x: host.x + 15, z: host.z });
  pilot.step(1, { fire: true });
  let packet: PlayersSnapshot = playerSnapshot(mission, host.id);
  const own = packet.players.find(({ id }) => id === host.id)!;
  assert.ok(own.tactical?.cooldowns?.['orbital-strike']);
  assert.equal(packet.darts?.length, 1);
  assert.ok(packet.darts![0].launch, 'a flying dart carries its launch');
  for (let i = 0; i < NET.tickHz && !mission.dartStates()?.[0].stuckAt; i++) pilot.step(1);
  packet = playerSnapshot(mission, host.id);
  assert.ok(packet.darts![0].stuckAt && !packet.darts![0].launch);

  const base = { seq: 99, forward: 0, strafe: 0, yaw: 0, pitch: 0, sprint: false, fire: false };
  assert.equal(validateInput({ ...base, tactical: 'open' }, 0), undefined, 'needs the life');
  assert.equal(validateInput({ ...base, tactical: 'toggle', life: 1 }, 0), undefined);
  assert.equal(validateInput({ ...base, tactical: 'close', life: 1 }, 0)?.tactical, 'close');
  assert.deepEqual(TACTICAL_IDS, ['orbital-strike', 'supply', 'barrage', 'reinforcement']);
});
