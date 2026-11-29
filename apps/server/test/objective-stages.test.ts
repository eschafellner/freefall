import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BODENBRUCH, BOARDING_TICKS, BREACHER_TYPE, CARRIER_SHIP, DIFFICULTIES, LANDING_STAGE_TICKS, NET, STAGE_RULES, carryMobility, uplinkSeconds,
} from '@freefall/shared';
import type { MissionDefinition, MissionEvent, ObjectiveDefinition, ObjectiveSnapshot, TaskSnapshot } from '@freefall/shared';
import { CarrySystem } from '../src/mission/CarryItems.ts';
import { MissionInstance } from '../src/mission/MissionInstance.ts';
import { MissionStructures } from '../src/mission/MissionStructures.ts';
import { ObjectiveManager } from '../src/mission/ObjectiveManager.ts';
import { createPlayer } from '../src/simulation/Player.ts';
import type { SimPlayer } from '../src/simulation/Player.ts';

// A relay site on the Alpha location of Operation Bodenbruch (open ground, flat).
const mast = { id: 'mast', label: 'Antennenmast', x: -100, z: 34, radius: .8, maxHp: 400, repairSeconds: 6, repairRestore: .4 };
const box = { x: -104, z: 30, radius: 1.8 };
const RELAY = {
  id: 'relay', kind: 'staged', label: 'Relaisstation', x: -100, z: 34, radius: 12, structures: [mast],
  stages: [
    { id: 'diagnose', label: 'Lage erfassen', tasks: [{ id: 'console', kind: 'interact', label: 'Diagnose', x: -98, z: 34, radius: 2 }] },
    { id: 'repair', label: 'Instandsetzen', tasks: [
      { id: 'cable', kind: 'interact', label: 'Schaltkasten', ...box, holdSeconds: 4 },
      { id: 'power', kind: 'deliver', label: 'Brennstoffzelle', item: 'fuel-cell', sources: [{ x: -110, z: 38 }], x: -98, z: 37, radius: 2 },
      { id: 'align', kind: 'sync', label: 'Ausrichtung', points: [{ x: -94, z: 31, radius: 1.8 }, { x: -106, z: 37, radius: 1.8 }],
        windowSeconds: 1.5, soloWindowSeconds: 8 },
    ] },
    { id: 'uplink', label: 'Uplink', tasks: [{ id: 'uplink', kind: 'uplink', label: 'Uplink', structure: 'mast', x: -100, z: 34, radius: 9,
      seconds: 20, overload: { minSeconds: 5, maxSeconds: 6, holdSeconds: 2, points: [box] } }] },
  ],
} as const satisfies ObjectiveDefinition;

const at = (player: SimPlayer, point: { x: number; z: number }) => Object.assign(player, { x: point.x, z: point.z, y: 0 });
const task = (snapshot: ObjectiveSnapshot[], id: string): TaskSnapshot =>
  snapshot.find(({ id: objective }) => objective === 'relay')!.tasks!.find((entry) => entry.id === id)!;

function runtime(definitions: readonly ObjectiveDefinition[] = [RELAY], level = 2) {
  const events: MissionEvent[] = [];
  const feedback: string[] = [];
  const structures = new MissionStructures(definitions.flatMap((entry) => entry.kind === 'staged' ? entry.structures ?? [] : []), (event) => events.push(event));
  const carry = new CarrySystem();
  let seed = 7;
  const manager = new ObjectiveManager(definitions, (event) => events.push(event), {
    feedback: (id, code) => feedback.push(id + ':' + code), random: () => (seed = (seed * 9301 + 49297) % 233280) / 233280,
    structures, carry, difficultyLevel: level,
  });
  const players = [createPlayer('a', 0, 0), createPlayer('b', 1, 0)];
  return { manager, events, feedback, structures, carry, players };
}

function run(manager: ObjectiveManager, from: number, count: number, living: readonly SimPlayer[]): number {
  for (let tick = from; tick < from + count; tick++) manager.update(tick, 0, living);
  return from + count;
}

test('a staged objective runs its stages in order and reports each stage', () => {
  const { manager, events, players: [a] } = runtime();
  manager.start(1);
  const relay = () => manager.snapshot()[0];
  assert.equal(relay().state, 'available');
  assert.equal(relay().stage, 0);
  assert.equal(manager.interact(at(a, { x: -120, z: 34 }), 2), false, 'out of reach');
  assert.equal(manager.interact(at(a, { x: -98, z: 34 }), 2), true);
  assert.equal(relay().stage, 1);
  assert.deepEqual(relay().tasks!.map(({ id, state }) => [id, state]), [['cable', 'available'], ['power', 'available'], ['align', 'available']]);
  assert.deepEqual(events.filter((event) => event.type === 'ObjectiveStageStarted').map((event) => event.type === 'ObjectiveStageStarted' && event.stage), [0, 1]);
  assert.equal(manager.allPrimaryComplete, false);
});

