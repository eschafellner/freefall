import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BODENBRUCH, BOARDING_TICKS, CARRIER_SHIP, DIFFICULTIES, LANDING_STAGE_TICKS, NEST_ANATOMY, NET, RELAY_FAULT_MIN, STAGE_RULES,
  carryHinders, creepZones, openGround, relayCompound, relayFaults, relayObjective, relayTurn, taskOnLevel,
} from '@freefall/shared';
import type { MissionDefinition, ObjectiveDefinition, PlayerInput, StageTask } from '@freefall/shared';
import { MissionInstance } from '../src/mission/MissionInstance.ts';
import type { EncounterDirector } from '../src/mission/EncounterDirector.ts';
import type { SimPlayer } from '../src/simulation/Player.ts';
import { relaySite } from './support/relays.ts';

// Störungen „Datensperre“ und „Unterhöhlt“ (Missionskonzept 3.3) und Kriechgeflecht (4.3).
const center = { x: -99, z: 30 };
const OPEN = { ...BODENBRUCH.world, obstacles: BODENBRUCH.world.obstacles.filter(({ kind }) => kind !== 'relay') };
type Staged = Extract<ObjectiveDefinition, { kind: 'staged' }>;

/** Erste Probe-ID an der Alpha-Stelle, deren Störungen `match` erfüllen. */
function probe(match: (faults: readonly string[]) => boolean): string {
  for (let k = 0; ; k++) if (match(relayFaults('probe-' + k, center))) return 'probe-' + k;
}

function relayMission(id: string, difficulty: string) {
  const world = { ...OPEN, obstacles: [...OPEN.obstacles, ...relayCompound(center, relayTurn(id, center)).obstacles] };
  const objective = relayObjective({ id, label: 'Probe', center, world, mode: 'defend' }) as Staged;
  const definition: MissionDefinition = { ...BODENBRUCH, world: { ...world, patrolRegions: [], breachRegions: [] }, objectives: [objective] };
  const mission = new MissionInstance(51296, definition);
  const host = mission.addPlayer('host');
  Object.assign(host, { x: 0, z: 3 });
  assert.ok(mission.select(host.id, { planetId: 'dev-ault', missionId: BODENBRUCH.id, difficultyId: difficulty }));
  assert.ok(mission.start(host.id));
  Object.assign(host, { ...CARRIER_SHIP, x: -1 });
  assert.ok(mission.action(host.id, 'ready'));
  for (let i = 0; i < BOARDING_TICKS + LANDING_STAGE_TICKS + 1; i++) mission.step();
  assert.equal(mission.state, 'ACTIVE_MISSION');
  host.protectedUntil = Infinity;
  return { mission, host, objective };
}

function at(mission: MissionInstance, player: SimPlayer, point: { x: number; z: number }) {
  Object.assign(player, { x: point.x, z: point.z, y: 0 });
  for (let i = 0; i < 7; i++) mission.step();
}

function walk(mission: MissionInstance, player: SimPlayer, ticks: number, extra: Partial<PlayerInput> = {}) {
  for (let i = 0; i < ticks; i++) {
    assert.ok(mission.receiveInput(player.id, { seq: player.lastInputSeq + 1, life: player.life, forward: 1, strafe: 0, yaw: Math.PI / 2,
      pitch: 0, sprint: false, fire: false, ...(i === 0 ? extra : { ...extra, posture: undefined, equipment: undefined }) }));
    mission.step();
  }
}

const stageId = (mission: MissionInstance, objective: Staged) => objective.stages[mission.snapshot().objectives[0].stage!]?.id;
const director = (mission: MissionInstance): EncounterDirector => Reflect.get(mission, 'director');

test('Datensperre joins from Herausfordernd and Unterhöhlt from Schwer; the count per level stays 1/1/2/2/2/3/3', () => {
  assert.equal(RELAY_FAULT_MIN.datalock, 3);
  assert.equal(RELAY_FAULT_MIN.undermined, 4);
  const seen = new Set<string>();
  for (let k = 0; k < 160; k++) {
    const id = 'relay-' + k;
    const faults = relayFaults(id, center);
    assert.equal(new Set(faults).size, 3);
    faults.forEach((fault) => seen.add(fault));
    const objective = relayObjective({ id, label: 'Probe', center, world: OPEN, mode: 'defend' }) as Staged;
    const tasks = objective.stages.flatMap((stage) => stage.id === 'clear' || stage.id === 'repair' ? stage.tasks : []);
    const counts = DIFFICULTIES.map(({ level }) => new Set(tasks.filter((task) => taskOnLevel(task, level)).map(({ id: task }) => task.replace(/-\d$/, ''))).size);
    assert.deepEqual(counts, [1, 1, 2, 2, 2, 3, 3], id + ' ' + faults.join(','));
    for (const task of tasks) {
      if (task.id === 'datalock') assert.ok((task.minLevel ?? 1) >= 3);
      if (task.id === 'undermined') assert.ok((task.minLevel ?? 1) >= 4);
    }
    const clear = objective.stages.find(({ id: stage }) => stage === 'clear');
    assert.equal(!!clear, faults.includes('undermined'), 'the clearing stage exists only for an undermined relay');
    if (clear) assert.ok(clear.tasks.every(({ id: task }) => task === 'undermined'));
  }
  for (const fault of ['power', 'infestation', 'cable', 'alignment', 'datalock', 'undermined']) assert.ok(seen.has(fault), fault);
});

