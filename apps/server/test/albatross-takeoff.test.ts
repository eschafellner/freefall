import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ALBATROSS, BALLOON, BODENBRUCH, BOARDING_TICKS, CARRIER_SHIP, CARRIER_WORLD, LANDING_STAGE_TICKS, NET, SCHABE_TYPE,
  inAlbatross, landingShip, missionGround, newPosture, overlapsObstacle, thrusterStrikePoints,
} from '@freefall/shared';
import type { MissionEvent, Obstacle, PositionXZ, WorldDefinition } from '@freefall/shared';
import { MissionInstance } from '../src/mission/MissionInstance.ts';
import type { SimPlayer } from '../src/simulation/Player.ts';

/** Bodenbruch without patrols, nests or breaches: only the enemies a test spawns itself. */
const QUIET = { ...BODENBRUCH, world: { ...BODENBRUCH.world, initialNests: [], patrolRegions: [], breachRegions: [] } };
const OPERATOR_RADIUS = .42;

function advance(mission: MissionInstance, count: number): void {
  for (let i = 0; i < count; i++) mission.step();
}

function landed(definition = QUIET, count = 1) {
  const mission = new MissionInstance(51296, definition);
  const players = Array.from({ length: count }, (_, index) => mission.addPlayer(index ? String(index) : 'host'));
  const [player] = players;
  Object.assign(player, { x: 0, z: 3 });
  assert.ok(mission.select(player.id, { planetId: 'dev-ault', missionId: mission.definition.id, difficultyId: 'easy' }));
  assert.ok(mission.start(player.id));
  for (const member of players) {
    Object.assign(member, { ...CARRIER_SHIP, x: member.slot % 2 ? 1 : -1 });
    assert.ok(mission.action(member.id, 'ready'));
  }
  advance(mission, BOARDING_TICKS + LANDING_STAGE_TICKS + 1);
  const ship = mission.snapshot().albatross!;
  return { mission, player, players, ship };
}

function unlockExtraction(mission: MissionInstance, player: SimPlayer): void {
  assert.ok(mission.debug(player.id, 'objectives'));
  advance(mission, 2);
  assert.equal(mission.state, 'EXTRACTION_AVAILABLE');
}

function requestTakeoff(mission: MissionInstance, player: SimPlayer, ship: PositionXZ): void {
  Object.assign(player, { x: ship.x, z: ship.z + 1, protectedUntil: Infinity });
  advance(mission, 6);
  assert.ok(mission.interact(player.id), 'E in the cabin requests the start');
  assert.equal(mission.snapshot().extraction?.method, 'albatross');
}

const pods = (world: WorldDefinition, ship: PositionXZ): Obstacle[] => ALBATROSS.thrusters.map(({ x, z }) =>
  world.obstacles.find((obstacle) => obstacle.x === ship.x + x && obstacle.z === ship.z + z)!);

const withoutConvicts = (mission: MissionInstance) => {
  for (const member of (mission as unknown as { convicts: { members: { hp: number; state: string }[] } }).convicts.members) {
    member.hp = 0;
    member.state = 'DEAD';
  }
};

