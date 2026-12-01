import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BALANCE, BODENBRUCH, GALAXY, GALAXY_PLANETS, GALAXY_SECTORS, LEGACY_PLANET_ALIASES, PLANET_REGISTRY, PROCEDURAL_CONTRACT_ID,
  WORLD_PROFILES, generateWorld, galaxyNeighbours, isSelectablePlanet, mapState, planetArea, planetBiome, planetDisplayName,
  planetSector, routeStatus, worldMissionProfile,
} from '@freefall/shared';
import type { GalaxyPlanet } from '@freefall/shared';
import { MissionInstance } from '../src/mission/MissionInstance.ts';

const point = ({ position: { angle, radius } }: GalaxyPlanet) =>
  [Math.cos(angle * Math.PI / 180) * radius, Math.sin(angle * Math.PI / 180) * radius] as const;
const planets = GALAXY.planets.filter(({ id }) => id !== GALAXY.centerId);
const starts = planets.filter(({ biome }) => biome);

test('the galaxy has 128 planets around Dev\' Ault in 4 areas and 24 sectors with unique, stable IDs', () => {
  assert.equal(planets.length, 128);
  assert.equal(GALAXY.areas.length, 4);
  assert.equal(GALAXY.sectors.length, 24);
  for (const list of [GALAXY.planets, GALAXY.sectors, GALAXY.areas, GALAXY.routes]) {
    assert.equal(new Set(list.map(({ id }) => id)).size, list.length);
  }
  assert.ok(planets.every(({ id }) => /^planet\.[a-z0-9-]+$/.test(id)));
  assert.equal(GALAXY_PLANETS.get('dev-ault')?.mission, BODENBRUCH.id);
  // Ringe: 16 / 32 / 40 / 40, je Bereich 4 / 8 / 10 / 10.
  assert.deepEqual([1, 2, 3, 4].map((ring) => planets.filter((planet) => planet.ring === ring).length), [16, 32, 40, 40]);
  for (const area of GALAXY.areas) {
    assert.deepEqual([1, 2, 3, 4].map((ring) => planets.filter((planet) => planet.ring === ring && planetArea(planet) === area).length), [4, 8, 10, 10], area.id);
  }
});

test('every planet lies in exactly one sector that matches its ring band and its angle', () => {
  for (const planet of planets) {
    const sector = planetSector(planet);
    assert.ok(sector, planet.id);
    assert.equal(sector.band, planet.ring <= 2 ? 'K' : planet.ring === 3 ? 'M' : 'R', planet.id);
    const area = planetArea(planet)!;
    const offset = ((planet.position.angle - area.fromAngle) % 360 + 360) % 360;
    assert.ok(offset < 90, planet.id);
    assert.equal(sector.wedge, offset >= 45 ? 1 : 2, planet.id);
  }
  for (const sector of GALAXY_SECTORS.values()) {
    assert.equal(planets.filter(({ sectorId }) => sectorId === sector.id).length, sector.band === 'K' ? 6 : 5, sector.id);
  }
});

test('routes are unique, symmetric, crossing-free and keep every area connected', () => {
  const pairs = new Set<string>();
  for (const { a, b } of GALAXY.routes) {
    assert.ok(GALAXY_PLANETS.has(a) && GALAXY_PLANETS.has(b) && a !== b);
    const key = [a, b].sort().join('|');
    assert.ok(!pairs.has(key), key);
    pairs.add(key);
    assert.ok(galaxyNeighbours(a).some(({ id }) => id === b) && galaxyNeighbours(b).some(({ id }) => id === a));
  }
  const kinds = (kind: string) => GALAXY.routes.filter((route) => route.kind === kind);
  assert.equal(GALAXY.routes.length - kinds('core').length, 215);
  assert.equal(kinds('core').length, 8);
  assert.equal(kinds('border').length, 8);
  for (const route of kinds('core')) assert.ok(route.a === GALAXY.centerId && GALAXY_PLANETS.get(route.b)!.ring === 1);
  for (const route of kinds('border')) {
    const [a, b] = [route.a, route.b].map((id) => GALAXY_PLANETS.get(id)!);
    assert.notEqual(planetArea(a), planetArea(b));
    assert.ok(a.ring === b.ring && (a.ring === 2 || a.ring === 4), route.id);
  }
  for (const route of kinds('route')) assert.equal(planetArea(GALAXY_PLANETS.get(route.a)!), planetArea(GALAXY_PLANETS.get(route.b)!), route.id);

  const cross = (p: readonly number[], q: readonly number[], r: readonly number[], s: readonly number[]) => {
    const side = (a: readonly number[], b: readonly number[], c: readonly number[]) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0;
  };
  const segments = GALAXY.routes.map((route) => ({ route, ends: [route.a, route.b], p: point(GALAXY_PLANETS.get(route.a)!), q: point(GALAXY_PLANETS.get(route.b)!) }));
  for (const [i, one] of segments.entries()) for (const other of segments.slice(i + 1)) {
    if (one.ends.some((id) => other.ends.includes(id))) continue;
    assert.ok(!cross(one.p, one.q, other.p, other.q), one.route.id + ' × ' + other.route.id);
  }

  for (const area of GALAXY.areas) {
    const members = planets.filter((planet) => planetArea(planet) === area);
    const seen = new Set([members[0].id]);
    for (const queue = [members[0]]; queue.length;) {
      for (const next of galaxyNeighbours(queue.pop()!.id)) {
        if (planetArea(next) === area && !seen.has(next.id)) { seen.add(next.id); queue.push(next); }
      }
    }
    assert.equal(seen.size, members.length, area.id);
  }
  for (const planet of planets) {
    const routes = GALAXY.routes.filter(({ a, b, kind }) => kind !== 'core' && (a === planet.id || b === planet.id));
    const border = routes.some(({ kind }) => kind === 'border');
    assert.ok(routes.length >= 1 && routes.length <= (border ? 6 : 5), planet.id + ' ' + routes.length);
  }
});

