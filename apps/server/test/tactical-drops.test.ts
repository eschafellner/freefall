import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ASSAULT_BREAKER_TYPE, DROP_ALTITUDE, JAEGER_TYPE, MULE, NET, REINFORCEMENT, SCHABE_TYPE, TACTICAL, dropAltitude, dropPhase,
  dropSpeed, insideMule, muleInReach, muleSupplyId,
} from '@freefall/shared';
import type { MuleSnapshot } from '@freefall/shared';
import { playerSnapshot } from '../src/networking/snapshots.ts';
import { Pilot, deployedSquad, muleTarget, openSpot, place, surfaceOf } from './support/tactical.ts';

function ready(count = 1) {
  const squad = deployedSquad(count);
  const spot = openSpot(surfaceOf(squad.mission), 40);
  squad.players.forEach((player, i) => place(squad.mission, player, { x: spot.x + i * 2.5, z: spot.z }));
  const pilot = new Pilot(squad.mission, squad.host);
  pilot.step(2);
  return { ...squad, pilot, spot };
}

const quiet = (mission: ReturnType<typeof deployedSquad>['mission']) => mission.director.halt?.(mission.tick);

test('the falling curve: about 240 m in 6 s, the jetpack brakes to a soft touchdown', () => {
  assert.ok(DROP_ALTITUDE > 200 && DROP_ALTITUDE < 280, String(DROP_ALTITUDE));
  assert.equal(dropAltitude(0), DROP_ALTITUDE);
  assert.equal(dropAltitude(REINFORCEMENT.fallSeconds), 0);
  let last = Infinity;
  for (let t = 0; t <= REINFORCEMENT.fallSeconds; t += .1) {
    const altitude = dropAltitude(t);
    assert.ok(altitude <= last + 1e-9, 'falls monotonically');
    last = altitude;
  }
  assert.ok(dropSpeed(4.5) > 45, 'near terminal speed before the burn');
  assert.ok(Math.abs(dropSpeed(REINFORCEMENT.fallSeconds) - REINFORCEMENT.touchdownSpeed) < 1e-9);
  assert.ok(dropAltitude(REINFORCEMENT.fallSeconds - REINFORCEMENT.brakeSeconds) < 40, 'the jetpack fires close to the ground');
  const drop = { start: 0, land: REINFORCEMENT.fallSeconds * NET.tickHz };
  assert.equal(dropPhase(drop, 10), 'fall');
  assert.equal(dropPhase(drop, drop.land - 5), 'brake');
  assert.equal(dropPhase(drop, drop.land), 'landed');
});

test('MULE: the container falls at the dart, crushes everything below it, stays as cover and starts the team countdown', () => {
  const { mission, host, players: [, mate], pilot } = ready(2);
  quiet(mission);
  const target = muleTarget(mission, host);
  assert.ok(pilot.arm('supply'), pilot.feedback.join(', '));
  pilot.aimAt(target);
  const call = pilot.fire();
  assert.ok(call?.axis, 'the MULE lands: ' + pilot.feedback.join(', '));
  assert.equal(call.kind, 'supply');
  assert.ok(mission.snapshot().support!.cooldowns!.supply! >= call.calledAt + TACTICAL.supply.cooldownSeconds * NET.tickHz - NET.tickHz);
  const footprint = { x: call.x, z: call.z, axis: call.axis };
  const along = (d: number) => call.axis === 'x' ? { x: call.x + d, z: call.z } : { x: call.x, z: call.z + d };
  const across = (d: number) => call.axis === 'x' ? { x: call.x, z: call.z + d } : { x: call.x + d, z: call.z };
  // Unter dem Container: Schabe, Assaultbreaker, ein Nest und ein Kamerad ohne Schutz. Daneben: eine Schabe.
  const h = mission.horde;
  const under = [h.spawn(along(4).x, along(4).z, SCHABE_TYPE), h.spawn(along(-3).x, along(-3).z, ASSAULT_BREAKER_TYPE)].map((slot) => h.id[slot]);
  const outside = h.id[h.spawn(across(MULE.width / 2 + 2.5).x, across(MULE.width / 2 + 2.5).z, SCHABE_TYPE)];
  const nests = Reflect.get(mission, 'director').nests;
  const nest = nests.create(along(-5), mission.tick);
  place(mission, mate, along(1));
  mate.protectedUntil = 0;
  while (mission.tick < call.arrivesAt) { pilot.step(1, {}, false); h.hp.fill(1e6); }
  pilot.step(1, {}, false);
  const alive = new Set(h.active.slice(0, h.count).map((slot) => h.id[slot]));
  assert.ok(under.every((id) => !alive.has(id)), 'everything below dies, the Assaultbreaker too');
  assert.ok(alive.has(outside), 'beside the container is safe');
  assert.equal(mate.hp, 0, 'friendly operators under it die');
  assert.ok(!nests.active.has(nest.id), 'the nest below is destroyed');
  const mules = mission.snapshot().support!.mules!;
  assert.equal(mules.length, 1);
  assert.equal(mules[0].axis, call.axis);
  const obstacle = surfaceOf(mission).obstacles.find((o) => o.kind === 'container' && o.x === call.x && o.z === call.z);
  assert.ok(obstacle, 'the container is a collider of the mission surface');
  assert.equal(Math.max(obstacle.halfX, obstacle.halfZ), MULE.length / 2);

  // Ein Operator läuft nicht durch den Container.
  place(mission, host, across(MULE.width / 2 + 3));
  const yaw = call.axis === 'x' ? (host.z > call.z ? 0 : Math.PI) : (host.x > call.x ? -Math.PI / 2 : Math.PI / 2);
  pilot.yaw = yaw;
  pilot.step(NET.tickHz * 2, { forward: 1 }, false);
  assert.ok(!insideMule(host, footprint), 'blocked by the container');

  // Wieder abrufbar erst nach dem Countdown.
  assert.equal(pilot.arm('supply'), false);
  assert.equal(pilot.feedback.at(-1), 'tactical-team-cooldown');
});