test('Datensperre: the hidden code card lies at a cache away from the relay and is read in at the console', () => {
  const id = probe((faults) => faults[1] === 'datalock' && faults[2] !== 'undermined');
  const { mission, host, objective } = relayMission(id, 'challenging');
  const task = objective.stages.flatMap(({ tasks }) => tasks).find(({ id: entry }) => entry === 'datalock') as Extract<StageTask, { kind: 'deliver' }>;
  assert.ok(task.cache === 'fallen' || task.cache === 'camp');
  const [source] = task.sources;
  const distance = Math.hypot(source.x - center.x, source.z - center.z);
  assert.ok(distance >= 40 && distance <= 70, String(distance));
  assert.ok(openGround(mission.definition.world, source.x, source.z, 1));
  const site = relaySite(objective);
  at(mission, host, site.console);
  assert.ok(mission.interact(host.id), 'diagnosis');
  assert.equal(stageId(mission, objective), 'repair');
  const card = mission.snapshot().carryItems!.find(({ kind }) => kind === 'code-card')!;
  assert.deepEqual([card.x, card.z], [source.x, source.z]);
  at(mission, host, card);
  assert.ok(mission.interact(host.id), 'pick up');
  assert.equal(host.carry, 'code-card');
  assert.equal(carryHinders(host.carry), false, 'the code card is light');
  walk(mission, host, host.loadout.switchTicks + 3);
  assert.equal(host.equipment.slot, 'primary', 'the primary weapon stays in hand');
  at(mission, host, site.console);
  assert.ok(mission.interact(host.id), 'read in');
  assert.equal(host.carry, undefined);
  const state = mission.snapshot().objectives[0].tasks!.find(({ id: entry }) => entry === 'datalock')!;
  assert.equal(state.state, 'complete');
  assert.ok(STAGE_RULES.signalRange > distance, 'the signal tracker reaches the cache from the relay');
});

test('Unterhöhlt: a seed breaks open under the compound after the diagnosis and must fall before the repair', () => {
  const id = probe((faults) => faults[1] === 'undermined');
  // Herausfordernd: Unterhöhlt kommt noch nicht vor, eine andere Störung vertritt sie.
  const standIn = relayObjective({ id, label: 'Probe', center, world: OPEN, mode: 'defend' }) as Staged;
  const repair = standIn.stages.find(({ id: stage }) => stage === 'repair')!;
  assert.equal(repair.tasks.filter((task) => taskOnLevel(task, 3)).map(({ id: task }) => task.replace(/-\d$/, '')).length >= 2, true);
  assert.ok(repair.tasks.some(({ maxLevel }) => maxLevel === 3));
  assert.ok(!standIn.stages.find(({ id: stage }) => stage === 'clear')!.tasks.some((task) => taskOnLevel(task, 3)));

  const { mission, host, objective } = relayMission(id, 'hard');
  const site = relaySite(objective);
  const nest = relayCompound(center, relayTurn(id, center)).nest;
  at(mission, host, site.console);
  mission.drainEvents();
  assert.ok(mission.interact(host.id), 'diagnosis');
  assert.equal(stageId(mission, objective), 'clear');
  const seed = [...director(mission).nests.active.values()].find(({ x, z }) => x === nest.x && z === nest.z);
  assert.ok(seed, 'the seed nest sits under the compound');
  assert.equal(seed.stage, 'seed');
  assert.equal(seed.state, 'EMERGING');
  assert.ok(mission.drainEvents().some((event) => event.type === 'SwarmBreachStarted' && event.nestId === seed.id));
  assert.ok(Math.hypot(nest.x - center.x, nest.z - center.z) < 7, 'inside the sandbag ring');
  director(mission).nests.destroy(seed, mission.tick, host.id);
  mission.step();
  assert.equal(stageId(mission, objective), 'repair');
});

test('Kriechgeflecht around a burrow slows operators by 10 % and their steps alert the swarm unless crouched', () => {
  const { mission, host } = relayMission(probe(() => true), 'normal');
  const nests = director(mission).nests;
  const spot = { x: 40, z: -40 };
  const burrow = nests.create(spot, mission.tick);
  Object.assign(burrow, { stage: 'burrow', exits: 4, spawnBudget: 0, growsAt: 0 });
  mission.step();
  assert.deepEqual(creepZones(nests.active.values()), [{ x: spot.x, z: spot.z, radius: NEST_ANATOMY.creepRadius }]);
  const stride = (point: { x: number; z: number }) => {
    at(mission, host, point);
    const from = { x: host.x, z: host.z };
    walk(mission, host, 15);
    return Math.hypot(host.x - from.x, host.z - from.z);
  };
  const free = stride({ x: spot.x + 40, z: spot.z });
  const crept = stride(spot);
  assert.ok(Math.abs(crept / free - NEST_ANATOMY.creepSpeedFactor) < .02, crept / free + '');

  const patrols = director(mission).patrols;
  const heard: string[] = [];
  const report = patrols.reportNoise.bind(patrols);
  patrols.reportNoise = (position, kind, tick) => { heard.push(kind); report(position, kind, tick); };
  at(mission, host, spot);
  walk(mission, host, 2 * NET.tickHz);
  assert.ok(heard.includes('creep'), 'steps on creep are heard');
  at(mission, host, spot);
  walk(mission, host, 1, { posture: 'crouch' });
  walk(mission, host, NET.tickHz + 1);
  heard.length = 0;
  walk(mission, host, 2 * NET.tickHz);
  assert.equal(host.posture.current, 'CROUCHING');
  assert.ok(!heard.includes('creep'), 'crouched steps stay unnoticed');
  walk(mission, host, 10, { posture: 'crouch' });
  assert.equal(host.posture.current, 'STANDING');
  // Fällt der Bau, welkt das Geflecht.
  nests.destroy(burrow, mission.tick, host.id);
  mission.step();
  assert.deepEqual(creepZones(nests.active.values()), []);
  const after = stride(spot);
  assert.ok(Math.abs(after - free) < .02, 'no slowdown without the burrow');
});