test('the four start planets hold four different biomes on the front of the Vesperweite', () => {
  assert.deepEqual(starts.map(({ displayName }) => displayName).sort(), ['Frostwacht', 'Hainmark', 'Kessa Dun', 'Orun Prime']);
  assert.deepEqual(new Set(starts.map(({ biome }) => biome)), new Set(WORLD_PROFILES.keys()));
  for (const planet of starts) {
    assert.equal(planet.control, 'contested');
    assert.equal(planet.ring, 3);
    assert.equal(planetArea(planet)?.id, 'A');
    const controls = galaxyNeighbours(planet.id).map(({ control }) => control);
    assert.ok(controls.includes('continuance') && controls.includes('swarm'), planet.id);
  }
  // Nur die Startplaneten haben ein Biom.
  assert.equal(GALAXY.planets.filter(({ biome }) => biome).length, 4);
  // Vesperweite: Ring I und II Continuance, Ring III und IV Schwarm bis auf die vier umkämpften Planeten.
  for (const planet of planets.filter((entry) => planetArea(entry)?.id === 'A')) {
    assert.equal(planet.control, planet.ring <= 2 ? 'continuance' : planet.biome ? 'contested' : 'swarm', planet.id);
  }
  for (const planet of planets.filter((entry) => planetArea(entry)?.id !== 'A')) assert.equal(mapState(planet), 'hinterland');
  assert.equal(mapState(GALAXY_PLANETS.get('dev-ault')!), 'capital');
  assert.ok(GALAXY.routes.some((route) => routeStatus(route) === 'front') && GALAXY.routes.some((route) => routeStatus(route) === 'swarm'));
});

test('the selection registry follows the map: Dev\' Ault and the four contested planets, all seven difficulties each', () => {
  assert.deepEqual([...PLANET_REGISTRY.keys()], ['dev-ault', ...starts.map(({ id }) => id)]);
  assert.deepEqual([...PLANET_REGISTRY.keys()], GALAXY.planets.filter(isSelectablePlanet).map(({ id }) => id).sort((a, b) =>
    GALAXY_PLANETS.get(a)!.ring - GALAXY_PLANETS.get(b)!.ring));
  const difficulties = BALANCE.difficulties.map(({ id }) => id);
  assert.equal(difficulties.length, 7);
  for (const planet of starts) {
    const plan = generateWorld(planet.id, 17)!;
    assert.equal(plan.identity.planetId, planet.id);
    assert.equal(plan.identity.biome, planet.biome);
    assert.equal(plan.world.biome, planet.biome);
    assert.deepEqual(plan.world.terrain, generateWorld(planet.biome!, 17)!.world.terrain);
    assert.deepEqual(worldMissionProfile(plan).difficultyIds, difficulties);
    assert.equal(PLANET_REGISTRY.get(planet.id)?.biome, planet.biome);
  }
  assert.equal(planetBiome('planet.tessaly'), undefined);
  assert.equal(planetBiome('green-plains'), 'green-plains');
  assert.equal(LEGACY_PLANET_ALIASES.get('forest'), 'planet.hainmark');
  assert.equal(planetDisplayName('ice'), 'Frostwacht');
  assert.equal(planetDisplayName('dev-ault'), "Dev' Ault");
});

test('the mission console only accepts planets the map marks as selectable', () => {
  const mission = new MissionInstance(51296, BODENBRUCH);
  const host = mission.addPlayer('host');
  Object.assign(host, { x: 0, z: 3 });
  const pick = (planetId: string, extra = {}) => mission.select(host.id, { planetId, missionId: PROCEDURAL_CONTRACT_ID,
    difficultyId: 'normal', seed: 3, worldSeed: 17, ...extra }, true);
  assert.equal(pick('planet.tessaly'), false);
  assert.equal(pick('planet.schwelgrund'), false);
  assert.equal(pick('green-plains'), false);
  assert.ok(pick('planet.orun-prime'));
  assert.equal(mission.snapshot().selection?.planetId, 'planet.orun-prime');
  assert.equal(mission.plan?.planetId, 'planet.orun-prime');
  assert.equal(mission.plan?.world?.biome, 'green-plains');
  for (const { id } of BALANCE.difficulties) assert.ok(pick('planet.frostwacht', { difficultyId: id }), id);
});