test('MULE: the walls open after 1.5 s; every operator refills completely twice, the squad at most eight times', () => {
  const { mission, host, pilot } = ready(1);
  quiet(mission);
  const target = muleTarget(mission, host);
  assert.ok(pilot.arm('supply'));
  pilot.aimAt(target);
  const call = pilot.fire()!;
  assert.ok(call, pilot.feedback.join(', '));
  while (mission.tick <= call.arrivesAt) pilot.step(1);
  const mule = mission.snapshot().support!.mules![0];
  const side = mule.axis === 'x' ? { x: mule.x + 2, z: mule.z + MULE.width / 2 + 1 } : { x: mule.x + MULE.width / 2 + 1, z: mule.z + 2 };
  place(mission, host, side);
  assert.ok(muleInReach(host, mule));
  const empty = () => Object.assign(host.equipment, { grenades: 0, stims: 0, magazines: { primary: 0, secondary: 0 } });
  empty();
  pilot.step(1);
  assert.equal(mission.interact(host.id), false, 'closed right after the impact');
  for (const { code } of mission.drainFeedback()) pilot.feedback.push(code);
  assert.equal(pilot.feedback.at(-1), 'mule-closed');
  while (mission.tick < mule.opensAt) pilot.step(1);
  const take = () => {
    Reflect.get(mission, 'lastInteraction').delete(host);
    const accepted = mission.interact(host.id);
    pilot.step(Reflect.get(mission, 'balance').resupply.interactionTicks + 2);
    return accepted;
  };
  assert.ok(take(), pilot.feedback.join(', '));
  const { primary, secondary } = host.loadout.weapons;
  assert.equal(host.equipment.magazines.primary, primary.maxReserve, 'full primary reserve');
  assert.equal(host.equipment.magazines.secondary, secondary.maxReserve);
  assert.equal(host.equipment.grenades, host.loadout.grenade.capacity);
  assert.equal(host.equipment.stims, host.loadout.medical.maxCharges);
  empty();
  assert.ok(take(), 'second refill');
  empty();
  assert.equal(take(), false, 'two per operator');
  const snapshot: MuleSnapshot = mission.snapshot().support!.mules![0];
  assert.equal(snapshot.uses[host.id], 2);
  assert.equal(snapshot.used, 2);
  const depot = Reflect.get(Reflect.get(mission, 'support'), 'depot');
  const internal = Reflect.get(depot, 'mules')[0];
  internal.uses[host.id] = 0;
  internal.used = MULE.maxUses;
  assert.equal(depot.blocker(host, muleSupplyId(mule.id), mission.tick), 'mule-empty', 'eight for the whole squad');
});