test('the takeoff countdown lasts 60 s, shorter than the balloon, and alarms the swarm at the ship', () => {
  assert.equal(ALBATROSS.launchTicks, 60 * NET.tickHz);
  assert.ok(ALBATROSS.launchTicks < BALLOON.countdownTicks, 'deliberately shorter than the balloon');
  const { mission, player, ship } = landed();
  unlockExtraction(mission, player);
  const director = mission.director as unknown as { alertHeat: number };
  const noises = (mission.director.patrols as unknown as { noises: { x: number; z: number }[] }).noises;
  const heat = director.alertHeat;
  const heard = noises.length;
  mission.drainEvents();
  requestTakeoff(mission, player, ship);
  assert.ok(director.alertHeat > heat, 'the engine start raises the alert heat like the balloon beacon');
  assert.ok(noises.slice(heard).some(({ x, z }) => x === ship.x && z === ship.z), 'patrols hear the start at the ship');
  const extraction = mission.snapshot().extraction!;
  assert.equal(extraction.endsAt - extraction.startedAt, ALBATROSS.launchTicks);
  assert.deepEqual(extraction.securedIds, [player.id], 'the operator in the cabin is aboard');
  assert.equal(ALBATROSS.spoolTicks, 10 * NET.tickHz, 'warning lamps and ignition ten seconds before liftoff');
  assert.ok(mission.drainEvents().some((event) => event.type === 'ExtractionStarted' && event.method === 'albatross'));
  advance(mission, ALBATROSS.launchTicks - 2);
  assert.equal(mission.snapshot().extraction?.phase, 'COUNTDOWN');
  advance(mission, 2);
  assert.equal(mission.snapshot().extraction?.phase, 'LIFT', 'complete squad aboard: no last call');
  assert.equal(mission.snapshot().extraction?.lastCallAt, undefined);
  advance(mission, ALBATROSS.liftTicks + 1);
  assert.deepEqual(mission.snapshot().result?.extractedOperatorIds, [player.id]);
});

test('the thruster pods are solid in the field and in the hangar and leave the cabin, ramp and landing slots free', () => {
  for (const [world, ship] of [[missionGround(BODENBRUCH.world), landingShip(BODENBRUCH.world.deployment)], [CARRIER_WORLD, CARRIER_SHIP]] as const) {
    for (const [index, pod] of pods(world, ship).entries()) {
      assert.ok(pod, `pod ${index} has a collider`);
      const thruster = ALBATROSS.thrusters[index];
      assert.ok(overlapsObstacle(ship.x + thruster.x, ship.z + thruster.z, pod, OPERATOR_RADIUS), 'the housing blocks');
      assert.ok(pod.height > 2.9 && pod.bottom === undefined, 'solid from the ground to the pod cap');
      // Strike points lie outside every collider, so the melee sight line reaches them.
      for (const point of thrusterStrikePoints(index)) {
        assert.ok(!world.obstacles.some((obstacle) => overlapsObstacle(ship.x + point.x, ship.z + point.z, obstacle, 0)));
      }
    }
    // Cabin, ramp lane and the operators' landing slots stay walkable.
    for (const [x, z] of [[0, 0], [0, 3], [-.9, 2], [.9, 4.8], [0, 6.5], [0, 8]]) {
      assert.ok(!pods(world, ship).some((pod) => overlapsObstacle(ship.x + x, ship.z + z, pod, OPERATOR_RADIUS)), `${x}/${z}`);
    }
  }
});

test('an operator walking into a thruster pod stops at its housing', () => {
  const { mission, player, ship } = landed();
  for (const [index, thruster] of ALBATROSS.thrusters.entries()) {
    const side = Math.sign(thruster.x);
    Object.assign(player, { x: ship.x + thruster.x + side * 3.5, z: ship.z + thruster.z });
    advance(mission, 2);
    for (let i = 0; i < 45; i++) {
      mission.receiveInput(player.id, { seq: player.input.seq + 1, forward: 1, strafe: 0, yaw: -side * Math.PI / 2, pitch: 0, sprint: false, fire: false });
      mission.step();
    }
    const face = ship.x + thruster.x + side * ALBATROSS.pod.half;
    assert.ok(side * (player.x - face) >= OPERATOR_RADIUS - .05, `pod ${index}: stopped outside (x=${player.x.toFixed(2)})`);
    assert.ok(side * (player.x - face) < OPERATOR_RADIUS + .3, `pod ${index}: walked up to the housing`);
  }
});

test('a Schabe at any face of a pod damages exactly that thruster', () => {
  for (const [index, thruster] of ALBATROSS.thrusters.entries()) {
    for (const point of thrusterStrikePoints(index)) {
      const { mission, ship } = landed();
      const out = { x: point.x - thruster.x, z: point.z - thruster.z };
      const length = Math.hypot(out.x, out.z);
      const x = ship.x + point.x + out.x / length * .35, z = ship.z + point.z + out.z / length * .35;
      const enemy = mission.horde.spawn(x, z, SCHABE_TYPE);
      mission.horde.yaw[enemy] = Math.atan2(-out.x, out.z);
      advance(mission, 2 + mission.enemyCombat.timing.windupTicks + mission.enemyCombat.timing.activeTicks);
      const after = mission.snapshot().albatross!;
      assert.equal(after.thrusters[index].state, 'DAMAGED', `thruster ${index} from ${point.x}/${point.z}`);
      assert.equal(after.hullHealth, ship.hullHealth);
      assert.ok(after.thrusters.every((engine, i) => i === index || engine.state === 'INTACT'));
    }
  }
});