test('a held interaction completes after its time and breaks on damage, fire or leaving', () => {
  const { manager, feedback, players: [a] } = runtime();
  manager.start(1);
  manager.interact(at(a, { x: -98, z: 34 }), 1);
  const hold = Math.ceil(4 * NET.tickHz);
  assert.ok(manager.interact(at(a, box), 10));
  assert.equal(task(manager.snapshot(), 'cable').channel?.operatorId, 'a');
  assert.equal(manager.interact(a, 11), false, 'one hold at a time');
  let tick = run(manager, 11, 20, [a]);
  a.hp -= 10;
  manager.update(tick++, 0, [a]);
  assert.equal(task(manager.snapshot(), 'cable').channel, undefined, 'damage interrupts');
  assert.ok(feedback.includes('a:task-interrupted'));
  assert.ok(manager.interact(a, tick));
  a.input = { ...a.input, fire: true };
  manager.update(++tick, 0, [a]);
  assert.equal(task(manager.snapshot(), 'cable').channel, undefined, 'fire interrupts');
  a.input = { ...a.input, fire: false };
  assert.ok(manager.interact(a, ++tick));
  at(a, { x: -110, z: 30 });
  manager.update(++tick, 0, [a]);
  assert.equal(task(manager.snapshot(), 'cable').channel, undefined, 'leaving interrupts');
  at(a, box);
  assert.ok(manager.interact(a, ++tick));
  tick = run(manager, tick + 1, hold - 1, [a]);
  assert.equal(task(manager.snapshot(), 'cable').state, 'available');
  manager.update(tick, 0, [a]);
  assert.equal(task(manager.snapshot(), 'cable').state, 'complete');
});

test('two consoles complete within the window; alone one operator gets the long window', () => {
  const { manager, feedback, players: [a, b] } = runtime();
  manager.start(1);
  manager.interact(at(a, { x: -98, z: 34 }), 1);
  const [first, second] = RELAY.stages[1].tasks[2].points;
  // Squad of two: 1.5 s window.
  manager.update(2, 0, [a, b]);
  assert.ok(manager.interact(at(a, first), 3));
  assert.ok(feedback.includes('a:sync-waiting'));
  assert.equal(manager.interact(at(b, first), 4), false, 'the same console does not count twice');
  run(manager, 4, Math.ceil(1.5 * NET.tickHz), [a, b]);
  assert.equal(task(manager.snapshot(), 'align').state, 'available', 'window expired');
  const tick = 4 + Math.ceil(1.5 * NET.tickHz);
  assert.ok(manager.interact(a, tick));
  assert.ok(manager.interact(at(b, second), tick + 10));
  assert.equal(task(manager.snapshot(), 'align').state, 'complete');

  // Alone: 8 s, enough to walk 12 m to the second console.
  const solo = runtime();
  solo.manager.start(1);
  solo.manager.interact(at(solo.players[0], { x: -98, z: 34 }), 1);
  solo.manager.update(2, 0, [solo.players[0]]);
  assert.ok(solo.manager.interact(at(solo.players[0], first), 3));
  run(solo.manager, 4, 5 * NET.tickHz, [solo.players[0]]);
  assert.ok(solo.manager.interact(at(solo.players[0], second), 4 + 5 * NET.tickHz));
  assert.equal(task(solo.manager.snapshot(), 'align').state, 'complete');
});

test('a delivery spawns its items with the stage and counts only the matching item in the zone', () => {
  const { manager, carry, events, players: [a] } = runtime();
  manager.start(1);
  assert.equal(carry.size, 0, 'no items before their stage');
  manager.interact(at(a, { x: -98, z: 34 }), 1);
  assert.equal(carry.size, 1);
  assert.equal(manager.interact(at(a, { x: -98, z: 37 }), 2), false, 'empty hands');
  assert.ok(carry.pickUp(at(a, { x: -110, z: 38 })));
  assert.equal(a.carry, 'fuel-cell');
  assert.ok(manager.interact(at(a, { x: -98, z: 37 }), 3));
  assert.equal(a.carry, undefined);
  assert.equal(carry.size, 0);
  assert.equal(task(manager.snapshot(), 'power').state, 'complete');
  assert.ok(events.some((event) => event.type === 'CarryItemDelivered' && event.operatorId === 'a'));
});

