import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BODENBRUCH, SUPPORT } from '@freefall/shared';
import type { MissionSnapshot } from '@freefall/shared';
import { bearing, stagedAlerts, stagedPrompt } from '../src/ui/objectiveStages.ts';
import { tacticalMapModel } from '../src/ui/tacticalMap.ts';

const base = {
  tick: 1000, missionId: BODENBRUCH.id, difficultyId: 'normal', state: 'ACTIVE_MISSION', operators: [], phase: 'DEPLOYED', phaseAt: 0,
  phaseUntil: 0, boardingUntil: 0, primaryObjectivesCompleted: false, convicts: [], resultUntil: 0, threat: 0, nests: [], alarms: [],
  groups: 0, activeNests: 0, activeBreaches: 0, breachCount: 0, nestsDestroyed: 0, debug: false,
  objectives: [{ id: 'alpha', state: 'available', progress: .66, completeAt: 0, stage: 2,
    tasks: [{ id: 'uplink', state: 'active', progress: 0, completeAt: 1000 + 30 * 30 }] },
  { id: 'bravo', state: 'locked', progress: 0, completeAt: 0 }, { id: 'nests', state: 'available', progress: 0, completeAt: 0 }],
} as unknown as MissionSnapshot;

test('bearings use north = −z like the tactical map', () => {
  assert.equal(bearing({ x: 0, z: 0 }, { x: 0, z: -10 }), 'Nord');
  assert.equal(bearing({ x: 0, z: 0 }, { x: 10, z: -10 }), 'Nordost');
  assert.equal(bearing({ x: 0, z: 0 }, { x: -10, z: 0 }), 'West');
});

test('the uplink line names the incoming breach direction and the ready radio window keys', () => {
  const alpha = BODENBRUCH.objectives[0];
  assert.ok(alpha.kind === 'staged');
  const mission = { ...base,
    nests: [{ id: 1, x: alpha.x + 30, z: alpha.z - 30, rotation: 0, hp: 1, maxHp: 1, state: 'EMERGING', breachId: 1, startedAt: 0, opensAt: 0,
      destroyedAt: 0, lastHitAt: 0, lastSpawnAt: 0, exit: 0 }],
    support: { charges: { supply: 1 }, calls: [{ id: 1, kind: 'barrage', operatorId: 'a', x: 0, z: 0, calledAt: 990, arrivesAt: 1090 }], intel: [] },
  } as unknown as MissionSnapshot;
  const alerts = stagedAlerts(mission, 1000);
  assert.ok(alerts.some(({ label, value }) => label === 'Kontakt' && value === 'Nordost'));
  assert.ok(alerts.some(({ label, value }) => label === 'Funkfenster' && value?.includes('Nachschubabwurf ×1')));
  assert.ok(alerts.some(({ label, value }) => label === SUPPORT.barrage.displayName && value === 'Einschlag in 3 s'));
});

test('the prompt at the relay console starts the uplink, recon reveals nests and finds on the map', () => {
  const alpha = BODENBRUCH.objectives[0];
  assert.ok(alpha.kind === 'staged');
  const mission = { ...base, objectives: [{ ...base.objectives[0], tasks: [{ id: 'uplink', state: 'available', progress: 0, completeAt: 0 }] }] } as MissionSnapshot;
  assert.equal(stagedPrompt(mission, { x: alpha.x + 2, z: alpha.z + 2 }, 'a', undefined, 1000), 'Uplink starten');
  const intel = { ...base, support: { charges: {}, calls: [], intel: [{ x: 0, z: 0, radius: 150 }] },
    nests: [{ id: 1, x: 10, z: 10, state: 'ACTIVE' }, { id: 2, x: 190, z: 0, state: 'ACTIVE' }] } as unknown as MissionSnapshot;
  const model = tacticalMapModel(intel, [], 'a', [{ x: 20, z: 0 }, { x: 0, z: 200 }]);
  assert.deepEqual(model.intel?.nests, [{ x: 10, z: 10 }]);
  assert.deepEqual(model.intel?.finds, [{ x: 20, z: 0 }]);
  assert.equal(tacticalMapModel(base, [], 'a').intel, undefined);
});
