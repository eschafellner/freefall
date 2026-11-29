import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BALANCE, BODENBRUCH, BOARDING_TICKS, CARRIER_SHIP, LANDING_STAGE_TICKS, NEST_ANATOMY, NEST_STAGES, NET, resolveMissionBalance } from '@freefall/shared';
import type { AimRay, MissionEvent } from '@freefall/shared';
import { MissionInstance } from '../src/mission/MissionInstance.ts';
import { SwarmNestManager, exitAngle } from '../src/mission/SwarmNestManager.ts';

const balance = resolveMissionBalance(BALANCE, 'normal');
const growth = NEST_ANATOMY.growthSeconds * NET.tickHz;

function manager() {
  const events: MissionEvent[] = [];
  const nests = new SwarmNestManager((event) => events.push(event), () => .25, balance);
  return { nests, events };
}

/** A horizontal ray at hit height from 12 m away toward the nest along `angle` (sin for x, cos for z). */
function rayAt(x: number, z: number, angle: number): AimRay {
  return { x: x + Math.sin(angle) * 12, y: .8, z: z + Math.cos(angle) * 12, dx: -Math.sin(angle), dy: 0, dz: -Math.cos(angle) } as AimRay;
}

test('breaches start as seeds and grow every 90 s to a burrow; start nests begin as mounds', () => {
  const { nests, events } = manager();
  const start = nests.create({ x: 0, z: 0 }, 0);
  assert.equal(start.stage, 'mound');
  assert.equal(start.exits, 3);
  assert.equal(start.maxHp, balance.nest.maxHealth);
  const breach = nests.create({ x: 40, z: 0 }, 0, 1);
  assert.equal(breach.stage, 'seed');
  assert.equal(breach.exits, 1);
  assert.equal(breach.maxHp, Math.round(balance.nest.maxHealth * NEST_STAGES.seed.health));
  breach.hp = breach.maxHp / 2;
  const spawn = () => false;
  for (let tick = 1; tick <= breach.opensAt + growth; tick++) nests.update(tick, spawn, 1);
  assert.equal(breach.stage, 'mound');
  assert.equal(breach.hp, Math.round(breach.maxHp / 2), 'the damaged share carries over');
  for (let tick = breach.opensAt + growth + 1; tick <= breach.opensAt + 2 * growth; tick++) nests.update(tick, spawn, 1);
  assert.equal(breach.stage, 'burrow');
  assert.equal(breach.exits, 4);
  assert.equal(breach.growsAt, 0, 'the burrow is the last stage in 8.4C');
  assert.deepEqual(events.filter((event) => event.type === 'SwarmNestGrew' && event.nestId === breach.id)
    .map((event) => event.type === 'SwarmNestGrew' && event.stage), ['mound', 'burrow']);
  assert.ok(nests.weight > NEST_STAGES.mound.threat, 'a burrow weighs more than a mound');
});

test('an open vent takes triple damage only from its own direction; the exposed heart takes 1.5-fold', () => {
  const { nests } = manager();
  const nest = nests.create({ x: 0, z: 0 }, 0);
  nest.spawnCooldown = 100;
  const tick = 100 - Math.round(NEST_ANATOMY.ventLeadSeconds * NET.tickHz);
  const vent = (nest.exit + 1) % nest.exits;
  assert.equal(nests.vents(nest, tick), 1 << vent);
  assert.equal(nests.vents(nest, tick - 2), 0);
  const front = exitAngle(nest, vent);
  assert.ok(nests.intersect(rayAt(0, 0, front), 40));
  assert.equal(nests.hit(nest.id, 10, tick, 'a'), 10 * NEST_ANATOMY.ventMultiplier);
  assert.ok(nests.intersect(rayAt(0, 0, front + Math.PI), 40));
  assert.equal(nests.hit(nest.id, 10, tick, 'a'), 10, 'the far side of the mound is armoured');
  nest.phase = 2;
  assert.ok(nests.intersect(rayAt(0, 0, front + Math.PI), 40));
  assert.equal(nests.hit(nest.id, 10, tick, 'a'), 10 * NEST_ANATOMY.heartMultiplier);
});