/** A runtime walked through diagnosis and repair to the uplink stage. */
function uplinkStage() {
  const fresh = runtime();
  const { manager: m, carry, players: [a, b] } = fresh;
  m.start(1);
  m.interact(at(a, { x: -98, z: 34 }), 1);
  at(a, box); m.interact(a, 2);
  run(m, 3, Math.ceil(4 * NET.tickHz) + 1, [a]);
  carry.pickUp(at(b, { x: -110, z: 38 }));
  m.interact(at(b, { x: -98, z: 37 }), 200);
  m.update(201, 0, [a, b]);
  m.interact(at(a, RELAY.stages[1].tasks[2].points[0]), 202);
  m.interact(at(b, RELAY.stages[1].tasks[2].points[1]), 203);
  assert.equal(m.snapshot()[0].stage, 2);
  return { ...fresh, a, b };
}

test('the uplink runs only with an operator in the zone, pauses on overload and needs a reset', () => {
  const { manager, structures, feedback, a, b } = uplinkStage();
  assert.ok(manager.interact(at(a, { x: -100, z: 36 }), 210));
  assert.equal(structures.get('mast')!.exposed, true, 'the swarm sees the mast while the uplink runs');
  assert.ok(feedback.includes('a:uplink-started'));
  assert.equal(manager.defending, true);
  at(a, { x: -120, z: 34 });
  at(b, { x: -120, z: 40 });
  manager.update(211, 0, [a, b]);
  assert.equal(task(manager.snapshot(), 'uplink').paused, 'empty');
  assert.equal(manager.defending, false);
  at(a, { x: -100, z: 36 });
  let tick = run(manager, 212, 6 * NET.tickHz, [a]);
  const overloaded = task(manager.snapshot(), 'uplink');
  assert.equal(overloaded.paused, 'overload');
  assert.equal(overloaded.overload, 0);
  at(b, box);
  assert.ok(manager.interact(b, tick));
  tick = run(manager, tick, 2 * NET.tickHz + 1, [a, b]);
  assert.equal(task(manager.snapshot(), 'uplink').paused, undefined, 'reset clears the overload');
  assert.ok(feedback.includes('b:overload-cleared'));
  for (let i = 0; i < 40 * NET.tickHz && manager.snapshot()[0].state !== 'complete'; i++) {
    manager.update(tick, 0, [a, b]);
    if (task(manager.snapshot(), 'uplink')?.overload !== undefined && !task(manager.snapshot(), 'uplink').channel) manager.interact(b, tick);
    tick++;
  }
  assert.equal(manager.snapshot()[0].state, 'complete');
  assert.equal(manager.allPrimaryComplete, true);
  assert.equal(structures.get('mast')!.exposed, false);
});

test('a disabled mast snaps the uplink back to the last quarter and is repaired, never destroyed', () => {
  const { manager, structures, feedback, a, b } = uplinkStage();
  manager.interact(at(a, { x: -100, z: 36 }), 300);
  // Run 40 % of the uplink without overload interference (the first overload comes after 5 s).
  let tick = run(manager, 301, 4 * NET.tickHz, [a]);
  assert.ok(structures.damage('mast', 1000, tick));
  assert.equal(structures.get('mast')!.state, 'DISABLED');
  manager.update(tick, 0, [a]);
  const paused = task(manager.snapshot(), 'uplink');
  assert.equal(paused.paused, 'disabled');
  assert.equal(paused.progress, 0, 'below 25 % the progress falls back to zero');
  assert.equal(structures.damage('mast', 10, tick), false, 'a disabled structure takes no more damage');
  at(b, { x: -100, z: 35.6 });
  assert.ok(manager.interact(b, ++tick), 'E at the mast starts the repair');
  tick = run(manager, tick, 6 * NET.tickHz + 1, [a, b]);
  assert.equal(structures.get('mast')!.hp, 160, 'the repair restores 40 %');
  assert.ok(feedback.includes('b:structure-repaired'));
  assert.notEqual(task(manager.snapshot(), 'uplink').paused, 'disabled');
});