test('the countdown survives three lost thrusters and aborts with the last one, leaving the balloon', () => {
  const { mission, player, ship } = landed();
  unlockExtraction(mission, player);
  requestTakeoff(mission, player, ship);
  mission.drainEvents();
  for (let i = 0; i < 6; i++) assert.ok(mission.debug(player.id, 'damage-thruster'));
  advance(mission, 30);
  let snapshot = mission.snapshot();
  assert.deepEqual(snapshot.albatross!.thrusters.map(({ state }) => state), ['DESTROYED', 'DESTROYED', 'DESTROYED', 'INTACT']);
  assert.equal(snapshot.albatross!.lifecycleState, 'DAMAGED');
  assert.ok(snapshot.albatross!.extractionAvailable);
  assert.equal(snapshot.extraction?.phase, 'COUNTDOWN', 'one thruster still lifts the ship');
  for (let i = 0; i < 2; i++) assert.ok(mission.debug(player.id, 'damage-thruster'));
  mission.step();
  snapshot = mission.snapshot();
  assert.equal(snapshot.albatross!.lifecycleState, 'DISABLED');
  assert.equal(mission.state, 'EXTRACTION_AVAILABLE');
  assert.equal(snapshot.extraction, undefined);
  const cancelled = mission.drainEvents().filter((event): event is Extract<MissionEvent, { type: 'ExtractionCancelled' }> => event.type === 'ExtractionCancelled');
  assert.deepEqual(cancelled.map(({ method, reason }) => ({ method, reason })), [{ method: 'albatross', reason: 'grounded' }]);
  // The ship stays grounded; the squad has to extract by balloon.
  advance(mission, 7);
  assert.equal(mission.interact(player.id), false);
  assert.equal(mission.action(player.id, 'albatross'), false);
  Object.assign(player, { x: ship.x - 1, z: ship.z + 21 });
  assert.ok(mission.action(player.id, 'balloon'));
  assert.equal(mission.snapshot().extraction?.method, 'balloon');
});

test('alerted enemies leave a distant operator for the thrusters during the countdown, an operator up close draws them back', () => {
  const { mission, player, ship } = landed();
  // Past the landing grace, in which patrols do not see operators at the landing zone.
  advance(mission, 7 * NET.tickHz);
  unlockExtraction(mission, player);
  withoutConvicts(mission);
  // The operator stands in the open west of the ship (inside the cabin the patrol would lose sight of them anyway).
  const field = { x: ship.x - 20, z: ship.z };
  Object.assign(player, { ...field, protectedUntil: Infinity });
  // Three Schaben outboard of the front port pod, alerted on that operator.
  const point = { x: ship.x - 9, z: ship.z - 2.9 };
  const patrols = mission.director.patrols;
  const group = patrols.create({ ...point, id: 'raid-test', radius: 4, route: { waypoints: [point] } }, 0);
  const slots = [0, 1, 2].map((i) => {
    const slot = mission.horde.spawn(point.x - i * .8, point.z + (i - 1) * .9, SCHABE_TYPE);
    patrols.attach(group, slot);
    return slot;
  });
  patrols.forceAlert(group, player, mission.tick);
  advance(mission, 3);
  const hunters = () => slots.filter((slot) => mission.horde.hp[slot] > 0 && group.caller !== slot);
  assert.ok(hunters().length >= 2);
  assert.ok(hunters().every((slot) => mission.horde.target[slot] === player.slot), 'before the start they hunt the operator');
  // Request the start from the cabin and step straight back out.
  Object.assign(player, { x: ship.x, z: ship.z + 1 });
  assert.ok(mission.interact(player.id));
  Object.assign(player, field);
  advance(mission, 1);
  assert.equal(mission.snapshot().extraction?.phase, 'COUNTDOWN');
  assert.ok(hunters().every((slot) => mission.horde.target[slot] === -1), 'the start turns them on the thrusters');
  let damaged = false;
  for (let i = 0; i < 12 * NET.tickHz && !damaged; i++) {
    mission.step();
    damaged = mission.snapshot().albatross!.thrusters.some(({ health, maxHealth }) => health < maxHealth);
  }
  assert.ok(damaged, 'a thruster takes damage');
  assert.equal(mission.snapshot().albatross!.hullHealth, ship.hullHealth, 'the countdown raid goes for the thrusters only');
  // A raider that already gnaws at a pod stays on it; one that meets the operator on its way is drawn back.
  const [raider] = hunters();
  assert.ok(!inAlbatross(player, ship));
  mission.horde.x[raider] = player.x + 1.2;
  mission.horde.z[raider] = player.z;
  advance(mission, 8);
  assert.equal(mission.horde.target[raider], player.slot);
  assert.equal(mission.snapshot().extraction?.phase, 'COUNTDOWN');
});

