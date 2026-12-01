import assert from 'node:assert/strict';
import test from 'node:test';
import { GALAXY, GALAXY_SECTORS, WORLD_PROFILES, isSelectablePlanet, mapState } from '@freefall/shared';
import {
  BAND_RADII, BIOME_STYLES, MAP_BOUNDS, SECTOR_ZOOM, SWARM_SECTORS, clampView, creepGeometry, planetPoint, planetView, sectorAngles,
  sectorView, spikyPath, viewBox,
} from '../src/ui/galaxyView.ts';

const visible = (view: ReturnType<typeof sectorView>, point: { x: number; y: number }) =>
  Math.abs(point.x - view.x) <= MAP_BOUNDS.width / view.zoom / 2 && Math.abs(point.y - view.y) <= MAP_BOUNDS.height / view.zoom / 2;

test('every planet lies inside the drawn ring segment of its sector', () => {
  for (const planet of GALAXY.planets.filter(({ sectorId }) => sectorId)) {
    const sector = GALAXY_SECTORS.get(planet.sectorId!)!;
    const [from, to] = sectorAngles(sector);
    const [inner, outer] = BAND_RADII[sector.band];
    const angle = ((planet.position.angle - from) % 360 + 360) % 360;
    assert.ok(angle <= to - from, planet.id);
    assert.ok(planet.position.radius > inner && planet.position.radius < outer, planet.id);
    const { x, y } = planetPoint(planet);
    // SVG: y zeigt nach unten, Norden liegt oben.
    assert.equal(Math.sign(Math.round(y)), -Math.sign(Math.round(Math.sin(planet.position.angle * Math.PI / 180) * 1000)));
    assert.ok(Math.hypot(x, y) < 1000 * BAND_RADII.R[1]);
  }
});

test('sector and planet views reach the sector zoom level and keep the whole sector in sight', () => {
  for (const sector of GALAXY.sectors) {
    const view = sectorView(sector);
    assert.ok(view.zoom >= SECTOR_ZOOM, sector.id);
    for (const planet of GALAXY.planets.filter(({ sectorId }) => sectorId === sector.id)) assert.ok(visible(view, planetPoint(planet)), planet.id);
  }
  for (const planet of GALAXY.planets) assert.ok(visible(planetView(planet), planetPoint(planet)), planet.id);
  assert.deepEqual(clampView({ x: 9e9, y: -9e9, zoom: 99 }), { x: 1050, y: -1050, zoom: 7 });
  assert.match(viewBox({ x: 0, y: 0, zoom: 1 }), /^-1150 -1080 2300 2160$/);
});

test('the creep covers exactly the four swarm-held sectors of the Vesperweite and is deterministic', () => {
  assert.deepEqual(SWARM_SECTORS.map(({ id }) => id).sort(), ['A1M', 'A1R', 'A2M', 'A2R']);
  const first = creepGeometry(), second = creepGeometry();
  assert.deepEqual(first, second);
  assert.ok(first.veins.length > 100 && first.blotches.length > 100);
  assert.ok(first.veins.every(({ d }) => /^M[-\d.,LQ ]+$/.test(d)));
});

test('control states and biomes differ in shape and symbol, not only in colour', () => {
  const states = new Set(GALAXY.planets.map(mapState));
  assert.deepEqual([...states].sort(), ['capital', 'contested', 'continuance', 'hinterland', 'swarm']);
  for (const id of WORLD_PROFILES.keys()) {
    const style = BIOME_STYLES[id];
    assert.ok(style?.symbol && style.color && style.atmosphere, id);
  }
  assert.equal(new Set(Object.values(BIOME_STYLES).map(({ symbol }) => symbol)).size, 4);
  assert.equal(spikyPath(5).split('L').length, 18);
  assert.equal(GALAXY.planets.filter(isSelectablePlanet).length, 5);
});