test('the uplink keeps reached quarters after a breakdown', () => {
  const relay: ObjectiveDefinition = { ...RELAY, stages: [{ id: 'u', label: 'Uplink', tasks: [{ id: 'uplink', kind: 'uplink', label: 'Uplink',
    structure: 'mast', x: -100, z: 34, radius: 9, seconds: 20 }] }] };
  const fresh = runtime([relay]);
  const [a] = fresh.players;
  fresh.manager.start(1);
  assert.ok(fresh.manager.interact(at(a, { x: -100, z: 36 }), 1));
  const tick = run(fresh.manager, 2, Math.round(.6 * 20 * NET.tickHz), [a]);
  fresh.structures.damage('mast', 1000, tick);
  fresh.manager.update(tick, 0, [a]);
  assert.equal(task(fresh.manager.snapshot(), 'uplink').progress, .5);
});

test('the debug command completes every stage of a staged objective', () => {
  const { manager } = runtime();
  manager.start(1);
  manager.debugComplete(1);
  assert.equal(manager.snapshot()[0].state, 'complete');
  assert.equal(manager.allPrimaryComplete, true);
});

test('uplink length follows the difficulty from 45 s to 120 s', () => {
  assert.equal(uplinkSeconds(1), 45);
  assert.equal(uplinkSeconds(7), 120);
  assert.deepEqual(STAGE_RULES.uplinkSeconds.length, 7);
  const relay: ObjectiveDefinition = { ...RELAY, stages: [{ id: 'u', label: 'Uplink', tasks: [{ id: 'uplink', kind: 'uplink', label: 'Uplink',
    structure: 'mast', x: -100, z: 34, radius: 9 }] }] };
  const { manager, players: [a] } = runtime([relay], 7);
  manager.start(1);
  manager.interact(at(a, { x: -100, z: 36 }), 1);
  assert.equal(task(manager.snapshot(), 'uplink').completeAt, 1 + 120 * NET.tickHz);
});

test('a destroy task counts start nests, also those destroyed before its stage', () => {
  const nest = BODENBRUCH.world.initialNests[0];
  const relay: ObjectiveDefinition = { ...RELAY, stages: [
    { id: 'a', label: 'Diagnose', tasks: [{ id: 'console', kind: 'interact', label: 'Diagnose', x: -98, z: 34, radius: 2 }] },
    { id: 'b', label: 'Befall', tasks: [{ id: 'nest', kind: 'destroy', label: 'Nest', targets: [nest] }] },
  ] };
  const { manager, players: [a] } = runtime([relay]);
  manager.start(1);
  manager.nestDestroyed(nest, 2);
  assert.equal(manager.snapshot()[0].stage, 0);
  manager.interact(at(a, { x: -98, z: 34 }), 3);
  assert.equal(manager.snapshot()[0].state, 'complete');
});

// ---------------------------------------------------------------------------------------------------------------
// In the mission

// Same mission id: the carrier console accepts only the registered mission of the planet.
// Ohne die Relaisanlagen von Bodenbruch v2, damit die Testpunkte frei liegen.
const OPEN_WORLD = { ...BODENBRUCH.world, obstacles: BODENBRUCH.world.obstacles.filter(({ kind }) => kind !== 'relay') };
const STAGED: MissionDefinition = { ...BODENBRUCH, world: OPEN_WORLD, objectives: [RELAY] };
const easy = DIFFICULTIES[0].id;

function deployed(definition = STAGED, count = 1) {
  const mission = new MissionInstance(51296, definition);
  const players = Array.from({ length: count }, (_, index) => mission.addPlayer(index ? String(index) : 'host'));
  Object.assign(players[0], { x: 0, z: 3 });
  assert.ok(mission.select(players[0].id, { planetId: 'dev-ault', missionId: BODENBRUCH.id, difficultyId: easy }));
  assert.ok(mission.start(players[0].id));
  for (const member of players) {
    Object.assign(member, { ...CARRIER_SHIP, x: member.slot % 2 ? 1 : -1 });
    assert.ok(mission.action(member.id, 'ready'));
  }
  for (let i = 0; i < BOARDING_TICKS + LANDING_STAGE_TICKS + 1; i++) mission.step();
  assert.equal(mission.state, 'ACTIVE_MISSION');
  return { mission, players };
}

function walk(mission: MissionInstance, player: SimPlayer, ticks: number, input: { sprint?: boolean; equipment?: 'primary' | 'secondary'; fire?: boolean } = {}) {
  for (let i = 0; i < ticks; i++) {
    assert.ok(mission.receiveInput(player.id, { seq: player.lastInputSeq + 1, life: player.life, forward: input.fire ? 0 : 1, strafe: 0,
      yaw: Math.PI / 2, pitch: 0, sprint: !!input.sprint, fire: !!input.fire, ...(input.equipment && i === 0 && { equipment: input.equipment }) }));
    mission.step();
  }
}