test('the cabin detects who is aboard, in any stance, and nobody has to secure', () => {
  const { mission, player, players: [, wing, third] } = landed(QUIET, 3);
  unlockExtraction(mission, player);
  const ship = mission.snapshot().albatross!;
  for (const member of [wing, third]) Object.assign(member, { x: ship.x + 3, z: ship.z + 14, protectedUntil: Infinity });
  requestTakeoff(mission, player, ship);
  advance(mission, 1);
  assert.deepEqual(mission.snapshot().extraction?.securedIds, [player.id]);
  assert.equal(mission.action(wing.id, 'secure'), false, 'there is no securing aboard the Albatross');
  // Walking in counts, walking out does not; stance does not matter inside the cabin.
  Object.assign(wing, { x: ship.x - 1, z: ship.z + 2 });
  wing.posture = { ...newPosture(), current: 'PRONE' };
  advance(mission, 1);
  assert.deepEqual(mission.snapshot().extraction?.securedIds, [player.id, wing.id]);
  Object.assign(player, { x: ship.x, z: ship.z + 9 });
  advance(mission, 1);
  assert.deepEqual(mission.snapshot().extraction?.securedIds, [wing.id]);
  // Dead operators are not waited for.
  third.hp = 0;
  Object.assign(player, { x: ship.x, z: ship.z + 1 });
  mission.drainEvents();
  advance(mission, ALBATROSS.launchTicks);
  assert.equal(mission.snapshot().extraction?.phase, 'LIFT');
  assert.equal(mission.snapshot().extraction?.lastCallAt, undefined);
  assert.ok(!mission.drainEvents().some(({ type }) => type === 'ExtractionLastCall'));
  advance(mission, ALBATROSS.liftTicks + 1);
  assert.deepEqual(mission.snapshot().result?.extractedOperatorIds, [player.id, wing.id]);
});

test('an incomplete squad gets one last call of five seconds, then the ship leaves with whoever is aboard', () => {
  for (const latecomer of [true, false]) {
    const { mission, player, players: [, wing] } = landed(QUIET, 2);
    unlockExtraction(mission, player);
    const ship = mission.snapshot().albatross!;
    Object.assign(wing, { x: ship.x + 4, z: ship.z + 12, protectedUntil: Infinity });
    requestTakeoff(mission, player, ship);
    const { endsAt } = mission.snapshot().extraction!;
    mission.drainEvents();
    advance(mission, endsAt - mission.tick);
    let extraction = mission.snapshot().extraction!;
    assert.equal(extraction.phase, 'COUNTDOWN');
    assert.equal(extraction.lastCallAt, endsAt);
    assert.equal(extraction.endsAt, endsAt + ALBATROSS.lastCallTicks);
    const calls = mission.drainEvents().filter((event): event is Extract<MissionEvent, { type: 'ExtractionLastCall' }> => event.type === 'ExtractionLastCall');
    assert.deepEqual(calls.map(({ missing, departsAt }) => ({ missing, departsAt })), [{ missing: 1, departsAt: endsAt + ALBATROSS.lastCallTicks }]);
    if (latecomer) {
      advance(mission, 3 * NET.tickHz);
      Object.assign(wing, { x: ship.x + 1, z: ship.z + 3 });
    }
    advance(mission, endsAt + ALBATROSS.lastCallTicks - mission.tick);
    extraction = mission.snapshot().extraction!;
    assert.equal(extraction.phase, 'LIFT', 'only one last call');
    assert.deepEqual(extraction.securedIds, latecomer ? [player.id, wing.id] : [player.id]);
    advance(mission, ALBATROSS.liftTicks + 1);
    assert.deepEqual(mission.snapshot().result?.extractedOperatorIds, latecomer ? [player.id, wing.id] : [player.id]);
  }
});

