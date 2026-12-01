import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BODENBRUCH, BOARDING_TICKS, CARRIER_SHIP, DIFFICULTIES, LANDING_STAGE_TICKS, NET, RELAY_FAULT_LEVELS, SUPPORT, TACTICAL,
  generateWorld, openGround, relayCompound, relayFaults, relayObjective, relayTurn, worldMissionProfile,
} from '@freefall/shared';
import type { MissionDefinition, ObjectiveDefinition, StageTask } from '@freefall/shared';
import { MissionInstance } from '../src/mission/MissionInstance.ts';
import { GROWTH_ID_BASE } from '../src/mission/SwarmGrowths.ts';
import type { SimPlayer } from '../src/simulation/Player.ts';
import { relaySite, relayTask } from './support/relays.ts';
import { Pilot, muleTarget } from './support/tactical.ts';

const alpha = BODENBRUCH.objectives[0];
const bravo = BODENBRUCH.objectives[1];

function deployed(difficulty = 'normal', count = 1, definition: MissionDefinition = BODENBRUCH) {
  const mission = new MissionInstance(51296, definition);
  const players = Array.from({ length: count }, (_, index) => mission.addPlayer(index ? String(index) : 'host'));
  Object.assign(players[0], { x: 0, z: 3 });
  assert.ok(mission.select(players[0].id, { planetId: 'dev-ault', missionId: BODENBRUCH.id, difficultyId: difficulty }));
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

function at(mission: MissionInstance, player: SimPlayer, point: { x: number; z: number }) {
  Object.assign(player, { x: point.x, z: point.z, y: 0 });
  for (let i = 0; i < 7; i++) mission.step();
}

const tasksOf = (objective: ObjectiveDefinition, stage: number): readonly StageTask[] =>
  objective.kind === 'staged' ? objective.stages[stage].tasks : [];

test('the compound is a sandbag ring with gaps; its points are on open ground in every rotation', () => {
  for (let turn = 0; turn < 4; turn++) {
    const site = relayCompound({ x: 0, z: 0 }, turn);
    assert.equal(site.obstacles.length, site.parts.length);
    assert.ok(site.obstacles.every(({ kind }) => kind === 'relay'));
    const world = { ...BODENBRUCH.world, obstacles: site.obstacles, pointsOfInterest: [] };
    for (const point of [site.console, site.socket, ...site.switches, ...site.aligners]) {
      assert.ok(openGround(world, point.x, point.z, .45), JSON.stringify({ turn, point }));
    }
    // Ring gaps: the operators walk in from three sides.
    for (const [x, z] of [[0, -9.5], [0, 9.5], [9.5, 0], [-9.5, 0]]) {
      const open = openGround(world, x, z, .45);
      assert.equal(open, !(turn === 0 ? x < 0 : turn === 1 ? z < 0 : turn === 2 ? x > 0 : z > 0), JSON.stringify({ turn, x, z }));
    }
  }
});

test('faults follow the difficulty: one up to Normal, two from Herausfordernd, three from Albtraum', () => {
  assert.deepEqual([...RELAY_FAULT_LEVELS], [1, 3, 6]);
  for (const id of ['alpha', 'bravo', 'relay-0', 'relay-1']) {
    const faults = relayFaults(id, { x: 10, z: 20 });
    assert.equal(new Set(faults).size, 3);
    assert.ok(faults[0] === 'power' || faults[0] === 'infestation', 'the first fault exists from Leicht');
  }
  const repair = tasksOf(alpha, 1);
  const levels = DIFFICULTIES.map(({ level }) => new Set(repair.filter(({ minLevel }) => (minLevel ?? 1) <= level)
    .map(({ id }) => id.replace(/-\d$/, ''))).size);
  assert.deepEqual(levels, [1, 1, 2, 2, 2, 3, 3]);
  // Fixed rewards per relay (decision 2026-11-28): Alpha recon and supply, Bravo the barrage.
  assert.ok(alpha.kind === 'staged' && bravo.kind === 'staged');
  assert.deepEqual(alpha.grants, ['recon', 'supply']);
  assert.deepEqual(bravo.grants, ['barrage']);
  assert.equal(tasksOf(alpha, 2)[0].kind, 'uplink');
  assert.equal((tasksOf(bravo, 2)[0] as Extract<StageTask, { kind: 'uplink' }>).seconds, 20);
});

test('generated worlds carry the same compound as the mission profile', () => {
  const plan = generateWorld('desert', 31)!;
  const profile = worldMissionProfile(plan);
  for (const location of profile.locations.filter(({ tag }) => tag === 'relay')) {
    const objective = relayObjective({ id: location.id, label: location.label, center: location, world: plan.world, mode: 'defend' });
    assert.ok(objective.kind === 'staged' && objective.site);
    const solids = relayCompound(location, relayTurn(location.id, location)).obstacles;
    for (const solid of solids) {
      assert.ok(plan.world.obstacles.some((o) => o.kind === 'relay' && o.x === solid.x && o.z === solid.z), JSON.stringify(solid));
    }
  }
});

test('infestation growths are shot, spawn larvae and count toward the repair stage', () => {
  // A relay on the Alpha site whose first fault is the infestation (the ID decides the faults).
  const center = { x: -99, z: 30 };
  let id = 'probe-0';
  for (let k = 1; relayFaults(id, center)[0] !== 'infestation'; k++) id = 'probe-' + k;
  const base = { ...BODENBRUCH.world, obstacles: BODENBRUCH.world.obstacles.filter(({ kind }) => kind !== 'relay') };
  const world = { ...base, obstacles: [...base.obstacles, ...relayCompound(center, relayTurn(id, center)).obstacles] };
  const objective = relayObjective({ id, label: 'Probe', center, world, mode: 'defend' });
  const { mission, host } = deployed('normal', 1, { ...BODENBRUCH, world, objectives: [objective] });
  const site = relaySite(objective);
  at(mission, host, site.console);
  assert.ok(mission.interact(host.id));
  const growths = mission.snapshot().growths!;
  assert.equal(growths.length, 4);
  assert.ok(growths.every(({ id }) => id > GROWTH_ID_BASE));
  const before = mission.horde.count;
  for (let i = 0; i < 14 * NET.tickHz; i++) mission.step();
  assert.ok(mission.horde.count > before, 'larvae hatch');
  const targets = Reflect.get(mission, 'growths');
  for (const growth of growths) targets.hit(growth.id, 1000, mission.tick, host.id);
  mission.step();
  assert.equal(mission.snapshot().growths, undefined);
  // Normal has only the first fault: the stage is done and the uplink stage begins.
  assert.equal(mission.snapshot().objectives[0].stage, 2);
  assert.ok(relayTask(mission, objective.id, 'uplink'));
});

test('a completed relay grants its radio window; the MULE lands at the dart and the barrage drops shells', () => {
  const { mission, host } = deployed('normal');
  const site = relaySite(alpha);
  at(mission, host, site.console);
  assert.ok(mission.interact(host.id));
  assert.ok(mission.debug(host.id, 'objective-stage'));
  assert.ok(mission.debug(host.id, 'objective-stage'));
  const granted = mission.drainEvents().filter((event) => event.type === 'SupportGranted');
  assert.equal(granted.length, 1);
  let support = mission.snapshot().support!;
  // Der MULE ist ein Teamgerät: Alphas Nachschub setzt seinen Countdown zurück statt eine Ladung zu geben.
  assert.deepEqual(support.charges, {});
  assert.equal(support.cooldowns, undefined);
  assert.equal(support.intel.length, 1);
  assert.equal(support.intel[0].radius, SUPPORT.reconRadius);

  const pilot = new Pilot(mission, host);
  pilot.step(1, { tactical: 'open' });
  assert.equal(pilot.pattern(TACTICAL.barrage.pattern), false, 'no barrage before Bravo');
  assert.equal(pilot.feedback.at(-1), 'tactical-no-charge');
  assert.ok(pilot.pattern(TACTICAL.supply.pattern), 'the supply pattern draws the OBD-7');
  pilot.step(Math.ceil(.4 * NET.tickHz));
  pilot.aimAt(muleTarget(mission, host));
  const call = pilot.fire(false);
  assert.ok(call, 'the dart marks the drop point: ' + pilot.feedback.join(', '));
  assert.equal(call.kind, 'supply');
  assert.ok(mission.snapshot().support!.cooldowns?.supply, 'the shot starts the team countdown');
  for (let i = 0; i < TACTICAL.supply.delaySeconds * NET.tickHz + 2; i++) mission.step();
  support = mission.snapshot().support!;
  assert.equal(support.mules?.length, 1, 'the container lies at the dart');
  // Ein weiteres Relais mit Nachschub setzt den Countdown zurück.
  Reflect.get(mission, 'support').grant(['supply'], host, 'test', mission.tick);
  assert.equal(mission.snapshot().support!.cooldowns?.supply, undefined);

  // Bravo opens the barrage.
  at(mission, host, relaySite(bravo).console);
  assert.ok(mission.interact(host.id));
  assert.ok(mission.debug(host.id, 'objective-stage'));
  assert.ok(mission.debug(host.id, 'objective-stage'));
  assert.equal(mission.snapshot().support!.charges.barrage, 1);
  const shellTarget = { x: host.x + 16, z: host.z };
  pilot.step(NET.tickHz * 3, {}, false);
  assert.ok(pilot.arm('barrage'), pilot.feedback.join(', '));
  pilot.aimAt(shellTarget);
  assert.equal(pilot.fire(false)?.kind, 'barrage', pilot.feedback.join(', '));
  let blasts = 0;
  for (let i = 0; i < (SUPPORT.barrage.delaySeconds + SUPPORT.barrage.spanSeconds + 1) * NET.tickHz; i++) {
    mission.step();
    blasts += mission.combatEvents.filter((event) => event.type === 'blast').length;
    const shells: { shell?: true }[] = Reflect.get(mission, 'grenades').snapshot() ?? [];
    assert.ok(shells.every((shell) => shell.shell));
  }
  assert.equal(blasts, SUPPORT.barrage.shells);
});

test('grenades damage the relay mast less than the swarm does and never destroy it for good', () => {
  const { mission, host } = deployed('normal');
  const structures = Reflect.get(mission, 'structures');
  const mast = structures.get('alpha-mast');
  const before = mast.hp;
  const grenade = host.loadout.grenade;
  Reflect.apply(Reflect.get(mission, 'onBlast'), mission, [{ id: 1, x: mast.x + 1.5, y: .1, z: mast.z, detonates: mission.tick }, host.id, grenade]);
  assert.ok(mast.hp < before && mast.hp > before - grenade.baseDamage);
  assert.ok(structures.damage('alpha-mast', 1e6, mission.tick));
  assert.equal(mast.state, 'DISABLED');
  assert.ok(structures.repair('alpha-mast', host.id, mission.tick));
  assert.equal(mast.hp, Math.round(mast.maxHp * .4));
});