test('MULE: no flat, free ground at the dart calls nothing and gives the countdown back', () => {
  const { mission, host, pilot } = ready(1);
  quiet(mission);
  const target = muleTarget(mission, host);
  assert.ok(pilot.arm('supply'));
  pilot.aimAt(target);
  const call = pilot.fire()!;
  while (mission.tick <= call.arrivesAt) pilot.step(1);
  // Ein Relais setzt den Countdown zurück; ein zweiter MULE auf dem ersten findet keinen Platz.
  Reflect.get(mission, 'support').grant(['supply'], host, 'test', mission.tick);
  pilot.step(NET.tickHz * 3);
  assert.ok(pilot.arm('supply'), pilot.feedback.join(', '));
  pilot.aimAt({ x: call.x, z: call.z });
  assert.equal(pilot.fire(), undefined);
  assert.equal(pilot.feedback.at(-1), 'tactical-no-ground');
  assert.equal(mission.snapshot().support!.cooldowns?.supply, undefined, 'countdown refunded');
  assert.equal(mission.snapshot().support!.mules!.length, 1);
});

test('reinforcement: the fallen jump high above the dart, steer a little, land, kill small enemies and lose the jetpack', () => {
  const { mission, host, players: [, first, second], pilot } = ready(3);
  quiet(mission);
  assert.equal(pilot.arm('reinforcement'), false, 'nobody has fallen');
  assert.equal(pilot.feedback.at(-1), 'tactical-no-fallen');
  for (const mate of [first, second]) { mate.protectedUntil = 0; mate.hp = 0; }
  const lives = [first.life, second.life];
  pilot.step(NET.tickHz * 3);
  assert.ok(pilot.arm('reinforcement'), pilot.feedback.join(', '));
  const target = muleTarget(mission, host, 16);
  pilot.aimAt(target);
  const call = pilot.fire();
  assert.ok(call, pilot.feedback.join(', '));
  assert.equal(call.kind, 'reinforcement');
  assert.deepEqual([...call.operators!].sort(), [first.id, second.id].sort());
  assert.equal(call.arrivesAt - call.calledAt, REINFORCEMENT.fallSeconds * NET.tickHz);
  assert.ok(mission.snapshot().support!.cooldowns!.reinforcement);
  for (const [k, mate] of [first, second].entries()) {
    assert.ok(mate.hp > 0 && mate.life === lives[k] + 1, 'back in a new life');
    assert.ok(mate.drop && mate.drop.land === call.arrivesAt);
    assert.ok(Math.hypot(mate.x - call.x, mate.z - call.z) <= REINFORCEMENT.spread + .01);
  }
  assert.ok(Math.hypot(first.x - second.x, first.z - second.z) > 1, 'spread around the mark');
  const packet = playerSnapshot(mission, host.id);
  assert.deepEqual(packet.players.find(({ id }) => id === first.id)?.drop, { start: call.calledAt, land: call.arrivesAt });
  // Im Fall: kein Ziel für den Schwarm, lenkt mit WASD höchstens 10 m.
  const anchor = { x: first.x, z: first.z };
  const steer = new Pilot(mission, first);
  steer.yaw = 0;
  steer.step(NET.tickHz, { forward: 1 }, false);
  assert.equal(Reflect.get(mission, 'targetPlayers')[first.slot], undefined, 'not a target while falling');
  const h = mission.horde;
  while (mission.tick < call.arrivesAt - 1) steer.step(1, { forward: 1 }, false);
  const travelled = Math.hypot(first.x - anchor.x, first.z - anchor.z);
  assert.ok(travelled > 5 && travelled <= REINFORCEMENT.steerRadius + 1e-6, String(travelled));
  // Kurz vor der Landung: kleine und große Gegner an der Landestelle.
  const small = [h.spawn(first.x + 1, first.z, SCHABE_TYPE), h.spawn(first.x, first.z + 1.5, JAEGER_TYPE)].map((slot) => h.id[slot]);
  const big = h.id[h.spawn(first.x - 1.5, first.z, ASSAULT_BREAKER_TYPE)];
  steer.step(2, {}, false);
  assert.ok(first.drop?.at, 'landed');
  const alive = new Set(h.active.slice(0, h.count).map((slot) => h.id[slot]));
  assert.ok(small.every((id) => !alive.has(id)), 'the landing kills smaller enemies');
  assert.ok(alive.has(big), 'the Assaultbreaker survives the landing');
  assert.ok(first.protectedUntil >= call.arrivesAt + first.loadout.respawnProtectionTicks);
  // Danach normale Steuerung.
  const before = { x: first.x, z: first.z };
  steer.step(NET.tickHz, { forward: 1 }, false);
  assert.ok(Math.hypot(first.x - before.x, first.z - before.z) > 1, 'walks after the landing');
  // Das Jetpack liegt eine Weile, dann ist der Fall vorbei.
  for (let i = 0; i < REINFORCEMENT.jetpackSeconds * NET.tickHz; i++) mission.step();
  assert.equal(first.drop, undefined);
});