test('with nobody aboard after the last call the Albatross leaves empty and only the balloon is left', () => {
  const { mission, player, ship } = landed();
  unlockExtraction(mission, player);
  requestTakeoff(mission, player, ship);
  Object.assign(player, { x: ship.x, z: ship.z + 12 });
  mission.drainEvents();
  advance(mission, ALBATROSS.launchTicks + ALBATROSS.lastCallTicks);
  let snapshot = mission.snapshot();
  assert.equal(snapshot.extraction?.phase, 'LIFT', 'the ship lifts off without anyone');
  assert.deepEqual(snapshot.extraction?.securedIds, []);
  advance(mission, ALBATROSS.liftTicks);
  snapshot = mission.snapshot();
  assert.equal(mission.state, 'EXTRACTION_AVAILABLE');
  assert.equal(snapshot.result, undefined, 'the mission goes on');
  assert.equal(snapshot.extraction, undefined);
  assert.equal(snapshot.albatross?.lifecycleState, 'DEPARTED');
  assert.equal(snapshot.albatross?.extractionAvailable, false);
  assert.ok(snapshot.albatross?.supply?.every(({ state }) => state !== 'READY'), 'no resupply from a ship that is gone');
  const events = mission.drainEvents();
  assert.ok(events.some(({ type }) => type === 'ExtractionLastCall'));
  assert.deepEqual(events.filter((event): event is Extract<MissionEvent, { type: 'ExtractionCancelled' }> => event.type === 'ExtractionCancelled')
    .map(({ reason }) => reason), ['departed']);
  // The ship cannot be requested again, damaged or attacked.
  Object.assign(player, { x: ship.x, z: ship.z + 1 });
  advance(mission, 7);
  assert.equal(mission.interact(player.id), false);
  assert.equal(mission.action(player.id, 'albatross'), false);
  assert.equal(mission.debug(player.id, 'damage-thruster'), false);
  const albatross = (mission as unknown as { albatross: { targets: { hp: number }[] } }).albatross;
  assert.ok(albatross.targets.every(({ hp }) => hp === 0));
  // Its hull and pods no longer collide: walking west through the former cabin wall and the port pods.
  Object.assign(player, { x: ship.x + 1, z: ship.z - 2.9 });
  for (let i = 0; i < 45; i++) {
    mission.receiveInput(player.id, { seq: player.input.seq + 1, life: player.life, forward: 1, strafe: 0, yaw: -Math.PI / 2, pitch: 0, sprint: false, fire: false });
    mission.step();
  }
  assert.ok(player.x < ship.x - 6, `walked through the empty landing site (x=${(player.x - ship.x).toFixed(2)})`);
  // The balloon still extracts the squad.
  Object.assign(player, { x: ship.x - 1, z: ship.z + 21 });
  advance(mission, 2);
  assert.ok(mission.action(player.id, 'balloon'));
  assert.ok(mission.debug(player.id, 'fighter'));
  advance(mission, 2 + BALLOON.approachTicks + BALLOON.liftTicks);
  assert.deepEqual(mission.snapshot().result?.extractedOperatorIds, [player.id]);
  assert.equal(mission.snapshot().result?.extractionMethod, 'balloon');
});
