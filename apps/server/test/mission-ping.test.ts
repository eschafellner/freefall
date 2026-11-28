import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOARDING_TICKS, BODENBRUCH, CARRIER_SHIP, LANDING_STAGE_TICKS, MISSION_PING, NET } from '@freefall/shared';
import { MissionInstance } from '../src/mission/MissionInstance.ts';

function advance(mission: MissionInstance, count: number): void {
  for (let i = 0; i < count; i++) mission.step();
}

/** Two operators on the ground in the active mission. */
function deployed() {
  const mission = new MissionInstance(51296, BODENBRUCH);
  const players = [mission.addPlayer('host'), mission.addPlayer('mate')];
  Object.assign(players[0], { x: 0, z: 3 });
  assert.ok(mission.select('host', { planetId: 'dev-ault', missionId: mission.definition.id, difficultyId: 'normal' }));
  assert.ok(mission.start('host'));
  for (const player of players) {
    Object.assign(player, { ...CARRIER_SHIP, x: player.slot % 2 ? 1 : -1 });
    assert.ok(mission.action(player.id, 'ready'));
  }
  advance(mission, BOARDING_TICKS + LANDING_STAGE_TICKS + 1);
  assert.equal(mission.state, 'ACTIVE_MISSION');
  assert.equal(mission.snapshot().phase, 'DEPLOYED');
  return { mission, players };
}

const cooldown = Math.ceil(MISSION_PING.cooldown * NET.tickHz);

test('pings are shared in the mission snapshot, one per operator, and move on a new placement', () => {
  const { mission } = deployed();
  const revision = mission.flowRevision;
  assert.ok(mission.ping('host', { x: 12, z: -30 }));
  assert.ok(mission.flowRevision > revision, 'a ping is broadcast at once');
  assert.ok(mission.ping('mate', { x: -5, z: 8 }));
  let pings = mission.snapshot().pings!;
  assert.deepEqual(pings.map(({ operatorId, x, z }) => [operatorId, x, z]), [['host', 12, -30], ['mate', -5, 8]]);
  assert.equal(pings[0].until - pings[0].at, Math.ceil(MISSION_PING.lifetime * NET.tickHz));
  advance(mission, cooldown);
  assert.ok(mission.ping('host', { x: 60, z: 40 }));
  pings = mission.snapshot().pings!;
  assert.equal(pings.length, 2);
  assert.deepEqual(pings.find(({ operatorId }) => operatorId === 'host'), { operatorId: 'host', x: 60, z: 40, at: mission.tick,
    until: mission.tick + Math.ceil(MISSION_PING.lifetime * NET.tickHz) });
});

test('pings are validated, rate-limited and toggled off', () => {
  const { mission, players } = deployed();
  const half = mission.definition.world.half;
  for (const payload of [undefined, 'x', { x: 1 }, { x: Number.NaN, z: 0 }, { x: half + 1, z: 0 }, { x: '1', z: 2 }]) {
    assert.equal(mission.ping('host', payload), false, JSON.stringify(payload));
  }
  assert.equal(mission.ping('ghost', { x: 1, z: 1 }), false, 'unknown operator');
  assert.ok(mission.ping('host', { x: 10, z: 10 }));
  assert.equal(mission.ping('host', { x: 50, z: 50 }), false, 'cooldown');
  advance(mission, cooldown);
  assert.ok(mission.ping('host', { x: 11, z: 12 }), 'next to the own ping');
  assert.deepEqual(mission.snapshot().pings, [], 'pinging the own ping removes it');
  advance(mission, cooldown);
  assert.ok(mission.ping('host', { x: 10, z: 10 }));
  assert.ok(mission.ping('host', null), 'null removes it without waiting for the cooldown');
  assert.equal(mission.ping('host', null), false, 'nothing left to remove');
  players[1].hp = 0;
  assert.equal(mission.ping('mate', { x: 3, z: 3 }), false, 'fallen operators cannot ping');
});

test('pings expire, leave with their operator and are not sent on the carrier', () => {
  const { mission } = deployed();
  assert.equal(new MissionInstance(1, BODENBRUCH).snapshot().pings, undefined);
  assert.ok(mission.ping('host', { x: 1, z: 2 }));
  assert.ok(mission.ping('mate', { x: 3, z: 4 }));
  mission.disconnect('mate');
  assert.deepEqual(mission.snapshot().pings!.map(({ operatorId }) => operatorId), ['host']);
  advance(mission, Math.ceil(MISSION_PING.lifetime * NET.tickHz));
  assert.deepEqual(mission.snapshot().pings, []);
});
