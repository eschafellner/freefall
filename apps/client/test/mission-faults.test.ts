import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BALANCE, BODENBRUCH, NEST_ANATOMY, STAGE_RULES, STANDARD_LOADOUT, resolveSelection } from '@freefall/shared';
import type { CreepZone, MissionSnapshot, PlayerInput } from '@freefall/shared';
import { playerSnapshot } from '../../server/src/networking/snapshots.ts';
import { Battlefield } from '../../server/src/simulation/Battlefield.ts';
import { relayPowered, synthesize, uplinkProgress } from '../src/audio/ObjectiveAudio.ts';
import { Prediction } from '../src/game/Prediction.ts';
import { signalAlert, signalBars, stagedAlerts, stagedDetail, stagedPrompt, taskLines, stagedObjectives } from '../src/ui/objectiveStages.ts';
import { relayFaults, relayObjective } from '@freefall/shared';
import { tacticalMapModel } from '../src/ui/tacticalMap.ts';

// Datensperre, Unterhöhlt, Kriechgeflecht und Missionsklänge im Client.
const bravo = BODENBRUCH.objectives[1];
assert.ok(bravo.kind === 'staged');
const card = { id: 'card', kind: 'code-card' as const, x: bravo.x + 50, z: bravo.z };
const base = {
  tick: 1000, missionId: BODENBRUCH.id, difficultyId: 'challenging', state: 'ACTIVE_MISSION', operators: [], phase: 'DEPLOYED', phaseAt: 0,
  phaseUntil: 0, boardingUntil: 0, primaryObjectivesCompleted: false, convicts: [], resultUntil: 0, threat: 0, nests: [], alarms: [],
  groups: 0, activeNests: 0, activeBreaches: 0, breachCount: 0, nestsDestroyed: 0, debug: false,
  objectives: [{ id: 'alpha', state: 'complete', progress: 1, completeAt: 0 }, { id: 'bravo', state: 'available', progress: .33, completeAt: 0, stage: 1,
    tasks: [{ id: 'power', state: 'available', progress: 0, completeAt: 0 }, { id: 'datalock', state: 'available', progress: 0, completeAt: 0 }] }],
  carryItems: [card],
} as unknown as MissionSnapshot;

test('the signal tracker shows the strength of the hidden code card, never its direction', () => {
  assert.ok(bravo.stages[1].tasks.some(({ id }) => id === 'datalock'), 'Bravo has the Datensperre from Herausfordernd');
  assert.equal(signalBars(0), '▯▯▯▯▯');
  assert.equal(signalBars(1), '▮▮▮▮▮');
  const far = signalAlert(base, { x: card.x - 80, z: card.z })!;
  const near = signalAlert(base, { x: card.x - 5, z: card.z })!;
  const side = signalAlert(base, { x: card.x, z: card.z + 5 })!;
  assert.equal(far.label, 'Signalpeiler');
  assert.ok(far.value!.startsWith('▮▯'), far.value);
  assert.equal(near.value, side.value, 'the same distance reads the same from every side');
  assert.ok(stagedAlerts(base, 1000, undefined, { x: card.x - 5, z: card.z }).some(({ label }) => label === 'Signalpeiler'));
  const carried = { ...base, carryItems: [{ ...card, carrier: 'a' }] } as MissionSnapshot;
  assert.equal(signalAlert(carried, { x: card.x, z: card.z }), undefined, 'a found card no longer calls');
  const [{ objective, entry }] = stagedObjectives(base).filter(({ objective }) => objective.id === 'bravo');
  assert.equal(taskLines(objective, entry, base, 1000).find(({ id }) => id === 'datalock')!.detail, 'Suchen · Signalpeiler');
  assert.equal(stagedPrompt(base, card, 'a', undefined, 1000), 'Codekarte aufnehmen', 'light: no weapon restriction');
  const alerts = stagedAlerts(carried, 1000, 'code-card');
  assert.equal(alerts.find(({ label }) => label === 'Codekarte')!.value, 'Zur Konsole bringen · E zum Ablegen');
});

test('the stage count skips the clearing stage below Schwer', () => {
  let id = 'probe-0';
  for (let k = 1; !relayFaults(id, { x: 0, z: 0 }).includes('undermined'); k++) id = 'probe-' + k;
  const objective = relayObjective({ id, label: 'Probe', center: { x: 0, z: 0 }, world: BODENBRUCH.world, mode: 'defend' });
  assert.ok(objective.kind === 'staged');
  assert.equal(objective.stages.length, 4);
  const entry = { id, state: 'available' as const, progress: 0, completeAt: 0, stage: 2 };
  assert.equal(stagedDetail(objective, entry, 'normal'), 'Instandsetzen · Stufe 2/3');
  assert.equal(stagedDetail(objective, entry, 'hard'), 'Instandsetzen · Stufe 3/4');
});