test('the mission keeps Operation Bodenbruch free of structures and carry items', () => {
  const mission = new MissionInstance(51296, BODENBRUCH);
  const snapshot = mission.snapshot();
  assert.equal(snapshot.structures, undefined);
  assert.equal(snapshot.carryItems, undefined);
});

test('carrying slows the operator, ignores sprint and dive, and allows only the secondary weapon', () => {
  const run = deployed();
  const player = run.players[0];
  const m = run.mission;
  at(player, { x: -98, z: 34 });
  for (let i = 0; i < 7; i++) m.step();
  assert.ok(m.interact(player.id), 'diagnosis');
  assert.equal(m.snapshot().carryItems?.length, 1);
  // Reference walk without the item.
  at(player, { x: -112, z: 38 });
  walk(m, player, 15);
  const free = player.x + 112;
  at(player, { x: -110, z: 38 });
  for (let i = 0; i < 7; i++) m.step();
  assert.ok(m.interact(player.id), 'pick up');
  assert.equal(player.carry, 'fuel-cell');
  assert.ok(m.drainFeedback().some(({ code }) => code === 'carry-picked'));
  walk(m, player, 1);
  assert.equal(player.equipment.action, 'secondary', 'the weapon switches to the secondary by itself');
  walk(m, player, player.loadout.switchTicks + 1);
  assert.equal(player.equipment.slot, 'secondary');
  walk(m, player, 3, { equipment: 'primary' });
  assert.equal(player.equipment.slot, 'secondary', 'no primary while carrying');
  assert.notEqual(player.equipment.action, 'primary');
  at(player, { x: -112, z: 38 });
  const stamina = player.staminaState.value;
  walk(m, player, 15, { sprint: true });
  const loaded = player.x + 112;
  assert.ok(Math.abs(loaded - free * STAGE_RULES.carrySpeedFactor) < .05, `${loaded} vs ${free}`);
  assert.ok(player.staminaState.value >= stamina, 'sprint is ignored and costs no stamina');
  assert.equal(carryMobility(player.loadout.mobility).diveDistance, 0);
  assert.equal(m.snapshot().carryItems![0].carrier, player.id);
  // E away from the delivery drops it, E again picks it up.
  for (let i = 0; i < 7; i++) m.step();
  assert.ok(m.interact(player.id));
  assert.equal(player.carry, undefined);
  assert.equal(m.snapshot().carryItems![0].carrier, undefined);
});

test('a fallen carrier drops the item where it fell', () => {
  const { mission, players: [player] } = deployed();
  at(player, { x: -98, z: 34 });
  for (let i = 0; i < 7; i++) mission.step();
  mission.interact(player.id);
  at(player, { x: -110, z: 38 });
  for (let i = 0; i < 7; i++) mission.step();
  assert.ok(mission.interact(player.id));
  at(player, { x: -105, z: 40 });
  player.hp = 0;
  mission.step();
  assert.equal(player.carry, undefined);
  const [item] = mission.snapshot().carryItems!;
  assert.equal(item.carrier, undefined);
  assert.deepEqual([item.x, item.z], [-105, 40]);
});

test('a breacher leaves a distant operator for the exposed mast during the uplink', () => {
  const relay: ObjectiveDefinition = { ...RELAY, stages: [{ id: 'u', label: 'Uplink', tasks: [{ id: 'uplink', kind: 'uplink', label: 'Uplink',
    structure: 'mast', x: -100, z: 34, radius: 9 }] }] };
  const { mission, players: [player] } = deployed({ ...STAGED, objectives: [relay] });
  at(player, { x: -100, z: 37 });
  for (let i = 0; i < 7; i++) mission.step();
  assert.ok(mission.interact(player.id));
  assert.equal(mission.snapshot().structures![0].exposed, true);
  at(player, { x: -100, z: 70 });
  const enemy = mission.horde.spawn(-100, 31.5, BREACHER_TYPE);
  mission.horde.yaw[enemy] = 0;
  let hit = false;
  for (let i = 0; i < 600 && !hit; i++) {
    mission.step();
    hit = mission.snapshot().structures![0].hp < mast.maxHp;
  }
  assert.ok(hit, 'the breacher strikes the mast');
});
