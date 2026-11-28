import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BODENBRUCH } from '@freefall/shared';
import type { MissionSnapshot, PlayerState } from '@freefall/shared';
import { minimapPoint, tacticalMapModel } from '../src/ui/tacticalMap.ts';

const snapshot = (overrides: Partial<MissionSnapshot> = {}): MissionSnapshot => ({
  tick: 100, missionId: BODENBRUCH.id, difficultyId: 'difficulty.standard', state: 'ACTIVE_MISSION',
  operators: [{ id: 'a', connected: true, participating: true, boarded: false, ready: false, endVote: false },
    { id: 'b', connected: false, participating: true, boarded: false, ready: false, endVote: false }],
  phase: 'DEPLOYED', phaseAt: 0, phaseUntil: 0, boardingUntil: 0, primaryObjectivesCompleted: false,
  albatross: { id: 'albatross', x: -150, z: 160, hullHealth: 1, maxHullHealth: 1, lifecycleState: 'OPERATIONAL', extractionAvailable: true,
    thrusters: [], lastHitAt: 0 },
  convicts: [], resultUntil: 0,
  objectives: [{ id: 'alpha', state: 'available', progress: 0, completeAt: 0 }, { id: 'bravo', state: 'locked', progress: 0, completeAt: 0 },
    { id: 'nests', state: 'available', progress: 0, completeAt: 0 }],
  threat: 0, nests: [{ id: 1, x: -86, z: 78 } as never], alarms: [], groups: 0, activeNests: 1, activeBreaches: 0, breachCount: 0,
  nestsDestroyed: 0, debug: false,
  pickups: [{ id: 'poi-1', x: 10, z: 10 } as never],
  ...overrides,
});

const players = [
  { id: 'a', slot: 0, x: 1, z: 2, yaw: .5, hp: 100 },
  { id: 'b', slot: 1, x: 3, z: 4, yaw: 0, hp: 0 },
] as PlayerState[];

const balloonPlan = { extraction: { methods: ['albatross', 'balloon'], albatross: { id: 'albatross', tag: 'albatross', label: 'Albatross 02', x: -150, z: 160, radius: 1 },
  balloon: { id: 'pickup-0', tag: 'balloon', label: 'Nordwest', x: -64, z: -164, radius: 5 } }, objectives: [] } as unknown as MissionSnapshot['plan'];

test('map shows only operators, placed objectives, Albatross and balloon zone', () => {
  const model = tacticalMapModel(snapshot({ plan: undefined }), players, 'a');
  // Nest quota without a target position has no map pin; PoI pickups and nests never appear.
  assert.deepEqual(model.objectives.map(({ id, state, primary }) => [id, state, primary]), [['alpha', 'active', true], ['bravo', 'inactive', true]]);
  assert.equal(model.objectives[0].label, 'Alpha');
  assert.deepEqual(Object.keys(model).sort(), ['albatross', 'balloon', 'objectives', 'operators', 'pings']);
  assert.deepEqual(model.pings, []);
  assert.equal(model.balloon, undefined, 'fixed mission without plan: no pickup zone until a balloon runs');
  assert.deepEqual(model.operators.map(({ id, own, down, offline }) => [id, own, down, offline]), [['b', false, true, true], ['a', true, false, false]]);
});

test('extraction stays grey until the primary objectives are done', () => {
  const before = tacticalMapModel(snapshot({ plan: balloonPlan }), players, 'a');
  assert.equal(before.albatross?.state, 'inactive');
  assert.equal(before.balloon?.state, 'inactive');
  assert.equal(before.balloon?.label, 'Ballon · Nordwest');
  const after = tacticalMapModel(snapshot({ plan: balloonPlan, state: 'EXTRACTION_AVAILABLE', primaryObjectivesCompleted: true }), players, 'a');
  assert.equal(after.albatross?.state, 'active');
  assert.equal(after.balloon?.state, 'active');
});

test('running and lost extractions', () => {
  const extraction = { method: 'balloon' as const, phase: 'COUNTDOWN' as const, startedAt: 0, phaseAt: 0, endsAt: 900, securedIds: [], radius: 25, x: -60, z: -160 };
  const balloon = tacticalMapModel(snapshot({ plan: balloonPlan, state: 'EXTRACTION_IN_PROGRESS', primaryObjectivesCompleted: true, extraction }), players, 'a');
  assert.deepEqual([balloon.balloon?.state, balloon.balloon?.x, balloon.balloon?.radius], ['live', -60, 25]);
  assert.equal(balloon.albatross?.state, 'inactive', 'one extraction at a time');
  const departed = tacticalMapModel(snapshot({ plan: balloonPlan, state: 'EXTRACTION_AVAILABLE', primaryObjectivesCompleted: true,
    albatross: { ...snapshot().albatross!, lifecycleState: 'DEPARTED', extractionAvailable: false } }), players, 'a');
  assert.equal(departed.albatross?.state, 'lost');
  const objectives = tacticalMapModel(snapshot({ objectives: [{ id: 'alpha', state: 'complete', progress: 1, completeAt: 0 },
    { id: 'bravo', state: 'defending', progress: .4, completeAt: 0 }] }), players, 'a').objectives;
  assert.deepEqual(objectives.map(({ state }) => state), ['done', 'live']);
});

test('pings carry the slot of their operator and drop once expired or orphaned', () => {
  const pings = [{ operatorId: 'a', x: 5, z: 6, at: 90, until: 400 }, { operatorId: 'b', x: 7, z: 8, at: 80, until: 100 },
    { operatorId: 'gone', x: 1, z: 1, at: 95, until: 400 }];
  const model = tacticalMapModel(snapshot({ pings }), players, 'a');
  assert.deepEqual(model.pings, [{ key: 'a:90', slot: 0, x: 5, z: 6, own: true, fresh: true }]);
});

test('minimap is heading-up: the view direction points up, right stays right', () => {
  for (const yaw of [0, .7, -2.1, Math.PI]) {
    const pose = { x: 10, z: -20, yaw };
    // Forward in the world is (sin yaw, −cos yaw); 30 m ahead lands 30 px above the centre at scale 1.
    const ahead = minimapPoint(pose, pose.x + Math.sin(yaw) * 30, pose.z - Math.cos(yaw) * 30, 1);
    assert.ok(Math.abs(ahead.x) < 1e-9 && Math.abs(ahead.y + 30) < 1e-9, `ahead at yaw ${yaw}`);
    const right = minimapPoint(pose, pose.x + Math.cos(yaw) * 5, pose.z + Math.sin(yaw) * 5, 2);
    assert.ok(Math.abs(right.x - 10) < 1e-9 && Math.abs(right.y) < 1e-9, `right at yaw ${yaw}`);
  }
});