test('recon reveals the hidden code card on the map; outside the recon it stays hidden', () => {
  const intel = { ...base, support: { charges: {}, calls: [], intel: [{ x: card.x, z: card.z, radius: 150 }] } } as unknown as MissionSnapshot;
  assert.deepEqual(tacticalMapModel(intel, [], 'a').intel?.finds, [{ x: card.x, z: card.z }]);
  const away = { ...base, support: { charges: {}, calls: [], intel: [{ x: card.x + 400, z: card.z, radius: 150 }] } } as unknown as MissionSnapshot;
  assert.deepEqual(tacticalMapModel(away, [], 'a').intel?.finds, []);
  assert.ok(STAGE_RULES.revealRadius < STAGE_RULES.signalRange);
});

test('the prediction walks creep 10 % slower, exactly like the server', () => {
  const world = { ...BODENBRUCH.world, half: 400, obstacles: [] };
  const arena = new Battlefield(4, world);
  const operator = arena.addPlayer('p')!;
  Object.assign(operator, { x: 0, z: 0 });
  const creep: CreepZone[] = [{ x: 0, z: 6, radius: NEST_ANATOMY.creepRadius }];
  Reflect.set(arena, 'creep', creep);
  const prediction = new Prediction();
  prediction.world = world;
  prediction.creep = creep;
  prediction.setLoadout(resolveSelection(BALANCE, STANDARD_LOADOUT));
  prediction.confirm(playerSnapshot(arena, 'p').players[0], arena.tick);
  // Geradeaus über den Rand des Geflechts hinaus (Blick nach +z: yaw = π).
  const inputs: PlayerInput[] = Array.from({ length: 160 }, (_, i) => ({ seq: i + 1, life: 1, forward: 1, strafe: 0, yaw: Math.PI, pitch: 0,
    fire: false, sprint: i > 80 }));
  const expected: { x: number; z: number }[] = [];
  for (let i = 0; i < inputs.length; i++) {
    prediction.step(inputs[i]);
    expected.push({ x: prediction.position.x, z: prediction.position.z });
    if (i < 2) continue;
    assert.ok(arena.receiveInput('p', inputs[i - 2]));
    arena.step();
    const snapshot = playerSnapshot(arena, 'p');
    prediction.confirm(snapshot.players[0], snapshot.tick);
    assert.equal(prediction.position.z, expected[i].z);
  }
  assert.equal(prediction.stats.corrections, 0);
  assert.ok(operator.z > creep[0].z + creep[0].radius, 'the walk left the creep');
});

test('mission sounds: bounded synthesis, seamless loops, rising uplink and the generator runs once power is back', () => {
  for (const sound of ['hum', 'uplink', 'klaxon', 'whistle', 'whoosh', 'breath'] as const) {
    const samples = synthesize(sound, 8000);
    let peak = 0;
    for (const value of samples) { assert.ok(Number.isFinite(value)); peak = Math.max(peak, Math.abs(value)); }
    assert.ok(peak > .5 && peak <= .851, sound + ' ' + peak);
  }
  const hum = synthesize('hum', 8000);
  assert.ok(Math.abs(hum[0] - hum[hum.length - 1]) < .12, 'the hum loops without a click');
  assert.equal(uplinkProgress(0, 1300, 1000, 1000), 0);
  assert.equal(uplinkProgress(0, 1300, 1000, 1150), .5);
  assert.equal(uplinkProgress(.5, 1300, 1000, 1300), 1);
  assert.ok(Math.abs(uplinkProgress(.5, 1300, 1000, 1150) - .75) < 1e-9, 'resumes from the paused share');
  const entry = base.objectives[1];
  assert.equal(relayPowered(bravo, entry), false, 'the fuel cell is still missing');
  assert.equal(relayPowered(bravo, { ...entry, tasks: [{ ...entry.tasks![0], state: 'complete' }, entry.tasks![1]] }), true);
  assert.equal(relayPowered(bravo, { ...entry, stage: 0 }), false, 'before the diagnosis');
  assert.equal(relayPowered(bravo, { ...entry, state: 'complete' }), true);
});