test('a grenade at an open vent costs 40 % of the nest; phases scream at 2/3 and spill acid at 1/3', () => {
  const { nests, events } = manager();
  const nest = nests.create({ x: 0, z: 0 }, 0);
  nest.spawnCooldown = 50;
  const vent = (nest.exit + 1) % nest.exits;
  const mouth = nests.exitPoint(nest, vent);
  assert.equal(nests.ventBlast(nest, mouth, 49), Math.round(nest.maxHp * NEST_ANATOMY.ventGrenadeShare));
  assert.equal(nests.ventBlast(nest, mouth, 2), 0, 'closed vents do not count');
  nests.hit(nest.id, nest.maxHp * .4, 49, 'a', false);
  nests.hit(nest.id, nest.maxHp * .3, 49, 'a', false);
  assert.deepEqual(events.filter((event) => event.type === 'SwarmNestPhase').map((event) => event.type === 'SwarmNestPhase' && event.phase), [1, 2]);
  assert.equal(nest.phase, 2);
});

function deployed(difficulty = 'normal') {
  const mission = new MissionInstance(51296, { ...BODENBRUCH, world: { ...BODENBRUCH.world, patrolRegions: [], breachRegions: [] } });
  const player = mission.addPlayer('host');
  Object.assign(player, { x: 0, z: 3 });
  assert.ok(mission.select(player.id, { planetId: 'dev-ault', missionId: BODENBRUCH.id, difficultyId: difficulty }));
  assert.ok(mission.start(player.id));
  Object.assign(player, { ...CARRIER_SHIP, x: -1 });
  assert.ok(mission.action(player.id, 'ready'));
  for (let i = 0; i < BOARDING_TICKS + LANDING_STAGE_TICKS + 1; i++) mission.step();
  return { mission, player };
}

test('the scream hatches hunters; acid burns operators; the collapse shocks nearby enemies and leaves tissue', () => {
  const { mission, player } = deployed('normal');
  const nest = [...mission.director.nests.active.values()][0];
  const hunters = mission.director.casteSpawns.hunters;
  mission.director.nests.hit(nest.id, nest.maxHp * .4, mission.tick, player.id, false);
  for (let i = 0; i < 3 * NET.tickHz; i++) mission.step();
  assert.ok(mission.director.casteSpawns.hunters >= hunters + NEST_ANATOMY.screamHunters, 'hunters hatch after the scream');
  mission.director.nests.hit(nest.id, nest.maxHp * .3, mission.tick, player.id, false);
  mission.step();
  const [acid] = mission.snapshot().hazards!;
  assert.equal(acid.kind, 'acid');
  Object.assign(player, { x: nest.x + 3, z: nest.z, y: 0, protectedUntil: 0 });
  const hp = player.hp;
  for (let i = 0; i < NET.tickHz; i++) mission.step();
  assert.ok(player.hp <= hp - NEST_ANATOMY.acidDps + 1 && player.hp < hp, `${hp} -> ${player.hp}`);
  Object.assign(player, { x: nest.x + 15, z: nest.z + 15, protectedUntil: Infinity });
  const near = mission.horde.active.subarray(0, mission.horde.count).find((slot) =>
    (mission.horde.x[slot] - nest.x) ** 2 + (mission.horde.z[slot] - nest.z) ** 2 < 20 ** 2);
  mission.director.nests.hit(nest.id, nest.maxHp, mission.tick, player.id, false);
  if (near !== undefined) assert.ok(mission.horde.attackAt[near] >= mission.tick + NEST_ANATOMY.shockSeconds * NET.tickHz - 1);
  const tissue = mission.snapshot().pickups!.filter(({ kind, x, z }) => kind === 'tissue' && (x - nest.x) ** 2 + (z - nest.z) ** 2 < 25);
  assert.ok(tissue.length >= NEST_ANATOMY.tissue[0] && tissue.length <= NEST_ANATOMY.tissue[1]);
  for (let i = 0; i < NEST_ANATOMY.acidSeconds * NET.tickHz; i++) mission.step();
  assert.equal(mission.snapshot().hazards, undefined, 'the acid dries up');
});
